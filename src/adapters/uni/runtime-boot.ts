import type { Clock } from '../../domain/types.js';
import { appLifecycle } from '../../application/lifecycle.js';
import { assembleShellRuntime } from '../../features/runtime-assembly.js';
import type { AssembledShellRuntime } from '../../features/runtime-assembly.js';
import { installShellRuntime } from '../../features/runtime.js';
import type { RuntimeStatus } from '../../features/runtime.js';
import {
  asNativeCheckpointModule,
  createMemorySession,
  createNativeSession,
  selectSessionBackend,
} from '../../features/session-backend.js';
import type {
  NativeCheckpointModule,
  SessionBackendDescriptor,
  SessionCapability,
} from '../../features/session-backend.js';
import { asNativeStorageModule, createStorageBackend } from './native-storage.js';
import type { NativeStorageModule, StorageBackendDescriptor } from './native-storage.js';

/**
 * 应用启动装配：解析平台/原生插件，选择 Session 与存储后端，再安装唯一 ShellRuntime。
 *
 * - Android 且 block-runtime 插件可用：原生进程内检查点 + 原生双代文件 Repository；
 * - Android 但缺少任一必需存储原语：Session 仍可用原生，存储在 UI 明确标记为内存降级；
 * - H5/测试/无插件：内存 Session + 内存 Repository（降级，明确标记，不冒充原生 G0）；
 * - UTS 插件未编译/真机未验证时，装配只证明“选择与降级路径可测”，不是 G0 证据。
 */

type UniBridge = {
  getSystemInfoSync?: () => { platform?: string; uniPlatform?: string };
  requireNativePlugin?: (name: string) => unknown;
};

export type DetectedRuntimeEnvironment = Readonly<{
  platform: string;
  capability: SessionCapability;
  nativeModule: NativeCheckpointModule | null;
  storageModule: NativeStorageModule | null;
}>;

export type RuntimeBootResult = Readonly<{
  status: RuntimeStatus;
  assembled: AssembledShellRuntime;
  sessionDescriptor: SessionBackendDescriptor;
  storageDescriptor: StorageBackendDescriptor;
}>;

function uniBridge(): UniBridge | null {
  const globalRecord = globalThis as unknown as { uni?: UniBridge };
  return globalRecord.uni ?? null;
}

export function detectRuntimeEnvironment(): DetectedRuntimeEnvironment {
  const bridge = uniBridge();
  let platform = 'unknown';
  try {
    const info = bridge?.getSystemInfoSync?.();
    platform = info?.platform ?? info?.uniPlatform ?? 'unknown';
  } catch {
    platform = 'unknown';
  }

  let plugin: unknown = null;
  try {
    plugin = bridge?.requireNativePlugin ? bridge.requireNativePlugin('block-runtime') : null;
  } catch {
    plugin = null;
  }
  const nativeModule = asNativeCheckpointModule(plugin);
  const storageModule = asNativeStorageModule(plugin);

  return {
    platform,
    capability: { platform, nativePlugin: nativeModule !== null },
    nativeModule,
    storageModule,
  };
}

const systemClock: Clock = {
  now: () => Date.now(),
  set: (delayMs, run) => setTimeout(run, Math.max(0, delayMs)),
  clear: (id) => {
    clearTimeout(id as ReturnType<typeof setTimeout>);
  },
};

export function bootShellRuntime(): RuntimeBootResult {
  const environment = detectRuntimeEnvironment();
  const sessionDescriptor = selectSessionBackend(environment.capability);
  const session =
    sessionDescriptor.kind === 'native' && environment.nativeModule
      ? createNativeSession(environment.nativeModule)
      : createMemorySession();

  const leaseAuthority = () => session.currentLease?.() ?? null;
  const storageBackend = createStorageBackend({
    platform: environment.platform,
    module: environment.storageModule,
    leaseAuthority,
  });

  const assembled = assembleShellRuntime({
    session,
    repository: storageBackend.repository,
    clock: systemClock,
    sessionDescriptor,
    storageKind: storageBackend.descriptor.kind,
    storageLabel: storageBackend.descriptor.label,
    view: appLifecycle,
  });
  installShellRuntime(assembled.runtime);
  return {
    status: assembled.runtime.describe(),
    assembled,
    sessionDescriptor,
    storageDescriptor: storageBackend.descriptor,
  };
}
