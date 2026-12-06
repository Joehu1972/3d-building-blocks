import type { HistoryState } from '../domain/commands.js';
import type { ResumePrefs, WorkDocument } from '../domain/types.js';
import type { EditRequest, EditResult, Envelope } from './protocol.js';

/** 原生进程内检查点租约：进程会话 + 逻辑权威代次。 */
export type Lease = Readonly<{ processSessionId: string; authorityEpoch: number }>;

export type OpenWorkState = Readonly<{
  document: WorkDocument;
  resumePrefs: ResumePrefs;
  prefsSeq: number;
  history: HistoryState;
}>;

export interface Session {
  acquire(): Promise<{ lease: Lease; works: readonly OpenWorkState[] }>;
  checkpoint(
    lease: Lease,
    state: OpenWorkState,
    request: EditRequest | Envelope,
    result: EditResult
  ): Promise<void>;
  query(lease: Lease, workId: string, requestId: string): Promise<EditResult | 'unknown' | 'expired'>;
}
