import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeFileHarness,
  makeGeneration,
  makeSaveSnapshot,
} from '../helpers/fakes.mjs';

const block = (over = {}) => ({
  blockId: 'a',
  typeId: 'brick-1x1',
  colorId: 'cream',
  x: 0,
  y: 0,
  z: 0,
  rotationQuarterTurns: 0,
  ...over,
});

const PHASES = ['create', 'write', 'close', 'fsync', 'readback', 'replace', 'dirsync', 'receipt'];

test('替换失败保留唯一好代且无保存成功凭据', async () => {
  const validGen7 = await makeGeneration('w', 7, 2);
  const disk = await makeFileHarness({ a: validGen7, b: null });
  disk.failAt('replace');
  await assert.rejects(disk.repo.commit(disk.lease, makeSaveSnapshot('w', 8, 2), 'save-8'));
  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.generation.workRev, 7);
  assert.equal(disk.receipts.length, 0);
  assert.equal(disk.has(disk.paths.b), false);
});

test('首次创建两槽皆不存在也走完整提交协议', async () => {
  const disk = await makeFileHarness({ a: null, b: null });
  const receipt = await disk.repo.commit(disk.lease, makeSaveSnapshot('w', 1, 0), 'save-1');
  assert.equal(receipt.storageSeq, 1);
  assert.equal(receipt.workId, 'w');
  assert.equal(receipt.saveId, 'save-1');
  assert.equal(receipt.processSessionId, disk.lease.processSessionId);
  assert.equal(receipt.authorityEpoch, disk.lease.authorityEpoch);
  assert.equal(disk.receipts.length, 1);

  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.generation.storageSeq, 1);
  assert.equal(loaded.generation.payload.document.workRev, 1);
  // 只占用一个槽，另一个槽留给下一次提交。
  const present = [disk.has(disk.paths.a), disk.has(disk.paths.b)].filter(Boolean);
  assert.equal(present.length, 1);
});

test('第二次提交替换较旧/空槽并保留最新好代', async () => {
  const validGen7 = await makeGeneration('w', 7, 2);
  const disk = await makeFileHarness({ a: validGen7, b: null });
  const receipt = await disk.repo.commit(disk.lease, makeSaveSnapshot('w', 8, 2), 'save-8');
  assert.equal(receipt.storageSeq, 8);

  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.generation.workRev, 8);
  assert.equal(loaded.generation.storageSeq, 8);
  // 旧好代仍留在另一槽，未被覆盖成空/坏。
  const oldBytes = disk.bytesAt(disk.paths.a);
  assert.deepEqual(oldBytes, validGen7);
});

test('最新代损坏而旧代有效回退并标记 fallback', async () => {
  const gen6 = await makeGeneration('w', 6, 1, { storageSeq: 6 });
  const disk = await makeFileHarness({ a: gen6, b: '{not-json' });
  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'fallback');
  assert.equal(loaded.generation.workRev, 6);
  assert.equal(loaded.generation.storageSeq, 6);
});

test('两代都坏保留原始字节与 corrupt 占位', async () => {
  const disk = await makeFileHarness({ a: 'garbage-a', b: 'garbage-b' });
  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'corrupt');
  assert.equal(loaded.workId, 'w');
  assert.equal(disk.textAt(disk.paths.a), 'garbage-a');
  assert.equal(disk.textAt(disk.paths.b), 'garbage-b');
});

test('schema99 保护即使旧代有效，且拒绝覆盖较新格式', async () => {
  const gen6 = await makeGeneration('w', 6, 1, { storageSeq: 6 });
  const schema99 = JSON.stringify({
    schemaVersion: 99,
    catalogVersion: 1,
    workId: 'w',
    storageSeq: 99,
    workRev: 99,
    prefsSeq: 99,
    payload: {},
    checksum: 'unknown-newer-format',
  });
  const disk = await makeFileHarness({ a: gen6, b: schema99 });
  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'newer');

  await assert.rejects(disk.repo.commit(disk.lease, makeSaveSnapshot('w', 7, 2), 'save-7'));
  const newerBytes = disk.textAt(disk.paths.b);
  assert.equal(JSON.parse(newerBytes).schemaVersion, 99);
  // 旧代仍原样保留，不被空场景/旧修订覆盖。
  assert.equal(JSON.parse(disk.textAt(disk.paths.a)).workRev, 6);
});

test('目录版本较新同样保护', async () => {
  const newerCatalog = JSON.stringify({
    schemaVersion: 1,
    catalogVersion: 2,
    workId: 'w',
    storageSeq: 3,
    workRev: 3,
    prefsSeq: 0,
    payload: {},
    checksum: 'unknown',
  });
  const disk = await makeFileHarness({ a: null, b: newerCatalog });
  assert.equal((await disk.repo.load('w')).status, 'newer');
});

test('重复 ID 的存档被拒且不产生保存凭据', async () => {
  const gen6 = await makeGeneration('w', 6, 1, { storageSeq: 6 });
  const disk = await makeFileHarness({ a: gen6, b: null });
  const duplicate = makeSaveSnapshot('w', 7, 1, { blocks: [block(), block()] });
  await assert.rejects(disk.repo.commit(disk.lease, duplicate, 'save-dup'));
  assert.equal(disk.receipts.length, 0);
  assert.equal((await disk.repo.load('w')).generation.workRev, 6);
});

test('合法悬空块可保存：存档校验不检查连接图', async () => {
  const disk = await makeFileHarness({ a: null, b: null });
  const floating = block({ x: 2, y: 4, z: 2 });
  await disk.repo.commit(disk.lease, makeSaveSnapshot('w', 1, 0, { blocks: [floating] }), 'save-float');
  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'ok');
  assert.deepEqual(loaded.generation.payload.document.blocks, [floating]);
});

test('屋顶穿模被判 Collision 拒绝', async () => {
  const disk = await makeFileHarness({ a: null, b: null });
  const roof = { blockId: 'r1', typeId: 'roof-2x2', colorId: 'coral', x: 4, y: 1, z: 4, rotationQuarterTurns: 0 };
  const overlap = { ...roof, blockId: 'r2' };
  await assert.rejects(
    disk.repo.commit(disk.lease, makeSaveSnapshot('w', 1, 0, { blocks: [roof, overlap] }), 'save-roof')
  );
  assert.equal(disk.receipts.length, 0);
  assert.equal((await disk.repo.load('w')).status, 'missing');
});

test('prefs 递增而 rev 不变可写，回执带最新偏好水位', async () => {
  const gen7 = await makeGeneration('w', 7, 2);
  const disk = await makeFileHarness({ a: gen7, b: null });
  const receipt = await disk.repo.commit(disk.lease, makeSaveSnapshot('w', 7, 3), 'save-prefs');
  assert.equal(receipt.workRev, 7);
  assert.equal(receipt.prefsSeq, 3);
  const loaded = await disk.repo.load('w');
  assert.equal(loaded.generation.workRev, 7);
  assert.equal(loaded.generation.prefsSeq, 3);
});

test('workRev 或 prefsSeq 任一回退都拒绝', async () => {
  const gen7 = await makeGeneration('w', 7, 2);
  const disk = await makeFileHarness({ a: gen7, b: null });
  await assert.rejects(disk.repo.commit(disk.lease, makeSaveSnapshot('w', 6, 2), 'save-old-rev'));
  await assert.rejects(disk.repo.commit(disk.lease, makeSaveSnapshot('w', 7, 1), 'save-old-prefs'));
  assert.equal(disk.receipts.length, 0);
  assert.equal((await disk.repo.load('w')).generation.workRev, 7);
});

test('cache 失败不影响可靠提交 receipt 与可读性', async () => {
  const disk = await makeFileHarness({ a: null, b: null });
  disk.failAt('cache');
  const receipt = await disk.repo.commit(disk.lease, makeSaveSnapshot('w', 1, 0), 'save-cache');
  assert.equal(receipt.storageSeq, 1);
  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.generation.workRev, 1);
});

test('空间不足保留好代，恢复空间后重试成功', async () => {
  const gen6 = await makeGeneration('w', 6, 1, { storageSeq: 6 });
  const disk = await makeFileHarness({ a: gen6, b: null });
  disk.setDiskFull(true);
  await assert.rejects(disk.repo.commit(disk.lease, makeSaveSnapshot('w', 7, 1), 'save-full'));
  assert.equal(disk.receipts.length, 0);
  assert.equal((await disk.repo.load('w')).generation.workRev, 6);

  disk.setDiskFull(false);
  const receipt = await disk.repo.commit(disk.lease, makeSaveSnapshot('w', 7, 1), 'save-retry');
  assert.equal(receipt.workRev, 7);
  assert.equal((await disk.repo.load('w')).generation.workRev, 7);
});

test('每个提交阶段失败都不产生成功凭据且不丢最新好代', async () => {
  for (const phaseName of PHASES) {
    const gen7 = await makeGeneration('w', 7, 2);
    const disk = await makeFileHarness({ a: gen7, b: null });
    disk.failAt(phaseName);
    await assert.rejects(
      disk.repo.commit(disk.lease, makeSaveSnapshot('w', 8, 2), `save-${phaseName}`),
      undefined,
      `phase ${phaseName} should fail the commit`
    );
    assert.equal(disk.receipts.length, 0, `phase ${phaseName} must not emit receipt`);
    disk.clearFaults();
    const loaded = await disk.repo.load('w');
    assert.equal(loaded.status, 'ok', `phase ${phaseName} must keep a valid generation`);
    // replace 之后 receipt 失败时磁盘可能已有新代，但仍必须至少保留 gen7 这一好代。
    assert.ok(loaded.generation.workRev >= 7, `phase ${phaseName} lost the good generation`);
  }
});

for (const phaseName of ['create', 'write', 'close', 'fsync', 'readback', 'replace', 'dirsync', 'receipt']) {
  test(`首写阶段 ${phaseName} 失败不返回已保存`, async () => {
    const disk = await makeFileHarness({ a: null, b: null });
    disk.failAt(phaseName);
    await assert.rejects(disk.repo.commit(disk.lease, makeSaveSnapshot('w', 1, 0), `first-${phaseName}`));
    assert.equal(disk.receipts.length, 0);
    disk.clearFaults();
    if (phaseName === 'receipt' || phaseName === 'dirsync') {
      // replace 已发生但目录同步/凭据未确认：允许一份有效新代留在磁盘上，但不得标记已保存。
      assert.notEqual((await disk.repo.load('w')).status, 'corrupt');
    } else {
      assert.equal((await disk.repo.load('w')).status, 'missing');
    }
  });
}

test('checksum 篡改被识别为损坏', async () => {
  const gen7 = await makeGeneration('w', 7, 2);
  const text = new TextDecoder().decode(gen7);
  const tampered = new TextEncoder().encode(text.replace('"workRev":7', '"workRev":8'));
  const disk = await makeFileHarness({ a: tampered, b: null });
  assert.equal((await disk.repo.load('w')).status, 'corrupt');
});

test('旧租约与删除后的提交被拒绝', async () => {
  const disk = await makeFileHarness({ a: null, b: null });
  await assert.rejects(
    disk.repo.commit(
      { processSessionId: 'p9', authorityEpoch: 1 },
      makeSaveSnapshot('w', 1, 0),
      'stale-session'
    )
  );
  await assert.rejects(
    disk.repo.commit({ ...disk.lease, authorityEpoch: 99 }, makeSaveSnapshot('w', 1, 0), 'stale-epoch')
  );

  await disk.repo.commit(disk.lease, makeSaveSnapshot('w', 1, 0), 'save-1');
  await disk.repo.delete(disk.lease, 'w', 'del-1');
  assert.equal((await disk.repo.load('w')).status, 'deleted');
  await assert.rejects(disk.repo.commit(disk.lease, makeSaveSnapshot('w', 2, 0), 'save-after-delete'));
});

test('坏删除标记禁止自动恢复旧代', async () => {
  const gen7 = await makeGeneration('w', 7, 2);
  const disk = await makeFileHarness({ a: gen7, b: null, marker: '{broken-marker' });
  assert.equal((await disk.repo.load('w')).status, 'delete-marker-error');
  await assert.rejects(disk.repo.commit(disk.lease, makeSaveSnapshot('w', 8, 2), 'save-marker'));
});

test('删除后两代、临时文件与缓存被回收，标记最后清除且不再复活', async () => {
  const disk = await makeFileHarness({ a: null, b: null });
  await disk.repo.commit(disk.lease, makeSaveSnapshot('w', 1, 0), 'save-1');
  await disk.repo.commit(disk.lease, makeSaveSnapshot('w', 2, 0), 'save-2');
  disk.writeRaw(`${disk.paths.work}/pending-save-x.tmp`, 'temp');
  await disk.repo.delete(disk.lease, 'w', 'del-1');
  assert.equal((await disk.repo.load('w')).status, 'deleted');
  assert.equal(disk.has(disk.paths.a), false);
  assert.equal(disk.has(disk.paths.b), false);
  assert.equal(disk.has(`${disk.paths.work}/pending-save-x.tmp`), false);
  assert.equal(disk.has(disk.paths.marker), false);
});

test('list 从正式目录扫描，排除已删除作品并重建索引缓存', async () => {
  const docA = await makeGeneration('a', 1, 0, { name: '作品 A' });
  const docB = await makeGeneration('b', 2, 0, { name: '作品 B' });
  const disk = await makeFileHarness({ a: null, b: null }, { workId: 'a' });
  disk.writeRaw(disk.paths.a, docA);
  disk.writeRaw(disk.paths.work.replace(/\/a$/, '/b') + '/generation-a.json', docB);
  disk.writeRaw('block-island/catalog-index.json', '{broken-index');
  const listed = await disk.repo.list();
  assert.deepEqual(
    listed.map((entry) => entry.workId).sort(),
    ['a', 'b']
  );
  assert.deepEqual(
    listed.map((entry) => entry.name).sort(),
    ['作品 A', '作品 B']
  );
  const rebuilt = disk.textAt('block-island/catalog-index.json');
  assert.deepEqual(JSON.parse(rebuilt).map((entry) => entry.workId).sort(), ['a', 'b']);
});

test('canonical JSON 确定性排序并拒绝非有限数', async () => {
  const { canonicalJson } = await import('../../.test-build/src/adapters/storage/codec.js');
  assert.equal(
    canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } }),
    '{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}'
  );
  assert.equal(canonicalJson({ '-0': 0, 0: 1 }), '{"-0":0,"0":1}');
  assert.throws(() => canonicalJson({ bad: Number.NaN }));
  assert.throws(() => canonicalJson({ bad: Number.POSITIVE_INFINITY }));
  assert.throws(() => canonicalJson({ bad: undefined }));
});
