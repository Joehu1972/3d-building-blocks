import type { NativeProbe, ProbePort, ProbeWriteResult } from '../../ports/probe.js';

/**
 * T02 原生探针编排（纯逻辑，可注入 fake 测试）。
 *
 * 固定七步顺序（与实施计划一致）：
 *   插件可编译 → 桥 ping → 宿主进程令牌 → 同进程重建 →
 *   私有文件首次可靠写读 → 强杀后恢复 → 离线 WebGL2。
 *
 * 本模块只决定“如何判定”和“失败码如何映射”，不产生原生能力。
 * 没有真实 HBuilderX/JDK/设备时，真实探针行必须在 native-spike.md 标
 * “未执行/阻塞”；fake 通过不得代替原生证据。
 */

export const PROBE_STEPS = [
  'plugin-compiled',
  'bridge-ping',
  'host-process-token',
  'same-process-rebuild',
  'private-file-first-write-read',
  'kill-recovery',
  'offline-webgl2',
] as const;

export type ProbeStepName = (typeof PROBE_STEPS)[number];
export type ProbeStepStatus = 'passed' | 'failed' | 'blocked';
export type ProbeReportStatus = 'passed' | 'failed' | 'incomplete';

export type ProbeStep = Readonly<{
  step: ProbeStepName;
  status: ProbeStepStatus;
  /** passed 时为 null；failed/blocked 时为稳定失败码。 */
  failureCode: string | null;
  detail: string;
}>;

export type ProbeReport = Readonly<{
  steps: readonly ProbeStep[];
  status: ProbeReportStatus;
  /** 仅 failed 步骤的失败码去重列表；blocked 记 NotExecuted 不混入失败。 */
  failureCodes: readonly string[];
}>;

export type ProbeEnvironment = Readonly<{
  /** 视图侧真实 `canvas.getContext('webgl2')` 结果；未知用 null。 */
  webgl2: boolean | null;
  /** 同进程逻辑重建；未提供则同进程步骤记 blocked，不伪造通过。 */
  rebuildSameProcess?: () => Promise<void>;
  /** 强杀宿主进程；未提供则强杀步骤记 blocked。 */
  restartHostProcess?: () => Promise<
    Readonly<{ memoryCleared: boolean; sessionChanged: boolean }>
  >;
}>;

export const NOT_EXECUTED = 'NotExecuted';

const HEX64 = /^[a-f0-9]{64}$/;

export function isSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && HEX64.test(value);
}

export type ProbeValidation =
  | Readonly<{ ok: true; probe: NativeProbe }>
  | Readonly<{ ok: false; reason: string }>;

/** 只接受完整合法结构；缺字段/类型错误不静默补默认值。 */
export function validateNativeProbe(value: unknown): ProbeValidation {
  if (value === null || typeof value !== 'object') return { ok: false, reason: 'not-an-object' };
  const record = value as Record<string, unknown>;
  if (typeof record.processSessionId !== 'string' || record.processSessionId.length === 0) {
    return { ok: false, reason: 'processSessionId' };
  }
  if (
    typeof record.authorityEpoch !== 'number' ||
    !Number.isInteger(record.authorityEpoch) ||
    record.authorityEpoch < 0
  ) {
    return { ok: false, reason: 'authorityEpoch' };
  }
  if (typeof record.hostPid !== 'number' || !Number.isInteger(record.hostPid) || record.hostPid <= 0) {
    return { ok: false, reason: 'hostPid' };
  }
  if (typeof record.filesDirAvailable !== 'boolean') return { ok: false, reason: 'filesDirAvailable' };
  if (typeof record.durableWriteReadOk !== 'boolean') return { ok: false, reason: 'durableWriteReadOk' };
  return {
    ok: true,
    probe: {
      processSessionId: record.processSessionId,
      authorityEpoch: record.authorityEpoch,
      hostPid: record.hostPid,
      filesDirAvailable: record.filesDirAvailable,
      durableWriteReadOk: record.durableWriteReadOk,
    },
  };
}

export type WriteValidation =
  | Readonly<{ ok: true; result: ProbeWriteResult }>
  | Readonly<{ ok: false; reason: string }>;

export function validateWriteResult(value: unknown): WriteValidation {
  if (value === null || typeof value !== 'object') return { ok: false, reason: 'not-an-object' };
  const record = value as Record<string, unknown>;
  if (!isSha256Hex(record.sha256)) return { ok: false, reason: 'sha256' };
  if (typeof record.synced !== 'boolean') return { ok: false, reason: 'synced' };
  if (typeof record.replaced !== 'boolean') return { ok: false, reason: 'replaced' };
  return {
    ok: true,
    result: { sha256: record.sha256, synced: record.synced, replaced: record.replaced },
  };
}

/** 稳定失败码映射：日志只允许阶段/哈希，不含用户路径、密钥或作品内容。 */
export function mapProbeFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const lower = message.toLowerCase();
  if (lower.includes('webgl2unsupported')) return 'WebGL2Unsupported';
  if (lower.includes('pluginunavailable')) return 'PluginUnavailable';
  if (lower.includes('stalesession')) return 'StaleSession';
  if (lower.includes('filesdir') || lower.includes('files dir')) return 'FilesDirUnavailable';
  if (lower.includes('checksum') || lower.includes('verifyfailed')) return 'VerifyFailed';
  if (lower.includes('sync')) return 'SyncFailed';
  if (lower.includes('replace') || lower.includes('rename')) return 'ReplaceFailed';
  if (lower.includes('invalidprobe')) return 'InvalidProbe';
  return 'ProbeError';
}

function failureDetail(prefix: string, reason: string): string {
  return `${prefix}: ${reason}`;
}

/**
 * 按固定顺序执行探针。任何一步失败都保留该步失败码；
 * 缺少某步所需证据时记 blocked，整体结果为 incomplete，绝不显示“总通过”。
 */
export async function runProbeSequence(
  port: ProbePort,
  environment: ProbeEnvironment
): Promise<ProbeReport> {
  const steps: ProbeStep[] = [];
  let probe: NativeProbe | null = null;
  let pluginReady = false;

  // 1. 插件可编译（能被逻辑侧解析并返回合法 NativeProbe）。
  try {
    const raw = await port.acquireProbe();
    const validated = validateNativeProbe(raw);
    if (!validated.ok) {
      steps.push({
        step: 'plugin-compiled',
        status: 'failed',
        failureCode: 'InvalidProbe',
        detail: failureDetail('plugin-compiled', validated.reason),
      });
    } else {
      probe = validated.probe;
      pluginReady = true;
      steps.push({
        step: 'plugin-compiled',
        status: 'passed',
        failureCode: null,
        detail: 'plugin-resolved',
      });
    }
  } catch (error) {
    steps.push({
      step: 'plugin-compiled',
      status: 'failed',
      failureCode: mapProbeFailure(error),
      detail: failureDetail('plugin-compiled', mapProbeFailure(error)),
    });
  }

  // 2. 桥 ping：内存通道可往返（允许空值，抛错才算失败）。
  if (!pluginReady) {
    steps.push({
      step: 'bridge-ping',
      status: 'blocked',
      failureCode: NOT_EXECUTED,
      detail: 'requires plugin-compiled',
    });
  } else {
    try {
      await port.getMemoryProbe('__probe_ping__');
      steps.push({ step: 'bridge-ping', status: 'passed', failureCode: null, detail: 'memory-channel-ok' });
    } catch (error) {
      steps.push({
        step: 'bridge-ping',
        status: 'failed',
        failureCode: mapProbeFailure(error),
        detail: failureDetail('bridge-ping', mapProbeFailure(error)),
      });
    }
  }

  // 3. 宿主进程令牌：session/pid/filesDir 均为真实值。
  if (!probe) {
    steps.push({
      step: 'host-process-token',
      status: 'blocked',
      failureCode: NOT_EXECUTED,
      detail: 'requires plugin-compiled',
    });
  } else if (!probe.filesDirAvailable) {
    steps.push({
      step: 'host-process-token',
      status: 'failed',
      failureCode: 'FilesDirUnavailable',
      detail: 'filesDir unavailable',
    });
  } else {
    steps.push({
      step: 'host-process-token',
      status: 'passed',
      failureCode: null,
      detail: `host-pid:${probe.hostPid}`,
    });
  }

  // 4. 同进程逻辑重建后原生内存仍保留。
  if (!probe) {
    steps.push({
      step: 'same-process-rebuild',
      status: 'blocked',
      failureCode: NOT_EXECUTED,
      detail: 'requires plugin-compiled',
    });
  } else if (!environment.rebuildSameProcess) {
    steps.push({
      step: 'same-process-rebuild',
      status: 'blocked',
      failureCode: NOT_EXECUTED,
      detail: 'requires same-process logic rebuild evidence',
    });
  } else {
    try {
      await port.putMemoryProbe('same-process', 'kept');
      await environment.rebuildSameProcess();
      const kept = await port.getMemoryProbe('same-process');
      if (kept !== 'kept') {
        steps.push({
          step: 'same-process-rebuild',
          status: 'failed',
          failureCode: 'MemoryLost',
          detail: 'memory value missing after rebuild',
        });
      } else {
        steps.push({
          step: 'same-process-rebuild',
          status: 'passed',
          failureCode: null,
          detail: 'memory-kept',
        });
      }
    } catch (error) {
      steps.push({
        step: 'same-process-rebuild',
        status: 'failed',
        failureCode: mapProbeFailure(error),
        detail: failureDetail('same-process-rebuild', mapProbeFailure(error)),
      });
    }
  }

  // 5. 私有文件首次可靠写读：synced 且 replaced 且哈希合法。
  if (!probe) {
    steps.push({
      step: 'private-file-first-write-read',
      status: 'blocked',
      failureCode: NOT_EXECUTED,
      detail: 'requires plugin-compiled',
    });
  } else {
    try {
      const raw = await port.writeReadProbe('block-runtime-probe');
      const validated = validateWriteResult(raw);
      if (!validated.ok) {
        steps.push({
          step: 'private-file-first-write-read',
          status: 'failed',
          failureCode: 'InvalidProbe',
          detail: failureDetail('write-read', validated.reason),
        });
      } else if (!validated.result.synced) {
        steps.push({
          step: 'private-file-first-write-read',
          status: 'failed',
          failureCode: 'SyncFailed',
          detail: 'write not synced',
        });
      } else if (!validated.result.replaced) {
        steps.push({
          step: 'private-file-first-write-read',
          status: 'failed',
          failureCode: 'ReplaceFailed',
          detail: 'replace not confirmed',
        });
      } else {
        steps.push({
          step: 'private-file-first-write-read',
          status: 'passed',
          failureCode: null,
          detail: `sha256:${validated.result.sha256.slice(0, 12)}`,
        });
      }
    } catch (error) {
      steps.push({
        step: 'private-file-first-write-read',
        status: 'failed',
        failureCode: mapProbeFailure(error),
        detail: failureDetail('write-read', mapProbeFailure(error)),
      });
    }
  }

  // 6. 强杀后：内存消失、session 改变，文件探针仍可恢复写读。
  if (!probe) {
    steps.push({
      step: 'kill-recovery',
      status: 'blocked',
      failureCode: NOT_EXECUTED,
      detail: 'requires plugin-compiled',
    });
  } else if (!environment.restartHostProcess) {
    steps.push({
      step: 'kill-recovery',
      status: 'blocked',
      failureCode: NOT_EXECUTED,
      detail: 'requires host process kill evidence',
    });
  } else {
    try {
      const outcome = await environment.restartHostProcess();
      if (!outcome.memoryCleared) {
        steps.push({
          step: 'kill-recovery',
          status: 'failed',
          failureCode: 'MemoryPersisted',
          detail: 'native memory survived host restart',
        });
      } else if (!outcome.sessionChanged) {
        steps.push({
          step: 'kill-recovery',
          status: 'failed',
          failureCode: 'SessionUnchanged',
          detail: 'processSessionId did not change',
        });
      } else {
        const lingering = await port.getMemoryProbe('same-process');
        if (lingering !== null) {
          steps.push({
            step: 'kill-recovery',
            status: 'failed',
            failureCode: 'MemoryPersisted',
            detail: 'memory probe readable after restart',
          });
        } else {
          const raw = await port.writeReadProbe('block-runtime-recovered');
          const validated = validateWriteResult(raw);
          if (!validated.ok || !validated.result.synced || !validated.result.replaced) {
            steps.push({
              step: 'kill-recovery',
              status: 'failed',
              failureCode: validated.ok ? 'SyncFailed' : 'InvalidProbe',
              detail: 'file probe not recoverable after restart',
            });
          } else {
            steps.push({
              step: 'kill-recovery',
              status: 'passed',
              failureCode: null,
              detail: 'file-recovered',
            });
          }
        }
      }
    } catch (error) {
      steps.push({
        step: 'kill-recovery',
        status: 'failed',
        failureCode: mapProbeFailure(error),
        detail: failureDetail('kill-recovery', mapProbeFailure(error)),
      });
    }
  }

  // 7. 离线 WebGL2：只认视图侧真实 getContext('webgl2')。
  if (environment.webgl2 === true) {
    steps.push({ step: 'offline-webgl2', status: 'passed', failureCode: null, detail: 'webgl2-context-ok' });
  } else if (environment.webgl2 === false) {
    steps.push({
      step: 'offline-webgl2',
      status: 'failed',
      failureCode: 'WebGL2Unsupported',
      detail: 'webgl2 context unavailable; no WebGL1 fallback',
    });
  } else {
    steps.push({
      step: 'offline-webgl2',
      status: 'blocked',
      failureCode: NOT_EXECUTED,
      detail: 'webgl2 capability unknown',
    });
  }

  const failed = steps.filter((step) => step.status === 'failed');
  const blocked = steps.filter((step) => step.status === 'blocked');
  const failureCodes = [...new Set(failed.map((step) => step.failureCode ?? 'ProbeError'))];
  const status: ProbeReportStatus =
    failed.length > 0 ? 'failed' : blocked.length > 0 ? 'incomplete' : 'passed';
  return { steps, status, failureCodes };
}

/** 插件整体不可用时的报告：全部记 blocked，不伪造任何一步通过。 */
export function blockedProbeReport(detail: string): ProbeReport {
  return {
    steps: PROBE_STEPS.map((step) => ({
      step,
      status: 'blocked' as const,
      failureCode: NOT_EXECUTED,
      detail,
    })),
    status: 'incomplete',
    failureCodes: [],
  };
}
