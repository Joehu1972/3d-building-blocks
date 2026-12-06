import type { Clock, ResumePrefs, WorkDocument } from '../domain/types.js';
import type { EditCommand } from '../domain/commands.js';
import { applyEditCommand } from '../domain/commands.js';
import { History } from '../domain/history.js';
import { Rules } from '../domain/rules.js';
import type { RuleIntent } from '../domain/rules.js';
import type { EditRequest, EditResult, Envelope, MutationRequest } from '../ports/protocol.js';
import type { Lease, OpenWorkState, Session } from '../ports/session.js';

export type WorkEvent =
  | Readonly<{ kind: 'accepted'; operationId: string; result: EditResult }>
  | Readonly<{ kind: 'prefs'; workId: string; prefsSeq: number }>;

export type WorksOptions = Readonly<{
  session: Session;
  /** 首次读取作品；只在 Map 中没有权威状态时调用。 */
  load: (workId: string) => Promise<WorkDocument> | WorkDocument;
  clock: Clock;
}>;

const DEFAULT_PREFS: ResumePrefs = {
  camera: { target: [16, 0, 16], azimuth: 0.8, elevation: 0.6, distance: 40 },
  material: { typeId: 'brick-1x1', colorId: 'cream', rotationQuarterTurns: 0 },
  mode: 'place',
  selectedBlockId: null,
  tray: { category: 'bricks', page: 0 },
};

type Change = Readonly<{
  blockId: string;
  before: WorkDocument['blocks'][number] | null;
  after: WorkDocument['blocks'][number] | null;
  blocks: WorkDocument['blocks'];
}>;

function rejected(workId: string, requestId: string, reason: string): EditResult {
  return { status: 'rejected', workId, requestId, reason };
}

/**
 * 逻辑侧唯一编辑权威：每件打开作品持有权威快照、修订与历史。
 * 所有编辑经 Rules 复核、写入原生检查点确认后才原子发布；失败保留旧状态。
 */
export class Works {
  private readonly session: Session;
  private readonly load: WorksOptions['load'];
  private readonly clock: Clock;
  private lease: Lease | null = null;
  private readonly states = new Map<string, OpenWorkState>();
  private readonly listeners = new Set<(event: WorkEvent) => void>();

  constructor(options: WorksOptions) {
    this.session = options.session;
    this.load = options.load;
    this.clock = options.clock;
  }

  async acquire(): Promise<{ lease: Lease; works: readonly OpenWorkState[] }> {
    const acquired = await this.session.acquire();
    this.lease = acquired.lease;
    for (const work of acquired.works) this.states.set(work.document.workId, work);
    return acquired;
  }

  /** Map 中已有最新权威状态时直接返回，不重读磁盘。 */
  async open(workId: string): Promise<OpenWorkState> {
    const existing = this.states.get(workId);
    if (existing) return existing;
    if (!this.lease) throw new Error('Works.acquire() must be called before open()');
    const document = await this.load(workId);
    const state: OpenWorkState = {
      document,
      resumePrefs: DEFAULT_PREFS,
      prefsSeq: 0,
      history: History.empty(),
    };
    this.states.set(workId, state);
    return state;
  }

  state(workId: string): OpenWorkState {
    const state = this.states.get(workId);
    if (!state) throw new Error(`Work not open: ${workId}`);
    return state;
  }

  subscribe(listener: (event: WorkEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async execute(request: EditRequest): Promise<EditResult> {
    const blocked = this.leaseProblem(request);
    if (blocked) return rejected(request.workId, request.requestId, blocked);
    const state = this.states.get(request.workId);
    if (!state) return rejected(request.workId, request.requestId, 'WorkNotOpen');
    if (request.expectedWorkRev !== state.document.workRev) {
      return rejected(request.workId, request.requestId, 'StaleRevision');
    }

    const verdict = Rules.evaluate(state.document, request.intent);
    if (verdict.status === 'noop') {
      return { status: 'noop', workId: request.workId, requestId: request.requestId, workRev: state.document.workRev };
    }
    if (verdict.status === 'invalid') {
      return rejected(request.workId, request.requestId, verdict.reason);
    }

    const change = this.changeFrom(state.document, request.intent);
    if (!change) return rejected(request.workId, request.requestId, 'MissingTarget');

    const workRev = state.document.workRev + 1;
    const command: EditCommand = {
      operationId: request.operationId,
      workId: request.workId,
      kind: request.intent.kind,
      blockId: change.blockId,
      before: change.before,
      after: change.after,
      committedRev: workRev,
    };
    const history = History.append(state.history, command);
    const document = this.nextDocument(state.document, change.blocks, workRev);
    const next: OpenWorkState = { document, resumePrefs: state.resumePrefs, prefsSeq: state.prefsSeq, history };
    const result: EditResult = {
      status: 'accepted',
      workId: request.workId,
      requestId: request.requestId,
      workRev,
      prefsSeq: state.prefsSeq,
      document,
      canUndo: History.canUndo(history),
      canRedo: History.canRedo(history),
    };

    const failure = await this.commit(next, request, result);
    if (failure) return rejected(request.workId, request.requestId, failure);
    this.emit({ kind: 'accepted', operationId: request.operationId, result });
    return result;
  }

  async undo(request: MutationRequest): Promise<EditResult> {
    return this.step(request, 'undo');
  }

  async redo(request: MutationRequest): Promise<EditResult> {
    return this.step(request, 'redo');
  }

  async updatePrefs(envelope: Envelope, patch: Partial<ResumePrefs>): Promise<EditResult> {
    const blocked = this.leaseProblem(envelope);
    if (blocked) return rejected(envelope.workId, envelope.requestId, blocked);
    const state = this.states.get(envelope.workId);
    if (!state) return rejected(envelope.workId, envelope.requestId, 'WorkNotOpen');

    const prefsSeq = state.prefsSeq + 1;
    const next: OpenWorkState = {
      document: state.document,
      resumePrefs: { ...state.resumePrefs, ...patch },
      prefsSeq,
      history: state.history,
    };
    const result: EditResult = {
      status: 'noop',
      workId: envelope.workId,
      requestId: envelope.requestId,
      workRev: state.document.workRev,
    };
    const failure = await this.commit(next, envelope, result);
    if (failure) return rejected(envelope.workId, envelope.requestId, failure);
    this.emit({ kind: 'prefs', workId: envelope.workId, prefsSeq });
    return result;
  }

  private async step(request: MutationRequest, direction: 'undo' | 'redo'): Promise<EditResult> {
    const blocked = this.leaseProblem(request);
    if (blocked) return rejected(request.workId, request.requestId, blocked);
    const state = this.states.get(request.workId);
    if (!state) return rejected(request.workId, request.requestId, 'WorkNotOpen');
    if (request.expectedWorkRev !== state.document.workRev) {
      return rejected(request.workId, request.requestId, 'StaleRevision');
    }

    const moved = direction === 'undo' ? History.undo(state.history) : History.redo(state.history);
    if (!moved) {
      return rejected(request.workId, request.requestId, direction === 'undo' ? 'NothingToUndo' : 'NothingToRedo');
    }
    const applied = applyEditCommand(state.document, moved.command, direction);
    if (applied.status === 'inconsistent') {
      return rejected(request.workId, request.requestId, 'HistoryInconsistent');
    }

    const workRev = state.document.workRev + 1;
    const document = this.nextDocument(state.document, applied.blocks, workRev);
    const next: OpenWorkState = {
      document,
      resumePrefs: state.resumePrefs,
      prefsSeq: state.prefsSeq,
      history: moved.state,
    };
    const result: EditResult = {
      status: 'accepted',
      workId: request.workId,
      requestId: request.requestId,
      workRev,
      prefsSeq: state.prefsSeq,
      document,
      canUndo: History.canUndo(moved.state),
      canRedo: History.canRedo(moved.state),
    };

    const failure = await this.commit(next, request, result);
    if (failure) return rejected(request.workId, request.requestId, failure);
    this.emit({ kind: 'accepted', operationId: request.operationId, result });
    return result;
  }

  private leaseProblem(request: Envelope): string | null {
    if (!this.lease) return 'NoLease';
    if (
      request.processSessionId !== this.lease.processSessionId ||
      request.authorityEpoch !== this.lease.authorityEpoch
    ) {
      return 'StaleSession';
    }
    return null;
  }

  private changeFrom(document: WorkDocument, intent: RuleIntent): Change | null {
    if (intent.kind === 'add') {
      const after = intent.after;
      return { blockId: after.blockId, before: null, after, blocks: [...document.blocks, after] };
    }
    const current = document.blocks.find((block) => block.blockId === intent.blockId);
    if (!current) return null;
    if (intent.kind === 'remove') {
      const blocks = document.blocks.filter((block) => block.blockId !== intent.blockId);
      return { blockId: intent.blockId, before: current, after: null, blocks };
    }
    const after = intent.after;
    const blocks = document.blocks.map((block) => (block.blockId === intent.blockId ? after : block));
    return { blockId: intent.blockId, before: current, after, blocks };
  }

  private nextDocument(document: WorkDocument, blocks: WorkDocument['blocks'], workRev: number): WorkDocument {
    return { ...document, blocks, workRev, updatedAt: new Date(this.clock.now()).toISOString() };
  }

  /** 只有原生检查点确认后 state 才发布；失败返回原因并保留旧状态。 */
  private async commit(
    next: OpenWorkState,
    request: EditRequest | Envelope,
    result: EditResult
  ): Promise<string | null> {
    if (!this.lease) return 'NoLease';
    try {
      await this.session.checkpoint(this.lease, next, request, result);
    } catch {
      return 'CheckpointFailed';
    }
    this.states.set(next.document.workId, next);
    return null;
  }

  private emit(event: WorkEvent): void {
    for (const listener of [...this.listeners]) listener(event);
  }
}
