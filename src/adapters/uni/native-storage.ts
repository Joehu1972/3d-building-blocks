import type {
  DeleteMarkerCommitRequest,
  DurableCommitPort,
  DurableWriteResult,
  FileReaderPort,
  GenerationCommitRequest,
  Repository,
} from '../../ports/repository.js';
import type { Lease } from '../../ports/session.js';
import { storageKindLabel } from '../../features/runtime.js';
import { createHashPort } from '../storage/sha256.js';
import { MemoryRepository } from '../storage/memory.js';
import { StorageRepository } from '../storage/repository.js';

/**
 * Android 原生双代存储适配（T10/T11 接线）。
 *
 * 只按 `interface.uts` 的既有函数调用，不新增/猜测 UTS 原语：
 * - 读/列/删：`storageExists/storageReadUtf8/storageList/storageRemove`；
 * - 可靠提交：`storageCommitGeneration/storageCommitDeleteMarker`（原生作品锁内完成
 *   临时文件→同步→读回→原子替换→目录同步→再读回），逻辑侧继续复用
 *   `codec.ts`/`migration.ts`/`repository.ts` 的双代算法与校验；
 * - `storageQueueDepth` 仅作诊断，缺失不影响可用性。
 *
 * 缺任一必需原语、非 Android 或插件不可解析时一律降级为内存 Repository，
 * 并由 `RuntimeStatus.storage/label` 如实显示，绝不把未编译 UTS 当成已验证。
 */

const REQUIRED_NATIVE_STORAGE_FUNCTIONS = [
  'storageExists',
  'storageReadUtf8',
  'storageList',
  'storageRemove',
  'storageCommitGeneration',
  'storageCommitDeleteMarker',
] as const;

/** 逻辑侧看到的 UTS 存储调用面；函数同步、只收发 JSON 普通值。 */
export type NativeStorageModule = Readonly<{
  storageExists(path: string): boolean;
  storageReadUtf8(path: string): string;
  storageList(dirPath: string): readonly string[];
  storageRemove(path: string): void;
  storageCommitGeneration(lease: Lease, request: GenerationCommitRequest): DurableWriteResult;
  storageCommitDeleteMarker(lease: Lease, request: DeleteMarkerCommitRequest): DurableWriteResult;
  storageQueueDepth?(workId: string): number;
}>;

/** 缺任一必需函数即返回 null，调用方必须按“原生存储不可用”降级。 */
export function asNativeStorageModule(value: unknown): NativeStorageModule | null {
  if (value === null || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  for (const name of REQUIRED_NATIVE_STORAGE_FUNCTIONS) {
    if (typeof record[name] !== 'function') return null;
  }
  return value as NativeStorageModule;
}

function isAndroidPlatform(platform: string): boolean {
  const normalized = platform.trim().toLowerCase();
  return normalized === 'android' || normalized === 'app-android';
}

export type StorageBackendKind = 'native' | 'memory';
export type StorageBackendReason =
  | 'native-storage-available'
  | 'native-storage-unavailable'
  | 'platform-not-android';
/** 纯描述：选择结果指向哪个 Repository 工厂，便于测试与状态展示。 */
export type StorageRepositoryFactory = 'native-dual-generation' | 'memory';

export type StorageCapability = Readonly<{
  /** uni.getSystemInfoSync().platform（android/web/ios/devtools 等）。 */
  platform: string;
  /** `asNativeStorageModule` 是否解析到全部必需存储原语。 */
  nativeStorage: boolean;
}>;

export type StorageBackendDescriptor = Readonly<{
  kind: StorageBackendKind;
  degraded: boolean;
  reason: StorageBackendReason;
  label: string;
  factory: StorageRepositoryFactory;
}>;

/**
 * 纯选择逻辑：只有 Android 且插件具备全部必需存储原语时才返回 native；
 * H5/测试/无插件/缺函数都返回 memory 并带 degraded 标记。
 */
export function selectStorageBackend(capability: StorageCapability): StorageBackendDescriptor {
  if (!isAndroidPlatform(capability.platform)) {
    return {
      kind: 'memory',
      degraded: true,
      reason: 'platform-not-android',
      label: storageKindLabel('memory'),
      factory: 'memory',
    };
  }
  if (!capability.nativeStorage) {
    return {
      kind: 'memory',
      degraded: true,
      reason: 'native-storage-unavailable',
      label: storageKindLabel('memory'),
      factory: 'memory',
    };
  }
  return {
    kind: 'native',
    degraded: false,
    reason: 'native-storage-available',
    label: storageKindLabel('native'),
    factory: 'native-dual-generation',
  };
}

const encoder = new TextEncoder();

/** 用 UTS 只读原语实现 `FileReaderPort`；写入/替换由 `DurableCommitPort` 独占。 */
function nativeFileReader(module: NativeStorageModule): FileReaderPort {
  return {
    async exists(path: string): Promise<boolean> {
      return module.storageExists(path);
    },
    async list(dirPath: string): Promise<readonly string[]> {
      return module.storageList(dirPath);
    },
    async readback(path: string): Promise<Uint8Array> {
      return encoder.encode(module.storageReadUtf8(path));
    },
    async remove(path: string): Promise<void> {
      module.storageRemove(path);
    },
  };
}

export type NativeRepositoryOptions = Readonly<{
  module: NativeStorageModule;
  /** 当前有效租约；由 Session 提供，StorageRepository 每次提交/删除时核对。 */
  leaseAuthority: () => Lease | null;
}>;

/** 复用双代算法，只把可靠写路径换成原生原子提交原语。 */
export function createNativeRepository(options: NativeRepositoryOptions): Repository {
  const { module, leaseAuthority } = options;
  const durable: DurableCommitPort = {
    async commitGeneration(lease: Lease, request: GenerationCommitRequest): Promise<DurableWriteResult> {
      return module.storageCommitGeneration(lease, request);
    },
    async commitDeleteMarker(lease: Lease, request: DeleteMarkerCommitRequest): Promise<DurableWriteResult> {
      return module.storageCommitDeleteMarker(lease, request);
    },
  };
  return new StorageRepository({
    files: nativeFileReader(module),
    // interface.uts 未导出独立摘要函数，逻辑侧使用可注入的纯 JS/WebCrypto 端口；
    // 原生提交会按 payload 字节复算，校验不一致时提交失败而不是误标已保存。
    hash: createHashPort(),
    authority: leaseAuthority,
    durable,
  });
}

export type StorageBackendOptions = Readonly<{
  platform: string;
  module: NativeStorageModule | null;
  leaseAuthority: () => Lease | null;
}>;

export type StorageBackend = Readonly<{
  descriptor: StorageBackendDescriptor;
  repository: Repository;
}>;

/**
 * 启动装配入口：先纯选择，再按描述构造对应 Repository。
 * `kind` 与真实 Repository 永远一致，避免“显示原生、实际内存”的错配。
 */
export function createStorageBackend(options: StorageBackendOptions): StorageBackend {
  const descriptor = selectStorageBackend({
    platform: options.platform,
    nativeStorage: options.module !== null,
  });
  const repository =
    descriptor.factory === 'native-dual-generation' && options.module
      ? createNativeRepository({ module: options.module, leaseAuthority: options.leaseAuthority })
      : new MemoryRepository({ leaseAuthority: options.leaseAuthority });
  return { descriptor, repository };
}
