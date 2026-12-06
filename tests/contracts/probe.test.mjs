import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROBE_STEPS,
  mapProbeFailure,
  runProbeSequence,
  validateNativeProbe,
} from '../../.test-build/src/adapters/uni/probe.js';

/**
 * T02 纯逻辑测试：只验证探针编排、返回校验与失败码映射。
 * fake 通过不代表原生可用；真实 APK 证据在 docs/validation/native-spike.md
 * 中逐项标“未执行/阻塞”，不得用本文件冒充。
 */

const HEX64 = 'a'.repeat(64);

function makePort(overrides = {}) {
  const memory = new Map();
  const writes = [];
  const port = {
    acquireProbe: async () => ({
      processSessionId: 'p1',
      authorityEpoch: 1,
      hostPid: 4242,
      filesDirAvailable: true,
      durableWriteReadOk: true,
    }),
    putMemoryProbe: async (key, value) => {
      memory.set(key, value);
    },
    getMemoryProbe: async (key) => (memory.has(key) ? memory.get(key) : null),
    writeReadProbe: async (payload) => {
      writes.push(payload);
      return { sha256: HEX64, synced: true, replaced: true };
    },
    ...overrides,
  };
  return { port, memory, writes };
}

function environment(memory, overrides = {}) {
  return {
    webgl2: true,
    rebuildSameProcess: async () => {},
    restartHostProcess: async () => {
      if (memory) memory.clear();
      return { memoryCleared: true, sessionChanged: true };
    },
    ...overrides,
  };
}

test('七步顺序固定，全部满足才标 passed', async () => {
  const { port, memory } = makePort();
  const report = await runProbeSequence(port, environment(memory));
  assert.deepEqual(report.steps.map((step) => step.step), [...PROBE_STEPS]);
  assert.equal(PROBE_STEPS.length, 7);
  assert.equal(report.status, 'passed');
  assert.deepEqual(report.failureCodes, []);
  assert.ok(report.steps.every((step) => step.status === 'passed'));
});

test('插件不可用记为 PluginUnavailable，不外抛也不标通过', async () => {
  const { port, memory } = makePort({
    acquireProbe: async () => {
      throw new Error('PluginUnavailable: block-runtime');
    },
  });
  const report = await runProbeSequence(port, environment(memory));
  assert.equal(report.status, 'failed');
  assert.equal(report.steps[0].status, 'failed');
  assert.equal(report.steps[0].failureCode, 'PluginUnavailable');
});

test('同进程重建内存丢失判失败', async () => {
  const { port, memory } = makePort();
  const report = await runProbeSequence(
    port,
    environment(memory, {
      rebuildSameProcess: async () => {
        memory.clear();
      },
    })
  );
  const step = report.steps.find((entry) => entry.step === 'same-process-rebuild');
  assert.equal(step.status, 'failed');
  assert.equal(step.failureCode, 'MemoryLost');
  assert.equal(report.status, 'failed');
});

test('强杀后内存未清或 session 未变判失败', async () => {
  const { port, memory } = makePort();
  const report = await runProbeSequence(
    port,
    environment(memory, {
      restartHostProcess: async () => ({ memoryCleared: false, sessionChanged: true }),
    })
  );
  const step = report.steps.find((entry) => entry.step === 'kill-recovery');
  assert.equal(step.status, 'failed');
  assert.equal(step.failureCode, 'MemoryPersisted');
});

test('缺少强杀证据时记 blocked，整体 incomplete 而非 passed', async () => {
  const { port, memory } = makePort();
  const report = await runProbeSequence(port, environment(memory, { restartHostProcess: undefined }));
  const step = report.steps.find((entry) => entry.step === 'kill-recovery');
  assert.equal(step.status, 'blocked');
  assert.equal(step.failureCode, 'NotExecuted');
  assert.equal(report.status, 'incomplete');
});

test('WebGL2 不可用明确失败，不暗退 WebGL1', async () => {
  const { port, memory } = makePort();
  const report = await runProbeSequence(port, environment(memory, { webgl2: false }));
  const step = report.steps.find((entry) => entry.step === 'offline-webgl2');
  assert.equal(step.status, 'failed');
  assert.equal(step.failureCode, 'WebGL2Unsupported');
  assert.equal(report.status, 'failed');
});

test('WebGL2 能力未知记 blocked，不伪造离线结论', async () => {
  const { port, memory } = makePort();
  const report = await runProbeSequence(port, environment(memory, { webgl2: null }));
  const step = report.steps.find((entry) => entry.step === 'offline-webgl2');
  assert.equal(step.status, 'blocked');
  assert.equal(step.failureCode, 'NotExecuted');
});

test('写读返回 synced=false 不得标通过', async () => {
  const { port, memory } = makePort({
    writeReadProbe: async () => ({ sha256: HEX64, synced: false, replaced: true }),
  });
  const report = await runProbeSequence(port, environment(memory));
  const step = report.steps.find((entry) => entry.step === 'private-file-first-write-read');
  assert.equal(step.status, 'failed');
  assert.equal(step.failureCode, 'SyncFailed');
});

test('探针返回结构非法判 InvalidProbe', async () => {
  const { port, memory } = makePort({
    acquireProbe: async () => ({ processSessionId: '', authorityEpoch: 0, hostPid: 0 }),
  });
  const report = await runProbeSequence(port, environment(memory));
  assert.equal(report.steps[0].status, 'failed');
  assert.equal(report.steps[0].failureCode, 'InvalidProbe');
});

test('validateNativeProbe 只接受完整合法结构', () => {
  const ok = validateNativeProbe({
    processSessionId: 'p1',
    authorityEpoch: 0,
    hostPid: 99,
    filesDirAvailable: true,
    durableWriteReadOk: false,
  });
  assert.equal(ok.ok, true);
  assert.equal(validateNativeProbe(null).ok, false);
  assert.equal(validateNativeProbe({ hostPid: 1 }).ok, false);
});

test('失败码映射稳定且可区分', () => {
  assert.equal(mapProbeFailure(new Error('StaleSession: authorityEpoch')), 'StaleSession');
  assert.equal(mapProbeFailure(new Error('filesDirUnavailable')), 'FilesDirUnavailable');
  assert.equal(mapProbeFailure(new Error('verifyFailed: checksum')), 'VerifyFailed');
  assert.equal(mapProbeFailure(new Error('syncDirectoryMissing')), 'SyncFailed');
  assert.equal(mapProbeFailure(new Error('probeReplaceFailed: rename')), 'ReplaceFailed');
  assert.equal(mapProbeFailure(new Error('WebGL2Unsupported')), 'WebGL2Unsupported');
  assert.equal(mapProbeFailure(new Error('something else')), 'ProbeError');
  assert.equal(mapProbeFailure(undefined), 'ProbeError');
});
