import type { EditResult, Envelope } from '../ports/protocol.js';
import type { Lease, OpenWorkState, QueriedResult, Session } from '../ports/session.js';

/**
 * Session 后端选择与适配（UTS 原生 / 内存降级）。
 *
 * 这里是应用启动装配的可测边界：真正的 UTS 插件不进入本模块，
 * `createNativeSession` 只按 `interface.uts` 的同名函数做 JSON 适配；
 * 没有 Android 原生插件时一律使用内存 Session，并由 UI 明确显示降级状态，
 * 不能把内存 Session 的通过当成原生 G0 证据。
 */

export type SessionBackendKind = 'native' | 'in-memory';

export type SessionCapability = Readonly<{
  /** uni.getSystemInfoSync().platform（android/web/ios/devtools 等）。 */
  platform: string;
  /** 逻辑侧能解析到可用的 block-runtime 原生插件。 */
  nativePlugin: boolean;
}>;

export type SessionBackendReason =
  | 'native-plugin-available'
  | 'native-plugin-unavailable'
  | 'platform-not-android';

export type SessionBackendDescriptor = Readonly<{
  kind: SessionBackendKind;
  native: boolean;
  degraded: boolean;
  label: string;
  reason: SessionBackendReason;
}>;

export type BackendSession = Session & Readonly<{ backend: SessionBackendKind }>;

function isAndroidPlatform(platform: string): boolean {
  const normalized = platform.trim().toLowerCase();
  return normalized === 'android' || normalized === 'app-android';
}

/**
 * 纯选择逻辑：只有 Android 且原生插件可用时才返回 native；
 * H5/测试/无插件/其它平台都返回 in-memory，并带 degraded 标记。
 */
export function selectSessionBackend(capability: SessionCapability): SessionBackendDescriptor {
  if (!isAndroidPlatform(capability.platform)) {
    return {
      kind: 'in-memory',
      native: false,
      degraded: true,
      label: '内存检查点（降级，非原生）',
      reason: 'platform-not-android',
    };
  }
  if (!capability.nativePlugin) {
    return {
      kind: 'in-memory',
      native: false,
      degraded: true,
      label: '内存检查点（降级，非原生）',
      reason: 'native-plugin-unavailable',
    };
  }
  return {
    kind: 'native',
    native: true,
    degraded: false,
    label: 'Android 原生进程内检查点',
    reason: 'native-plugin-available',
  };
}

export type NativeLeasePayload = Readonly<{ processSessionId: string; authorityEpoch: number }>;

export type NativeCheckpointPayload = Readonly<{
  workId: string;
  requestId: string;
  document: string;
  resumePrefs: string;
  prefsSeq: number;
  history: string;
  result: string;
}>;

export type NativeCheckpointSnapshot = Readonly<{
  workId: string;
  document: string;
  resumePrefs: string;
  prefsSeq: number;
  history: string;
}>;

export type NativeCheckpointQueryResult = Readonly<{ status: string; result: string }>;

/**
 * `interface.uts` 在逻辑侧的调用面。函数同步、只收发 JSON 普通值；
 * `listCheckpoints` 用于同进程逻辑重建时恢复已打开作品（UTS 侧未编译验证）。
 */
export type NativeCheckpointModule = Readonly<{
  acquireLease(): NativeLeasePayload;
  checkpoint(lease: NativeLeasePayload, payload: NativeCheckpointPayload): void;
  queryCheckpoint(
    lease: NativeLeasePayload,
    workId: string,
    requestId: string
  ): NativeCheckpointQueryResult;
  releaseLease?(lease: NativeLeasePayload): void;
  dropWorkCheckpoint?(lease: NativeLeasePayload, workId: string): void;
  listCheckpoints?(): readonly NativeCheckpointSnapshot[];
}>;

/** 只接受具备三个必需原语的插件对象；缺一个就按插件不可用处理。 */
export function asNativeCheckpointModule(value: unknown): NativeCheckpointModule | null {
  if (value === null || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (typeof record.acquireLease !== 'function') return null;
  if (typeof record.checkpoint !== 'function') return null;
  if (typeof record.queryCheckpoint !== 'function') return null;
  return value as NativeCheckpointModule;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function parseJson<T>(value: string, label: string): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new Error(`InvalidCheckpoint:${label}`);
  }
}

/** 把 UTS 原生检查点适配成 `Session` 端口；不实现 UTS 本身。 */
export function createNativeSession(module: NativeCheckpointModule): BackendSession {
  let lease: Lease | null = null;

  return {
    backend: 'native',
    async acquire() {
      const acquired = module.acquireLease();
      lease = {
        processSessionId: acquired.processSessionId,
        authorityEpoch: acquired.authorityEpoch,
      };
      const snapshots = module.listCheckpoints ? module.listCheckpoints() : [];
      const works: OpenWorkState[] = snapshots.map((snapshot) => ({
        document: parseJson(snapshot.document, 'document'),
        resumePrefs: parseJson(snapshot.resumePrefs, 'resumePrefs'),
        prefsSeq: snapshot.prefsSeq,
        history: parseJson(snapshot.history, 'history'),
      }));
      return { lease, works };
    },
    currentLease() {
      return lease;
    },
    async checkpoint(current, state, request, result) {
      module.checkpoint(current, {
        workId: state.document.workId,
        requestId: request.requestId,
        document: JSON.stringify(state.document),
        resumePrefs: JSON.stringify(state.resumePrefs),
        prefsSeq: state.prefsSeq,
        history: JSON.stringify(state.history),
        result: JSON.stringify(result),
      });
    },
    async query(current, workId, requestId): Promise<QueriedResult> {
      try {
        const found = module.queryCheckpoint(current, workId, requestId);
        if (found.status === 'found') return parseJson<EditResult>(found.result, 'result');
        if (found.status === 'unknown') return 'unknown';
        return 'expired';
      } catch {
        // 旧租约/进程内结果已淘汰：按 expired 要求权威全量对账。
        return 'expired';
      }
    },
    dropWork(current, workId) {
      module.dropWorkCheckpoint?.(current, workId);
    },
    release(current) {
      module.releaseLease?.(current);
      if (
        lease &&
        lease.processSessionId === current.processSessionId &&
        lease.authorityEpoch === current.authorityEpoch
      ) {
        lease = null;
      }
    },
  };
}

/**
 * 内存 Session（H5/测试/无原生插件时的降级实现）。
 * 语义与测试用 FakeNative 一致：同进程 acquire 递增 authorityEpoch 并保留检查点；
 * 结果索引按 process/work/request 保留，旧租约查询返回 expired。
 * 数据只在当前页面内存中，刷新或重启即丢失。
 */
let memorySessionCounter = 0;

export function createMemorySession(
  options: Readonly<{ processSessionId?: string }> = {}
): BackendSession {
  memorySessionCounter += 1;
  const processSessionId = options.processSessionId ?? `memory-${memorySessionCounter}`;
  let authorityEpoch = 0;
  let lease: Lease | null = null;
  const checkpoints = new Map<string, OpenWorkState>();
  const results = new Map<string, EditResult>();

  const resultKey = (workId: string, requestId: string) =>
    `${processSessionId}:${workId}:${requestId}`;

  const matches = (candidate: Lease): boolean =>
    lease !== null &&
    candidate.processSessionId === lease.processSessionId &&
    candidate.authorityEpoch === lease.authorityEpoch;

  const assertLease = (candidate: Lease): void => {
    if (!matches(candidate)) throw new Error('StaleSession');
  };

  return {
    backend: 'in-memory',
    async acquire() {
      authorityEpoch += 1;
      lease = { processSessionId, authorityEpoch };
      return { lease, works: [...checkpoints.values()].map(clone) };
    },
    currentLease() {
      return lease;
    },
    async checkpoint(current, state, request, result) {
      assertLease(current);
      checkpoints.set(state.document.workId, clone(state));
      if (request && typeof (request as Envelope).requestId === 'string') {
        results.set(resultKey(state.document.workId, (request as Envelope).requestId), clone(result));
      }
    },
    async query(current, workId, requestId): Promise<QueriedResult> {
      if (!matches(current)) return 'expired';
      const found = results.get(resultKey(workId, requestId));
      return found === undefined ? 'unknown' : clone(found);
    },
    dropWork(current, workId) {
      assertLease(current);
      checkpoints.delete(workId);
      const prefix = `${processSessionId}:${workId}:`;
      for (const key of [...results.keys()]) {
        if (key.startsWith(prefix)) results.delete(key);
      }
    },
    release(current) {
      if (matches(current)) {
        authorityEpoch += 1;
        lease = null;
      }
    },
  };
}
