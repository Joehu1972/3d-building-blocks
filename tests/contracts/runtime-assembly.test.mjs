import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemorySession,
  createNativeSession,
  selectSessionBackend,
} from '../../.test-build/src/features/session-backend.js';
import { assembleShellRuntime } from '../../.test-build/src/features/runtime-assembly.js';
import { MemoryRepository } from '../../.test-build/src/adapters/storage/memory.js';
import { FakeRepository, fakeClock } from '../helpers/fakes.mjs';

const document = {
  workId: 'w',
  name: '作品 w',
  createdAt: '2026-12-07T00:00:00.000Z',
  updatedAt: '2026-12-07T00:00:00.000Z',
  schemaVersion: 1,
  catalogVersion: 1,
  anchorConvention: 'first-cell-center-v1',
  board: { width: 32, depth: 32, height: 16, capacity: 300 },
  workRev: 0,
  blocks: [],
};

const prefs = {
  camera: { target: [16, 0, 16], azimuth: 0.8, elevation: 0.6, distance: 40 },
  material: { typeId: 'brick-1x1', colorId: 'cream', rotationQuarterTurns: 0 },
  mode: 'place',
  selectedBlockId: null,
  tray: { category: 'bricks', page: 0 },
};

function workState(workId = 'w') {
  return {
    document: { ...document, workId },
    resumePrefs: prefs,
    prefsSeq: 0,
    history: { commands: [], cursor: 0 },
  };
}

test('装配选择逻辑按平台与原生插件返回明确 native/in-memory 描述', () => {
  const native = selectSessionBackend({ platform: 'android', nativePlugin: true });
  assert.equal(native.kind, 'native');
  assert.equal(native.native, true);
  assert.equal(native.degraded, false);
  assert.equal(native.reason, 'native-plugin-available');

  const h5 = selectSessionBackend({ platform: 'web', nativePlugin: false });
  assert.equal(h5.kind, 'in-memory');
  assert.equal(h5.native, false);
  assert.equal(h5.degraded, true);
  assert.equal(h5.reason, 'platform-not-android');

  const androidWithoutPlugin = selectSessionBackend({ platform: 'android', nativePlugin: false });
  assert.equal(androidWithoutPlugin.kind, 'in-memory');
  assert.equal(androidWithoutPlugin.degraded, true);
  assert.equal(androidWithoutPlugin.reason, 'native-plugin-unavailable');

  // 即便宿主误报插件可用，非 Android 平台也不能冒充原生检查点。
  const ios = selectSessionBackend({ platform: 'ios', nativePlugin: true });
  assert.equal(ios.kind, 'in-memory');
  assert.equal(ios.degraded, true);
});

test('内存 Session 保留同进程检查点、旧租约查询 expired，并显式标记降级', async () => {
  const session = createMemorySession({ processSessionId: 'mem-1' });
  assert.equal(session.backend, 'in-memory');
  const first = await session.acquire();
  assert.deepEqual(first.lease, { processSessionId: 'mem-1', authorityEpoch: 1 });
  assert.deepEqual(first.works, []);

  const state = workState();
  const request = { requestId: 'r1' };
  const result = { status: 'accepted', workId: 'w', requestId: 'r1', workRev: 1, prefsSeq: 0, document, canUndo: true, canRedo: false };
  await session.checkpoint(first.lease, state, request, result);
  assert.deepEqual(await session.query(first.lease, 'w', 'r1'), result);

  // 同进程重建：检查点仍在、权威代次递增，旧租约被拒绝。
  const second = await session.acquire();
  assert.equal(second.lease.processSessionId, 'mem-1');
  assert.equal(second.lease.authorityEpoch, 2);
  assert.equal(second.works.length, 1);
  assert.equal(second.works[0].document.workId, 'w');
  assert.equal(await session.query(first.lease, 'w', 'r1'), 'expired');

  session.dropWork(second.lease, 'w');
  assert.equal(await session.query(second.lease, 'w', 'r1'), 'unknown');
});

test('原生 Session 适配只传 JSON 普通值并按原名调用 UTS 原语', async () => {
  const calls = [];
  const result = { status: 'accepted', workId: 'w', requestId: 'r1', workRev: 1, prefsSeq: 0, document, canUndo: true, canRedo: false };
  const module = {
    acquireLease: () => ({ processSessionId: 'native-1', authorityEpoch: 7 }),
    listCheckpoints: () => [
      {
        workId: 'w',
        document: JSON.stringify(document),
        resumePrefs: JSON.stringify(prefs),
        prefsSeq: 2,
        history: JSON.stringify({ commands: [], cursor: 0 }),
      },
    ],
    checkpoint: (lease, payload) => calls.push(['checkpoint', lease, payload]),
    queryCheckpoint: (lease, workId, requestId) => {
      calls.push(['query', lease, workId, requestId]);
      return { status: 'found', result: JSON.stringify(result) };
    },
    releaseLease: (lease) => calls.push(['release', lease]),
    dropWorkCheckpoint: (lease, workId) => calls.push(['drop', lease, workId]),
  };

  const session = createNativeSession(module);
  assert.equal(session.backend, 'native');
  const acquired = await session.acquire();
  assert.deepEqual(acquired.lease, { processSessionId: 'native-1', authorityEpoch: 7 });
  assert.equal(acquired.works.length, 1);
  assert.equal(acquired.works[0].document.workId, 'w');
  assert.equal(acquired.works[0].prefsSeq, 2);

  await session.checkpoint(acquired.lease, acquired.works[0], { requestId: 'r1' }, result);
  assert.deepEqual(await session.query(acquired.lease, 'w', 'r1'), result);
  session.dropWork(acquired.lease, 'w');
  session.release(acquired.lease);
  assert.equal(calls[0][0], 'checkpoint');
  assert.equal(typeof calls[0][2].document, 'string');
  assert.equal(typeof calls[0][2].history, 'string');
  assert.equal(typeof calls[0][2].result, 'string');
  assert.deepEqual(calls.map((call) => call[0]), ['checkpoint', 'query', 'drop', 'release']);
});

test('应用组装把 Session 接入 Works/Autosave/Library 并暴露降级状态', async () => {
  const session = createMemorySession({ processSessionId: 'mem-assembly' });
  const repository = new FakeRepository({ documents: [], autoResolve: true });
  const clock = fakeClock();
  const descriptor = selectSessionBackend({ platform: 'web', nativePlugin: false });
  const assembled = assembleShellRuntime({
    session,
    repository,
    clock,
    sessionDescriptor: descriptor,
    storageKind: 'memory',
  });

  assert.equal(assembled.runtime.describe().session.kind, 'in-memory');
  assert.equal(assembled.runtime.describe().storage, 'memory');
  // 存储文案与 kind 一致：默认按 kind 生成，且不冒充原生双代文件。
  assert.equal(assembled.runtime.describe().storageLabel, '内存（降级，非原生 G0）');
  await assembled.whenReady();
  assert.equal(assembled.runtime.describe().ready, true);
  assert.equal(assembled.works.currentLease().processSessionId, 'mem-assembly');

  const created = await assembled.runtime.create();
  assert.equal(created.status, 'created');
  assert.equal(created.state.document.workId.length > 0, true);
  const listed = await assembled.runtime.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].workId, created.state.document.workId);
  assert.equal(assembled.runtime.lease().processSessionId, 'mem-assembly');
  assert.equal(assembled.runtime.state(created.state.document.workId).document.workRev, 0);
});

test('内存 Repository 只接受当前租约并保留作品/删除墓碑', async () => {
  const session = createMemorySession({ processSessionId: 'mem-repo' });
  const acquired = await session.acquire();
  const repository = new MemoryRepository({ leaseAuthority: () => session.currentLease() });
  const snapshot = { document, resumePrefs: prefs, prefsSeq: 0 };

  const receipt = await repository.commit(acquired.lease, snapshot, 'save-1');
  assert.equal(receipt.workId, 'w');
  assert.equal(receipt.processSessionId, 'mem-repo');
  assert.equal(receipt.authorityEpoch, 1);
  assert.equal((await repository.load('w')).status, 'ok');
  assert.equal((await repository.list())[0].workId, 'w');

  await assert.rejects(
    repository.commit({ processSessionId: 'mem-repo', authorityEpoch: 0 }, snapshot, 'save-2'),
    /StaleSession/
  );

  await repository.delete(acquired.lease, 'w', 'delete-1');
  assert.equal((await repository.load('w')).status, 'deleted');
  assert.deepEqual(await repository.list(), []);
});
