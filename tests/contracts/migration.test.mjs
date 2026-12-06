import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeFileHarness,
  makeSaveSnapshot,
} from '../helpers/fakes.mjs';

const encoder = new TextEncoder();

const v0 = (over = {}) => ({
  id: 'w',
  name: '旧作品',
  blocks: [
    { id: 'b1', shape: 'brick-1x1', color: 'cream', anchor: [2, 0, 3], quarter: 0 },
    { id: 'b2', shape: 'brick-1x2', color: 'coral', anchor: [2, 1, 3], quarter: 1 },
  ],
  ...over,
});

const v0Bytes = (over = {}) => encoder.encode(JSON.stringify(v0(over)));

const migrate = async (bytes, fromVersion = 0) => {
  const { migrateGeneration } = await import('../../.test-build/src/adapters/storage/migration.js');
  return migrateGeneration(bytes, fromVersion);
};

test('v0 迁移到 v1 稳定字段并精确保留锚点，不按包围盒重算', async () => {
  const outcome = await migrate(v0Bytes());
  assert.equal(outcome.status, 'migrated');
  assert.equal(outcome.workId, 'w');
  const { document, resumePrefs, prefsSeq } = outcome.snapshot;
  assert.equal(document.workId, 'w');
  assert.equal(document.name, '旧作品');
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.catalogVersion, 1);
  assert.equal(document.anchorConvention, 'first-cell-center-v1');
  assert.deepEqual(document.board, { width: 32, depth: 32, height: 16, capacity: 300 });
  assert.equal(document.workRev, 0);
  assert.equal(prefsSeq, 0);
  assert.equal(resumePrefs.mode, 'place');
  assert.deepEqual(document.blocks, [
    { blockId: 'b1', typeId: 'brick-1x1', colorId: 'cream', x: 2, y: 0, z: 3, rotationQuarterTurns: 0 },
    { blockId: 'b2', typeId: 'brick-1x2', colorId: 'coral', x: 2, y: 1, z: 3, rotationQuarterTurns: 1 },
  ]);
});

test('同一 v0 输入迁移结果确定且输入字节不被修改', async () => {
  const bytes = v0Bytes();
  const snapshot = Uint8Array.from(bytes);
  const first = await migrate(bytes);
  const second = await migrate(bytes);
  assert.deepEqual(first, second);
  assert.deepEqual(bytes, snapshot);
});

test('高于支持的 schema 返回 newer，不迁移', async () => {
  assert.equal((await migrate(v0Bytes(), 99)).status, 'newer');
  const newerBytes = encoder.encode(JSON.stringify({ ...v0(), schemaVersion: 2 }));
  assert.equal((await migrate(newerBytes, 0)).status, 'newer');
});

test('坏 JSON 返回 corrupt', async () => {
  assert.equal((await migrate(encoder.encode('{broken'))).status, 'corrupt');
});

test('迁移候选语义校验失败不落盘：重复 ID、非整数锚点、屋顶穿模', async () => {
  const duplicate = await migrate(v0Bytes({ blocks: [v0().blocks[0], { ...v0().blocks[0], id: 'b1' }] }));
  assert.equal(duplicate.status, 'corrupt');

  const badAnchor = await migrate(
    v0Bytes({ blocks: [{ id: 'b1', shape: 'brick-1x1', color: 'cream', anchor: [1.5, 0, 0], quarter: 0 }] })
  );
  assert.equal(badAnchor.status, 'corrupt');

  const badQuarter = await migrate(
    v0Bytes({ blocks: [{ id: 'b1', shape: 'brick-1x1', color: 'cream', anchor: [0, 0, 0], quarter: 4 }] })
  );
  assert.equal(badQuarter.status, 'corrupt');

  const roof = { id: 'r1', shape: 'roof-2x2', color: 'coral', anchor: [4, 1, 4], quarter: 0 };
  const roofClipped = await migrate(v0Bytes({ blocks: [roof, { ...roof, id: 'r2' }] }));
  assert.equal(roofClipped.status, 'corrupt');
});

test('迁移失败不触碰原文件；成功前原 bytes 保留，成功后按同一提交协议写新代', async () => {
  const oldBytes = v0Bytes();
  const disk = await makeFileHarness({ a: oldBytes, b: null });
  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'ok');
  assert.equal(loaded.generation.schemaVersion, 1);
  // 仅加载迁移不写盘：原 v0 字节必须原样保留。
  assert.deepEqual(disk.bytesAt(disk.paths.a), oldBytes);
  assert.equal(disk.has(disk.paths.b), false);

  const migratedSnapshot = loaded.generation.payload;
  const receipt = await disk.repo.commit(disk.lease, migratedSnapshot, 'save-migrated');
  assert.equal(receipt.workRev, 0);
  const reloaded = await disk.repo.load('w');
  assert.equal(reloaded.status, 'ok');
  assert.equal(reloaded.generation.schemaVersion, 1);
  assert.equal(reloaded.generation.payload.document.blocks.length, 2);
  // 迁移后新代写入另一个槽，原 v0 字节仍保留。
  assert.deepEqual(disk.bytesAt(disk.paths.a), oldBytes);
});

test('迁移函数与仓储解耦：迁移失败时仓储不写原槽', async () => {
  const bad = v0Bytes({ blocks: [v0().blocks[0], { ...v0().blocks[0] }] });
  const disk = await makeFileHarness({ a: bad, b: null });
  const loaded = await disk.repo.load('w');
  assert.equal(loaded.status, 'corrupt');
  assert.deepEqual(disk.bytesAt(disk.paths.a), bad);
  await assert.rejects(disk.repo.commit(disk.lease, makeSaveSnapshot('w', 0, 0), 'save-empty'));
  assert.deepEqual(disk.bytesAt(disk.paths.a), bad);
});
