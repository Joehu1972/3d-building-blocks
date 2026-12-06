import type { HistoryState } from '../domain/commands.js';
import type { RuleIntent } from '../domain/rules.js';
import type { BlockRecord, ResumePrefs, Vec3, WorkDocument } from '../domain/types.js';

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

/**
 * 视图已呈现的候选身份：逻辑侧复核“松手提交 == 屏幕上已呈现的同一确定变换”。
 * 只含普通可序列化值；candidateId 由稳定 token 字段确定生成，不含时间/随机。
 * status 只允许 valid/noop（release 门控另行过滤）。
 */
export type CandidateIdentity = Readonly<{
  candidateId: string;
  workId: string;
  workRev: number;
  viewEpoch: number;
  modeEpoch: number;
  cameraEpoch: number;
  layoutEpoch: number;
  surfaceId: string;
  level: number;
  after: BlockRecord;
  contacts: readonly Vec3[];
  status: 'valid' | 'noop' | 'invalid';
}>;

export type EditRequest = MutationRequest &
  Readonly<{
    intent: RuleIntent;
    candidateId: string;
    /**
     * 可选：附加已呈现候选的完整身份，供逻辑侧复核 preview == submit。
     * 不参与 operationDigest（同 operationId 的重试仍按原负载判定）。
     */
    presented?: CandidateIdentity;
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

/** 逻辑侧 → 视图的全量打开/重建快照；最多 300 块，JSON 普通值。 */
export type OpenSnapshot = Envelope &
  Readonly<{
    kind: 'open-snapshot';
    document: WorkDocument;
    resumePrefs: ResumePrefs;
    prefsSeq: number;
    history: HistoryState;
    canUndo: boolean;
    canRedo: boolean;
  }>;

/** 视图就绪：只声明新 viewEpoch，不携带作品副本。 */
export type ViewReady = Envelope & Readonly<{ kind: 'view-ready' }>;

export type EditMessage = EditRequest & Readonly<{ kind: 'edit-request' }>;

export type EditResultMessage = Envelope &
  Readonly<{ kind: 'edit-result'; result: EditResult }>;

/** 超时后按原 requestId 查询的结果；expired 要求权威全量对账。 */
export type QueryResult = Envelope &
  Readonly<{
    kind: 'query-result';
    forRequestId: string;
    result: EditResult | 'unknown' | 'expired';
  }>;

export type UpdatePrefs = Envelope &
  Readonly<{ kind: 'update-prefs'; patch: Partial<ResumePrefs> }>;

export type CancelGesture = Envelope &
  Readonly<{ kind: 'cancel-gesture'; reason: string }>;

export type ScenePhase = 'prepare' | 'activate' | 'suspend' | 'dispose';

/** 显式资源寿命消息，不依赖 renderjs 销毁钩子。 */
export type SceneCommand = Envelope &
  Readonly<{
    kind: ScenePhase;
    document?: WorkDocument;
    resumePrefs?: ResumePrefs;
  }>;

export type ProtocolMessage =
  | ViewReady
  | OpenSnapshot
  | EditMessage
  | EditResultMessage
  | QueryResult
  | UpdatePrefs
  | CancelGesture
  | SceneCommand;

/** 稳定序列化：键排序、拒绝函数/循环对象，保证操作摘要可复算。 */
export function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableSerialize(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(',')}}`;
}

/** 去重表键：同一原生进程/权威代次/作品内，operationId 唯一。 */
export function dedupeKey(
  envelope: Readonly<{ processSessionId: string; authorityEpoch: number; workId: string }>,
  operationId: string
): string {
  return `${envelope.processSessionId}:${envelope.authorityEpoch}:${envelope.workId}:${operationId}`;
}

/**
 * 操作摘要：相同 operationId 下用于区分“同负载重试”与“异负载冲突”。
 * 摘要不含 authority/view/mode 之外的可变结果，只含请求身份与语义。
 */
export function operationDigest(request: EditRequest | MutationRequest): string {
  const intent = 'intent' in request ? request.intent : null;
  const candidateId = 'candidateId' in request ? request.candidateId : null;
  return stableSerialize({
    requestId: request.requestId,
    operationSeq: request.operationSeq,
    expectedWorkRev: request.expectedWorkRev,
    intent,
    candidateId,
  });
}
