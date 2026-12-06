import type { Clock, ResumePrefs, WorkDocument } from '../domain/types.js';
import type { EditCommand } from '../domain/commands.js';
import { applyEditCommand } from '../domain/commands.js';
import { History } from '../domain/history.js';
import { Rules } from '../domain/rules.js';
import type { RuleIntent } from '../domain/rules.js';
import { DEFAULT_RESUME_PREFS } from '../ports/repository.js';
import type { SaveSnapshot } from '../ports/repository.js';
import {
  dedupeKey,
  operationDigest,
} from '../ports/protocol.js';
import type { EditRequest, EditResult, Envelope, MutationRequest } from '../ports/protocol.js';
import type { Lease, OpenWorkState, QueriedResult, Session } from '../ports/session.js';

export type WorkEvent =
  | Readonly<{ kind: 'accepted'; operationId: string; result: EditResult }>
  | Readonly<{ kind: 'prefs'; workId: string; prefsSeq: number }>;

export type WorksOptions = Readonly<{
  session: Session;
  /** 首次读取作品；只在 Map 中没有权威状态时调用。 */
  load: (workId: string) => Promise<WorkDocument> | WorkDocument;
  clock: Clock;
}>;

const DEFAULT_PREFS: ResumePrefs = DEFAULT_RESUME_PREFS;

type Change = Readonly<{
  blockId: string;
  before: WorkDocument['blocks'][number] | null;
  after: WorkDocument['blocks'][number] | null;
  blocks: WorkDocument['blocks'];
}>;

type LedgerEntry = Readonly<{
  requestId: string;
  digest: string;
  result: EditResult;
}>;

function rejected(workId: string, requestId: string, reason: string): EditResult {
  return { status: 'rejected', workId, requestId, reason };
}

/**
 * 逻辑侧唯一编辑权威：每件打开作品持有权威快照、修订与历史。
 * 所有编辑经 Rules 复核、写入原生检查点确认后才原子发布；失败保留旧状态。
 *
 * 协议隔离：
 * - 去重键 (processSessionId, authorityEpoch, workId, operationId) 同时保存
 *   requestId、操作摘要和结果；相同 ID 同负载返回原结果，异负载 RequestConflict。
 * - 校验顺序为：租约 → 去重 → operationSeq 高水位 → 打开状态 → expectedWorkRev。
 *   否则重试会被自己已提交的新修订错误拒绝。
 * - 每 view 维护 operationSeq 高水位，旧序号不得当作新操作执行。
 */
export class Works {
  private readonly session: Session;
  private readonly load: WorksOptions['load'];
  private readonly clock: Clock;
  private lease: Lease | null = null;
  private readonly states = new Map<string, OpenWorkState>();
  private readonly listeners = new Set<(event: WorkEvent) => void>();
  private readonly ledger = new Map<string, LedgerEntry>();
  private readonly watermarks = new Map<string, number>();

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

  isOpen(workId: string): boolean {
    return this.states.has(workId);
  }

  /** 保存/删除协调需要当前原生租约与原子快照；状态本身仍是唯一权威。 */
  currentLease(): Lease | null {
    return this.lease;
  }

  /**
   * 原子采集保存快照：文档、偏好与 prefsSeq 必须来自同一时刻，
   * 且返回克隆，调用方无法用旧引用覆盖作品中心。
   */
  snapshot(workId: string): SaveSnapshot {
    const state = this.state(workId);
    return {
      document: JSON.parse(JSON.stringify(state.document)) as WorkDocument,
      resumePrefs: JSON.parse(JSON.stringify(state.resumePrefs)) as ResumePrefs,
      prefsSeq: state.prefsSeq,
    };
  }

  /**
   * 从可靠磁盘代恢复作品（历史为空）；供 Library.open 使用。
   * 已打开作品应由调用方优先返回内存权威，不经过这里。
   */
  restore(
    workId: string,
    resumePrefs: ResumePrefs,
    prefsSeq: number,
    document?: WorkDocument
  ): OpenWorkState {
    if (!this.lease) throw new Error('Works.acquire() must be called before restore()');
    const resolved = document ?? this.states.get(workId)?.document;
    if (!resolved) throw new Error(`Cannot restore work without document: ${workId}`);
    const state: OpenWorkState = {
      document: resolved,
      resumePrefs,
      prefsSeq,
      history: History.empty(),
    };
    this.states.set(workId, state);
    return state;
  }

  /** 删除确认后移除内存作品与历史；ID 由 Library 记录为不可复用。 */
  close(workId: string): void {
    this.states.delete(workId);
  }

  subscribe(listener: (event: WorkEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 查询已保存结果；只有当前租约有效时才允许，旧租约返回 expired。 */
  async lookup(
    request: Readonly<{
      processSessionId: string;
      authorityEpoch: number;
      workId: string;
      requestId: string;
    }>
  ): Promise<QueriedResult> {
    if (!this.lease) return 'expired';
    if (
      request.processSessionId !== this.lease.processSessionId ||
      request.authorityEpoch !== this.lease.authorityEpoch
    ) {
      return 'expired';
    }
    return this.session.query(this.lease, request.workId, request.requestId);
  }

  async execute(request: EditRequest): Promise<EditResult> {
    const blocked = this.leaseProblem(request);
    if (blocked) return rejected(request.workId, request.requestId, blocked);

    const duplicate = this.duplicateOf(request);
    if (duplicate) return duplicate;

    const sequenceProblem = this.sequenceProblem(request);
    if (sequenceProblem) return rejected(request.workId, request.requestId, sequenceProblem);

    const state = this.states.get(request.workId);
    if (!state) return rejected(request.workId, request.requestId, 'WorkNotOpen');
    if (request.expectedWorkRev !== state.document.workRev) {
      return this.remember(request, rejected(request.workId, request.requestId, 'StaleRevision'));
    }

    const verdict = Rules.evaluate(state.document, request.intent);
    if (verdict.status === 'noop') {
      return this.remember(request, {
        status: 'noop',
        workId: request.workId,
        requestId: request.requestId,
        workRev: state.document.workRev,
      });
    }
    if (verdict.status === 'invalid') {
      return this.remember(request, rejected(request.workId, request.requestId, verdict.reason));
    }

    const change = this.changeFrom(state.document, request.intent);
    if (!change) return this.remember(request, rejected(request.workId, request.requestId, 'MissingTarget'));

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
    const remembered = this.remember(request, result);
    this.emit({ kind: 'accepted', operationId: request.operationId, result: remembered });
    return remembered;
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

    const duplicate = this.duplicateOf(request);
    if (duplicate) return duplicate;

    const sequenceProblem = this.sequenceProblem(request);
    if (sequenceProblem) return rejected(request.workId, request.requestId, sequenceProblem);

    const state = this.states.get(request.workId);
    if (!state) return rejected(request.workId, request.requestId, 'WorkNotOpen');
    if (request.expectedWorkRev !== state.document.workRev) {
      return this.remember(request, rejected(request.workId, request.requestId, 'StaleRevision'));
    }

    const moved = direction === 'undo' ? History.undo(state.history) : History.redo(state.history);
    if (!moved) {
      return this.remember(
        request,
        rejected(request.workId, request.requestId, direction === 'undo' ? 'NothingToUndo' : 'NothingToRedo')
      );
    }
    const applied = applyEditCommand(state.document, moved.command, direction);
    if (applied.status === 'inconsistent') {
      return this.remember(request, rejected(request.workId, request.requestId, 'HistoryInconsistent'));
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
    const remembered = this.remember(request, result);
    this.emit({ kind: 'accepted', operationId: request.operationId, result: remembered });
    return remembered;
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

  /** 每 view（processSessionId/authorityEpoch/viewEpoch）维护 operationSeq 高水位。 */
  private viewKey(request: Envelope): string {
    return `${request.processSessionId}:${request.authorityEpoch}:${request.viewEpoch}`;
  }

  private sequenceProblem(request: MutationRequest): string | null {
    const high = this.watermarks.get(this.viewKey(request)) ?? 0;
    return request.operationSeq <= high ? 'StaleOperation' : null;
  }

  /** 命中已处理请求时返回原结果或冲突拒绝；未命中返回 null。 */
  private duplicateOf(request: EditRequest | MutationRequest): EditResult | null {
    const entry = this.ledger.get(dedupeKey(request, request.operationId));
    if (!entry) return null;
    if (entry.requestId === request.requestId && entry.digest === operationDigest(request)) {
      return entry.result;
    }
    return rejected(request.workId, request.requestId, 'RequestConflict');
  }

  /** 记住已处理请求并推进该 view 的高水位；返回同一结果对象供调用方发布。 */
  private remember(request: EditRequest | MutationRequest, result: EditResult): EditResult {
    this.ledger.set(dedupeKey(request, request.operationId), {
      requestId: request.requestId,
      digest: operationDigest(request),
      result,
    });
    const key = this.viewKey(request);
    const high = this.watermarks.get(key) ?? 0;
    if (request.operationSeq > high) this.watermarks.set(key, request.operationSeq);
    return result;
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
