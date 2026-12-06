import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  asNativeStorageModule,
  createNativeRepository,
  createStorageBackend,
  selectStorageBackend,
} from '../../.test-build/src/adapters/uni/native-storage.js';
import { createHashPort, jsSha256Hex } from '../../.test-build/src/adapters/storage/sha256.js';
import { storageKindLabel } from '../../.test-build/src/features/runtime.js';
import { makeFakeNativeStorage, makeSaveSnapshot } from '../helpers/fakes.mjs';

const REQUIRED_STORAGE_FUNCTIONS = [
  'storageExists',
  'storageReadUtf8',
  'storageList',
  'storageRemove',
  'storageCommitGeneration',
  'storageCommitDeleteMarker',
];

function sha256Text(text) {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

test('原生存储选择：android+完整插件→native，H5/无插件/缺函数→memory', () => {
  const module = makeFakeNativeStorage();
  assert.equal(asNativeStorageModule(module), module);

  const native = selectStorageBackend({ platform: 'android', nativeStorage: true });
  assert.equal(native.kind, 'native');
  assert.equal(native.degraded, false);
  assert.equal(native.reason, 'native-storage-available');
  assert.equal(native.factory, 'native-dual-generation');
  assert.equal(native.label, '原生双代文件');

  const h5 = selectStorageBackend({ platform: 'web', nativeStorage: true });
  assert.equal(h5.kind, 'memory');
  assert.equal(h5.degraded, true);
  assert.equal(h5.reason, 'platform-not-android');
  assert.equal(h5.factory, 'memory');
  assert.equal(h5.label, '内存（降级，非原生 G0）');

  const androidWithoutPlugin = selectStorageBackend({ platform: 'android', nativeStorage: false });
  assert.equal(androidWithoutPlugin.kind, 'memory');
  assert.equal(androidWithoutPlugin.degraded, true);
  assert.equal(androidWithoutPlugin.reason, 'native-storage-unavailable');

  // 非 Android 即便误报能力也不能冒充原生双代文件。
  const ios = selectStorageBackend({ platform: 'ios', nativeStorage: true });
  assert.equal(ios.kind, 'memory');
  assert.equal(ios.degraded, true);
});

test('缺任一必需存储原语即按不可用降级，非对象/null 同样不可用', () => {
  assert.equal(asNativeStorageModule(null), null);
  assert.equal(asNativeStorageModule('block-runtime'), null);
  for (const name of REQUIRED_STORAGE_FUNCTIONS) {
    const broken = { ...makeFakeNativeStorage() };
    delete broken[name];
    assert.equal(asNativeStorageModule(broken), null, `missing ${name} must be unavailable`);
  }
  // storageQueueDepth 仅诊断，缺失不影响可用性。
  const withoutDepth = { ...makeFakeNativeStorage() };
  delete withoutDepth.storageQueueDepth;
  assert.notEqual(asNativeStorageModule(withoutDepth), null);
});

test('原生适配在 fake UTS 上完成 commit→load 闭环并复用双代协议', async () => {
  const module = makeFakeNativeStorage();
  const lease = module.lease;
  const repository = createNativeRepository({ module, leaseAuthority: () => lease });

  const receipt = await repository.commit(lease, makeSaveSnapshot('w', 1, 0), 'save-1');
  assert.equal(receipt.workId, 'w');
  assert.equal(receipt.storageSeq, 1);
  assert.equal(receipt.processSessionId, 'native-1');
  assert.equal(receipt.authorityEpoch, 1);
  assert.equal(module.calls.length, 1);
  assert.equal(module.calls[0][0], 'commitGeneration');

  const request = module.calls[0][1];
  assert.equal(module.files.has(request.targetPath), true);
  assert.equal(module.files.has(request.tempPath), false);
  assert.equal(sha256Text(request.payload), request.expectedSha256);
  const stored = JSON.parse(module.files.get(request.targetPath));
  assert.equal(stored.workRev, 1);
  assert.equal(stored.storageSeq, 1);
  assert.match(stored.checksum, /^[0-9a-f]{64}$/);

  // 新 Repository 实例（模拟重启）从同一 fake 存储恢复。
  const reloaded = createNativeRepository({ module, leaseAuthority: () => lease });
  const loaded = await reloaded.load('w');
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.generation.workRev, 1);
  assert.equal(loaded.generation.payload.document.workId, 'w');
  const listed = await reloaded.list();
  assert.deepEqual(listed.map((entry) => entry.workId), ['w']);

  // 第二次提交替换较旧/空槽，最新好代可读。
  const receipt2 = await repository.commit(lease, makeSaveSnapshot('w', 2, 0), 'save-2');
  assert.equal(receipt2.storageSeq, 2);
  const loaded2 = await reloaded.load('w');
  assert.equal(loaded2.status, 'ok');
  assert.equal(loaded2.generation.storageSeq, 2);
  assert.equal(loaded2.generation.workRev, 2);
  const generationFiles = [...module.files.keys()].filter((path) => /generation-[ab]\.json$/.test(path));
  assert.equal(generationFiles.length, 2);
});

test('原生提交在 fake UTS 上按 payload 复算 expectedSha256，摘要不一致即拒绝', async () => {
  const module = makeFakeNativeStorage();
  const lease = module.lease;
  const original = module.storageCommitGeneration;
  module.storageCommitGeneration = (candidateLease, request) =>
    original(candidateLease, { ...request, expectedSha256: '0'.repeat(64) });
  const repository = createNativeRepository({ module, leaseAuthority: () => lease });

  await assert.rejects(
    repository.commit(lease, makeSaveSnapshot('w', 1, 0), 'save-tampered'),
    /verifyFailed: checksum/
  );
  assert.equal((await repository.load('w')).status, 'missing');
  assert.equal([...module.files.keys()].some((path) => /generation-[ab]\.json$/.test(path)), false);
});

test('原生写失败返回明确错误、保留旧好代且不产生保存凭据', async () => {
  const module = makeFakeNativeStorage();
  const lease = module.lease;
  const repository = createNativeRepository({ module, leaseAuthority: () => lease });
  await repository.commit(lease, makeSaveSnapshot('w', 1, 0), 'save-1');

  module.failNextCommit('ENOSPC: no space left on device');
  await assert.rejects(
    repository.commit(lease, makeSaveSnapshot('w', 2, 0), 'save-2'),
    /ENOSPC/
  );

  const loaded = await repository.load('w');
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.generation.workRev, 1);
  assert.equal(loaded.generation.storageSeq, 1);
  // 第二次提交没有留下正式代文件（失败不得被当成已保存）。
  const sealed = [...module.files.entries()]
    .filter(([path]) => /generation-[ab]\.json$/.test(path))
    .map(([, text]) => JSON.parse(text));
  assert.deepEqual(sealed.map((generation) => generation.workRev), [1]);
});

test('原生谎报成功但未写文件/未同步时读回确认失败，不误标已保存', async () => {
  const module = makeFakeNativeStorage();
  const lease = module.lease;
  const repository = createNativeRepository({ module, leaseAuthority: () => lease });

  module.skipNextWrite();
  await assert.rejects(
    repository.commit(lease, makeSaveSnapshot('w', 1, 0), 'save-lying'),
    /ConfirmFailed/
  );
  assert.equal((await repository.load('w')).status, 'missing');

  module.storageCommitGeneration = () => ({ sha256: '0'.repeat(64), synced: false, replaced: false });
  const unverified = createNativeRepository({ module, leaseAuthority: () => lease });
  await assert.rejects(
    unverified.commit(lease, makeSaveSnapshot('w', 1, 0), 'save-unverified'),
    /UnverifiedNativeCommit/
  );
});

test('原生删除经 storageCommitDeleteMarker 提交，删除后不复活并回收两代', async () => {
  const module = makeFakeNativeStorage();
  const lease = module.lease;
  const repository = createNativeRepository({ module, leaseAuthority: () => lease });
  await repository.commit(lease, makeSaveSnapshot('w', 1, 0), 'save-1');
  assert.equal(module.files.size > 0, true);

  await repository.delete(lease, 'w', 'delete-1');
  assert.equal(module.calls.at(-1)[0], 'commitDeleteMarker');
  assert.equal((await repository.load('w')).status, 'deleted');
  const generationFiles = [...module.files.keys()].filter((path) => /generation-[ab]\.json$/.test(path));
  assert.deepEqual(generationFiles, []);

  // 新实例（模拟重启）不会把已删除作品恢复出来。
  const reloaded = createNativeRepository({ module, leaseAuthority: () => lease });
  assert.equal((await reloaded.load('w')).status, 'missing');
});

test('createStorageBackend 的描述与真实 Repository 一致，降级时用内存实现', () => {
  const module = makeFakeNativeStorage();
  const native = createStorageBackend({
    platform: 'android',
    module,
    leaseAuthority: () => module.lease,
  });
  assert.equal(native.descriptor.kind, 'native');
  assert.equal(native.repository.constructor.name, 'StorageRepository');

  const h5 = createStorageBackend({
    platform: 'web',
    module,
    leaseAuthority: () => null,
  });
  assert.equal(h5.descriptor.kind, 'memory');
  assert.equal(h5.descriptor.degraded, true);
  assert.equal(h5.repository.constructor.name, 'MemoryRepository');

  // 平台是 Android 但插件不可解析：即便调用方误传 null，也只能得到内存实现。
  const missing = createStorageBackend({
    platform: 'android',
    module: null,
    leaseAuthority: () => null,
  });
  assert.equal(missing.descriptor.kind, 'memory');
  assert.equal(missing.descriptor.reason, 'native-storage-unavailable');
  assert.equal(missing.repository.constructor.name, 'MemoryRepository');
});

test('存储状态文案与 storageKind 一致', () => {
  assert.equal(storageKindLabel('native'), '原生双代文件');
  assert.equal(storageKindLabel('memory'), '内存（降级，非原生 G0）');
  assert.equal(storageKindLabel('unavailable'), '存储不可用');
  assert.equal(
    selectStorageBackend({ platform: 'android', nativeStorage: true }).label,
    storageKindLabel('native')
  );
  assert.equal(
    selectStorageBackend({ platform: 'web', nativeStorage: false }).label,
    storageKindLabel('memory')
  );
});

test('纯 JS SHA-256 与 Node crypto 对拍（已知向量与边界长度）', async () => {
  const vectors = [
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ];
  for (const [input, expected] of vectors) {
    assert.equal(jsSha256Hex(Buffer.from(input, 'utf8')), expected, input);
  }
  for (const size of [0, 1, 55, 56, 63, 64, 65, 127, 128, 1000]) {
    const bytes = Buffer.alloc(size);
    for (let i = 0; i < size; i += 1) bytes[i] = i % 256;
    assert.equal(jsSha256Hex(bytes), createHash('sha256').update(bytes).digest('hex'), `size ${size}`);
  }
  const port = createHashPort();
  assert.equal(
    await port.sha256(Buffer.from('积木小岛', 'utf8')),
    sha256Text('积木小岛')
  );
});
