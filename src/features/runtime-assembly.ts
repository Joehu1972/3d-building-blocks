import { Autosave } from '../application/autosave.js';
import type { SaveStatus } from '../application/autosave.js';
import { Library } from '../application/library.js';
import type { CreateOutcome, DeleteOutcome, LibraryEntry, OpenOutcome } from '../application/library.js';
import { ViewEpochState } from '../application/lifecycle.js';
import { Works } from '../application/works.js';
import type { WorkEvent } from '../application/works.js';
import type { Clock, ResumePrefs } from '../domain/types.js';
import type { RuleIntent } from '../domain/rules.js';
import type { EditRequest, EditResult, Envelope } from '../ports/protocol.js';
import type { Repository } from '../ports/repository.js';
import type { Lease, OpenWorkState, Session } from '../ports/session.js';
import type { ShellEditAction, ShellRuntime, RuntimeStatus, RuntimeStorageKind } from './runtime.js';
import { storageKindLabel } from './runtime.js';
import type { SessionBackendDescriptor } from './session-backend.js';

/**
 * 应用装配层：把 Session（原生 UTS 适配或内存降级）实际接入
 * Works/Autosave/Library，并封装成根页面唯一的 `ShellRuntime` 端口。
 *
 * 这里只做接线，不复制领域规则：编辑仍由 Works 唯一裁决，
 * 场景回送的 UI 状态不经过这里，也不产生编辑历史。
 */
export type AssembleRuntimeOptions = Readonly<{
  session: Session;
  repository: Repository;
  clock: Clock;
  sessionDescriptor: SessionBackendDescriptor;
  storageKind: RuntimeStorageKind;
  /** 存储后端描述文案；默认按 kind 生成，生产启动层传入选择结果 label。 */
  storageLabel?: string;
  /** 应用级视图代次；默认新建，生产启动层传入 appLifecycle。 */
  view?: ViewEpochState;
}>;

export type AssembledShellRuntime = Readonly<{
  runtime: ShellRuntime;
  works: Works;
  autosave: Autosave;
  library: Library;
  whenReady(): Promise<void>;
}>;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isWorkState(value: unknown): value is OpenWorkState {
  if (value === null || typeof value !== 'object') return false;
  const record = value as Partial<OpenWorkState>;
  return (
    typeof record.document === 'object' &&
    record.document !== null &&
    typeof record.resumePrefs === 'object' &&
    record.resumePrefs !== null &&
    typeof record.prefsSeq === 'number' &&
    typeof record.history === 'object' &&
    record.history !== null
  );
}

export function assembleShellRuntime(options: AssembleRuntimeOptions): AssembledShellRuntime {
  const { session, repository, clock, sessionDescriptor, storageKind } = options;
  const storageLabel = options.storageLabel ?? storageKindLabel(storageKind);
  const view = options.view ?? new ViewEpochState();

  const load = async (workId: string) => {
    const result = await repository.load(workId);
    if (result.status === 'ok' || result.status === 'fallback') {
      return clone(result.generation.payload.document);
    }
    throw new Error(`CannotLoadWork:${result.status}`);
  };

  const works = new Works({ session, load, clock });
  const autosave = new Autosave({ works, repository, session, clock });
  const library = new Library({ works, autosave, repository, clock, session });

  let initError: string | null = null;
  let readySettled = false;
  const ready = works
    .acquire()
    .then((acquired) => {
      // 防御：原生适配若返回非 OpenWorkState 形状，不把坏数据当成恢复成功。
      for (const state of acquired.works) {
        if (!isWorkState(state)) throw new Error('InvalidCheckpointRestore');
      }
    })
    .catch((error) => {
      initError = errorMessage(error);
    })
    .finally(() => {
      readySettled = true;
    });

  const ensureReady = async (): Promise<void> => {
    await ready;
    if (initError) throw new Error(initError);
  };

  const status = (): RuntimeStatus => ({
    session: sessionDescriptor,
    storage: storageKind,
    storageLabel,
    ready: readySettled && initError === null,
    error: initError,
  });

  const modeEpochs = new Map<string, number>();
  let requestSeq = 0;
  let operationSeq = 0;

  const modeEpoch = (workId: string): number => modeEpochs.get(workId) ?? 1;

  const nextEnvelope = (workId: string): Envelope => {
    const lease: Lease = session.currentLease?.() ??
      works.currentLease() ?? { processSessionId: 'unavailable', authorityEpoch: 0 };
    requestSeq += 1;
    return {
      protocolVersion: 1,
      processSessionId: lease.processSessionId,
      authorityEpoch: lease.authorityEpoch,
      viewEpoch: view.viewEpoch,
      workId,
      requestId: `runtime-${requestSeq}`,
      modeEpoch: modeEpoch(workId),
      messageSeq: requestSeq,
    };
  };

  const mutation = (workId: string, expectedWorkRev: number) => {
    operationSeq += 1;
    return {
      ...nextEnvelope(workId),
      operationId: `ui-op-${operationSeq}`,
      operationSeq,
      expectedWorkRev,
    };
  };

  const intentFor = (state: OpenWorkState, action: ShellEditAction): RuleIntent | null => {
    if (!action.blockId) return null;
    const block = state.document.blocks.find((candidate) => candidate.blockId === action.blockId);
    if (!block) return null;
    if (action.kind === 'Remove') return { kind: 'remove', blockId: block.blockId };
    if (action.kind === 'Recolor') {
      if (!action.colorId) return null;
      return {
        kind: 'recolor',
        blockId: block.blockId,
        after: { ...block, colorId: action.colorId },
      };
    }
    if (action.kind === 'Rotate') {
      return {
        kind: 'rotate',
        blockId: block.blockId,
        after: {
          ...block,
          rotationQuarterTurns: (((block.rotationQuarterTurns + 1) % 4) as 0 | 1 | 2 | 3),
        },
      };
    }
    return null;
  };

  const runtime: ShellRuntime = {
    describe: status,
    async whenReady() {
      await ready;
      if (initError) throw new Error(initError);
    },
    async list(): Promise<readonly LibraryEntry[]> {
      await ensureReady();
      return library.list();
    },
    async create(): Promise<CreateOutcome> {
      await ensureReady();
      return library.create();
    },
    async open(workId: string): Promise<OpenOutcome> {
      await ensureReady();
      return library.open(workId);
    },
    async deleteConfirmed(workId: string, requestId: string): Promise<DeleteOutcome> {
      await ensureReady();
      return library.deleteConfirmed(workId, requestId);
    },
    state(workId: string): OpenWorkState {
      return works.state(workId);
    },
    lease(): Lease {
      return session.currentLease?.() ??
        works.currentLease() ?? { processSessionId: 'unavailable', authorityEpoch: 0 };
    },
    viewEpoch(): number {
      return view.viewEpoch;
    },
    modeEpoch,
    async updatePrefs(workId: string, patch: Partial<ResumePrefs>): Promise<EditResult> {
      await ensureReady();
      const envelope = nextEnvelope(workId);
      if (patch.mode) modeEpochs.set(workId, modeEpoch(workId) + 1);
      return works.updatePrefs(envelope, patch);
    },
    async edit(workId: string, action: ShellEditAction): Promise<EditResult> {
      await ensureReady();
      const state = works.state(workId);
      const request = mutation(workId, state.document.workRev);
      if (action.kind === 'Undo') return works.undo(request);
      if (action.kind === 'Redo') return works.redo(request);
      const intent = intentFor(state, action);
      if (!intent) {
        return {
          status: 'rejected',
          workId,
          requestId: request.requestId,
          reason: 'MissingTarget',
        };
      }
      return works.execute({
        ...request,
        intent,
        candidateId: `ui-candidate-${request.operationId}`,
      });
    },
    async submitSceneRequest(workId: string, request: EditRequest): Promise<EditResult> {
      await ensureReady();
      return works.execute(request);
    },
    async flush(workId: string): Promise<void> {
      await ensureReady();
      await autosave.flush(workId);
    },
    async leave(workId: string): Promise<void> {
      await ensureReady();
      await autosave.flush(workId);
    },
    subscribe(listener: (event: WorkEvent) => void): () => void {
      return works.subscribe(listener);
    },
    subscribeSave(listener: (workId: string, value: SaveStatus) => void): () => void {
      return autosave.subscribeStatus(listener);
    },
  };

  return {
    runtime,
    works,
    autosave,
    library,
    whenReady: runtime.whenReady,
  };
}
