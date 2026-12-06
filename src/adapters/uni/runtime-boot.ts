import type { Clock } from '../../domain/types.js';
import { appLifecycle } from '../../application/lifecycle.js';
import { MemoryRepository } from '../storage/memory.js';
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

/**
 * 应用启动装配：解析平台/原生插件，选择 Session 后端，再安装唯一 ShellRuntime。
 *
 * - Android 且 block-runtime 插件可用：原生进程内检查点；
 * - H5/测试/无插件：内存 Session（降级，明确标记，不冒充原生 G0）；
 * - 本次未接原生存储适配，工作区使用内存 Repository，状态里必须显示“内存存储”。
 */

type UniBridge = {
  getSystemInfoSync?: () => { platform?: string; uniPlatform?: string };
  requireNativePlugin?: (name: string) => unknown;
};

export type DetectedRuntimeEnvironment = Readonly<{
  platform: string;
  capability: SessionCapability;
  nativeModule: NativeCheckpointModule | null;
}>;

export type RuntimeBootResult = Readonly<{
  status: RuntimeStatus;
  assembled: AssembledShellRuntime;
  sessionDescriptor: SessionBackendDescriptor;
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

  let nativeModule: NativeCheckpointModule | null = null;
  try {
    const plugin = bridge?.requireNativePlugin ? bridge.requireNativePlugin('block-runtime') : null;
    nativeModule = asNativeCheckpointModule(plugin);
  } catch {
    nativeModule = null;
  }

  return {
    platform,
    capability: { platform, nativePlugin: nativeModule !== null },
    nativeModule,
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

  const repository = new MemoryRepository({
    leaseAuthority: () => session.currentLease?.() ?? null,
  });
  const assembled = assembleShellRuntime({
    session,
    repository,
    clock: systemClock,
    sessionDescriptor,
    storageKind: 'memory',
    view: appLifecycle,
  });
  installShellRuntime(assembled.runtime);
  return { status: assembled.runtime.describe(), assembled, sessionDescriptor };
}
