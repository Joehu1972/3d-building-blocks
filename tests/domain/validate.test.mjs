import test from 'node:test';
import assert from 'node:assert/strict';
import { validateDocument } from '../../.test-build/src/domain/validate.js';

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

const doc = (blocks, over = {}) => ({
  workId: 'w',
  name: '作品 1',
  createdAt: '2026-12-07',
  updatedAt: '2026-12-07',
  schemaVersion: 1,
  catalogVersion: 1,
  anchorConvention: 'first-cell-center-v1',
  board: { width: 32, depth: 32, height: 16, capacity: 300 },
  workRev: 1,
  blocks,
  ...over,
});

test('含合法悬空块的存档加载有效', () => {
  const result = validateDocument(doc([block({ blockId: 'a', x: 2, y: 4, z: 2 })]), 300);
  assert.deepEqual(result, { status: 'valid', contacts: [] });
});

test('空作品有效', () => {
  assert.equal(validateDocument(doc([]), 300).status, 'valid');
});

test('重复ID判InvalidRecord', () => {
  const result = validateDocument(doc([block(), block()]), 300);
  assert.deepEqual(result, { status: 'invalid', reason: 'InvalidRecord' });
});

test('屋顶穿模判Collision', () => {
  const roof = block({ blockId: 'r1', typeId: 'roof-2x2', x: 0, y: 0, z: 0 });
  const brick = block({ blockId: 'b1', x: 0, y: 0, z: 0 });
  assert.deepEqual(validateDocument(doc([roof, brick]), 300), { status: 'invalid', reason: 'Collision' });
});

test('字段/版本/锚点约定非法判InvalidRecord', () => {
  assert.equal(validateDocument(null, 300).reason, 'InvalidRecord');
  assert.equal(validateDocument({}, 300).reason, 'InvalidRecord');
  assert.equal(validateDocument(doc([], { schemaVersion: 2 }), 300).reason, 'InvalidRecord');
  assert.equal(validateDocument(doc([], { catalogVersion: 99 }), 300).reason, 'InvalidRecord');
  assert.equal(validateDocument(doc([], { anchorConvention: 'other' }), 300).reason, 'InvalidRecord');
  assert.equal(validateDocument(doc([], { workId: '' }), 300).reason, 'InvalidRecord');
  assert.equal(validateDocument(doc([], { workRev: -1 }), 300).reason, 'InvalidRecord');
  assert.equal(validateDocument(doc([block({ typeId: 'nope' })]), 300).reason, 'InvalidRecord');
  assert.equal(validateDocument(doc([block({ colorId: 'nope' })]), 300).reason, 'InvalidRecord');
  assert.equal(validateDocument(doc([block({ x: 0.5 })]), 300).reason, 'InvalidRecord');
  assert.equal(validateDocument(doc([block({ rotationQuarterTurns: 4 })]), 300).reason, 'InvalidRecord');
});

test('非法板面规格与超容量判InvalidRecord/Capacity', () => {
  assert.equal(
    validateDocument(doc([], { board: { width: 32, depth: 32, height: 16, capacity: 500 } }), 300).reason,
    'InvalidRecord'
  );
  assert.equal(
    validateDocument(doc([], { board: { width: 0, depth: 32, height: 16, capacity: 300 } }), 300).reason,
    'InvalidRecord'
  );
  const many = Array.from({ length: 4 }, (_, i) => block({ blockId: `b${i}`, x: i }));
  assert.equal(
    validateDocument(doc(many, { board: { width: 32, depth: 32, height: 16, capacity: 3 } }), 300).reason,
    'Capacity'
  );
});

test('越界存档判Bounds/Height', () => {
  assert.equal(validateDocument(doc([block({ x: 31, typeId: 'brick-2x2' })]), 300).reason, 'Bounds');
  assert.equal(validateDocument(doc([block({ x: 32 })]), 300).reason, 'Bounds');
  assert.equal(validateDocument(doc([block({ typeId: 'tall-1x1', y: 15 })]), 300).reason, 'Height');
});

test('校验不检查连接图：合法悬空块与单接点悬挑都有效', () => {
  const floating = block({ blockId: 'a', x: 5, y: 6, z: 5 });
  const base = block({ blockId: 'base', typeId: 'brick-2x2', x: 0, y: 0, z: 0 });
  const overhang = block({ blockId: 'o', typeId: 'brick-1x2', x: 1, y: 1, z: 1 });
  assert.equal(validateDocument(doc([floating, base, overhang]), 300).status, 'valid');
});
