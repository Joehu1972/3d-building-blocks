import type { RuleIntent } from '../domain/rules.js';
import type { WorkDocument } from '../domain/types.js';

export const PROTOCOL_VERSION = 1 as const;

/** 跨层消息共同信封：普通可序列化值，不含 Three.js/GPU/DOM 引用。 */
export type Envelope = Readonly<{
  protocolVersion: 1;
  processSessionId: string;
  authorityEpoch: number;
  viewEpoch: number;
  workId: string;
  requestId: string;
  modeEpoch: number;
  messageSeq: number;
}>;

/** 修改类请求：operationSeq 为每视图高水位，operationId 为一次物理操作。 */
export type MutationRequest = Envelope &
  Readonly<{
    operationId: string;
    operationSeq: number;
    expectedWorkRev: number;
  }>;

export type EditRequest = MutationRequest &
  Readonly<{
    intent: RuleIntent;
    candidateId: string;
  }>;

export type EditResult =
  | {
      status: 'accepted';
      workId: string;
      requestId: string;
      workRev: number;
      prefsSeq: number;
      document: WorkDocument;
      canUndo: boolean;
      canRedo: boolean;
    }
  | { status: 'noop'; workId: string; requestId: string; workRev: number }
  | { status: 'rejected'; workId: string; requestId: string; reason: string };
