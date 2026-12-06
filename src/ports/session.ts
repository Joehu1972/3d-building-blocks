import type { HistoryState } from '../domain/commands.js';
import type { ResumePrefs, WorkDocument } from '../domain/types.js';
import type { EditRequest, EditResult, Envelope } from './protocol.js';

/** 原生进程内检查点租约：进程会话 + 逻辑权威代次。 */
export type Lease = Readonly<{ processSessionId: string; authorityEpoch: number }>;

/**
 * 检查点同时保存作品文档、继续偏好、历史与最近结果；
 * 同一作品的所有写入在原生作品锁内串行，旧租约写入必须被拒绝。
 */
export type OpenWorkState = Readonly<{
  document: WorkDocument;
  resumePrefs: ResumePrefs;
  prefsSeq: number;
  history: HistoryState;
}>;

/** 查询结果：unknown 只重发原请求，expired 要求权威全量对账。 */
export type QueriedResult = EditResult | 'unknown' | 'expired';

export interface Session {
  acquire(): Promise<{ lease: Lease; works: readonly OpenWorkState[] }>;
  /** 当前有效的原生租约；保存协调用它核对回执归属。 */
  currentLease?(): Lease | null;
  checkpoint(
    lease: Lease,
    state: OpenWorkState,
    request: EditRequest | Envelope,
    result: EditResult
  ): Promise<void>;
  /**
   * 按原 requestId 查询结果。结果索引按 process/work/request 保留，
   * 同进程 acquire 新租约后仍可查询旧 requestId；旧租约本身返回 expired。
   */
  query(lease: Lease, workId: string, requestId: string): Promise<QueriedResult>;
  /** 删除确认后清除该作品的检查点与结果索引；旧租约或旧作品不得再被恢复。 */
  dropWork?(lease: Lease, workId: string): void;
  /** 逻辑运行时主动退出：之后旧租约的回调与写入都必须被原生侧拒绝。 */
  release?(lease: Lease): void;
}
