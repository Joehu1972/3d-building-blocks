import test from 'node:test';
import assert from 'node:assert/strict';
import { Rules } from '../../.test-build/src/domain/rules.js';

const block = (over = {}) => ({
  blockId: 'a',
  typeId: 'brick-1x1',
  colorId: 'cream',
  x: 2,
  y: 4,
  z: 2,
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

function full300() {
  const blocks = [];
  for (let i = 0; i < 300; i += 1) {
    blocks.push(block({ blockId: `b${i}`, x: i % 32, y: 0, z: Math.floor(i / 32) }));
  }
  return doc(blocks);
}

// 计划给定的核心反例：悬空原位先识别 noop 而非新增连接否决
const floating = block();
const floatingDoc = doc([floating]);

test('悬空原位先识别noop而非新增连接否决', () => {
  assert.deepEqual(Rules.evaluate(floatingDoc, { kind: 'move', blockId: 'a', after: { ...floating } }), {
    status: 'noop',
  });
  assert.equal(
    Rules.evaluate(floatingDoc, { kind: 'move', blockId: 'a', after: { ...floating, x: 3 } }).reason,
    'NoConnection'
  );
  assert.equal(
    Rules.evaluate(floatingDoc, { kind: 'rotate', blockId: 'a', after: { ...floating, rotationQuarterTurns: 1 } })
      .status,
    'valid'
  );
});

test('旋转后完整体越出x<0判Bounds，不以锚点判', () => {
  const result = Rules.evaluate(doc([]), {
    kind: 'add',
    after: block({ blockId: 'r', typeId: 'brick-1x2', x: 0, y: 0, z: 0, rotationQuarterTurns: 1 }),
  });
  assert.deepEqual(result, { status: 'invalid', reason: 'Bounds' });
});

test('高砖锚y15判Height，不按锚点≤16通过', () => {
  const result = Rules.evaluate(doc([]), {
    kind: 'add',
    after: block({ blockId: 'tall', typeId: 'tall-1x1', x: 0, y: 15, z: 0 }),
  });
  assert.deepEqual(result, { status: 'invalid', reason: 'Height' });
});

test('地面两盒贴面不碰撞', () => {
  const a = block({ blockId: 'a', x: 0, y: 0, z: 0 });
  const result = Rules.evaluate(doc([a]), { kind: 'add', after: block({ blockId: 'b', x: 1, y: 0, z: 0 }) });
  assert.equal(result.status, 'valid');
});

test('屋顶凸体与砖块内部重叠判Collision', () => {
  const roof = block({ blockId: 'roof', typeId: 'roof-2x2', x: 0, y: 0, z: 0 });
  const result = Rules.evaluate(doc([roof]), { kind: 'add', after: block({ blockId: 'b', x: 0, y: 0, z: 0 }) });
  assert.deepEqual(result, { status: 'invalid', reason: 'Collision' });
});

test('普通砖只一个底接点对齐他块顶面即合法，允许悬挑', () => {
  const base = block({ blockId: 'base', typeId: 'brick-2x2', x: 0, y: 0, z: 0 });
  const overhang = block({ blockId: 'o', typeId: 'brick-1x2', x: 1, y: 1, z: 1 });
  const result = Rules.evaluate(doc([base]), { kind: 'add', after: overhang });
  assert.equal(result.status, 'valid');
  assert.equal(result.contacts.length, 1);
});

test('只碰到屋顶斜面而没有兼容top则不连接', () => {
  const roof = block({ blockId: 'roof', typeId: 'roof-2x2', x: 0, y: 0, z: 0 });
  const result = Rules.evaluate(doc([roof]), {
    kind: 'add',
    after: block({ blockId: 'b', x: 0, y: 1, z: 2 }),
  });
  assert.deepEqual(result, { status: 'invalid', reason: 'NoConnection' });
});

test('300块移动到合法空地仍valid，第301块新增判Capacity', () => {
  const base = full300();
  const moving = Rules.evaluate(base, {
    kind: 'move',
    blockId: 'b0',
    after: block({ blockId: 'b0', x: 20, y: 0, z: 20 }),
  });
  assert.equal(moving.status, 'valid');
  assert.equal(base.blocks.length, 300);

  const adding = Rules.evaluate(base, {
    kind: 'add',
    after: block({ blockId: 'extra', x: 31, y: 0, z: 31 }),
  });
  assert.deepEqual(adding, { status: 'invalid', reason: 'Capacity' });
});

test('悬空旧块移到无支撑位置判NoConnection，移走支撑块不要求全图通地面', () => {
  const support = block({ blockId: 's', x: 2, y: 3, z: 2 });
  const floatingA = block({ blockId: 'a', x: 2, y: 4, z: 2 });
  const two = doc([support, floatingA]);
  assert.equal(Rules.evaluate(two, { kind: 'move', blockId: 'a', after: { ...floatingA, z: 4 } }).reason, 'NoConnection');
  assert.equal(
    Rules.evaluate(two, { kind: 'move', blockId: 's', after: { ...support, x: 10, y: 0, z: 10 } }).status,
    'valid'
  );
  assert.equal(
    Rules.evaluate(two, { kind: 'rotate', blockId: 'a', after: { ...floatingA, rotationQuarterTurns: 2 } }).status,
    'valid'
  );
});

test('移动/旋转/改色/拆除保持各自允许变化的字段', () => {
  const base = block({ blockId: 'a', x: 2, y: 0, z: 2 });
  const d = doc([base]);
  const moved = Rules.evaluate(d, { kind: 'move', blockId: 'a', after: { ...base, x: 3 } });
  assert.equal(moved.status, 'valid');
  assert.equal(
    Rules.evaluate(d, { kind: 'move', blockId: 'a', after: { ...base, rotationQuarterTurns: 1 } }).reason,
    'InvalidRecord'
  );
  assert.equal(
    Rules.evaluate(d, { kind: 'rotate', blockId: 'a', after: { ...base, rotationQuarterTurns: 1 } }).status,
    'valid'
  );
  assert.equal(
    Rules.evaluate(d, { kind: 'rotate', blockId: 'a', after: { ...base, x: 3, rotationQuarterTurns: 1 } }).reason,
    'InvalidRecord'
  );
  assert.equal(
    Rules.evaluate(d, { kind: 'recolor', blockId: 'a', after: { ...base, colorId: 'coral' } }).status,
    'valid'
  );
  assert.equal(
    Rules.evaluate(d, { kind: 'recolor', blockId: 'a', after: { ...base, x: 3, colorId: 'coral' } }).reason,
    'InvalidRecord'
  );
  assert.equal(Rules.evaluate(d, { kind: 'remove', blockId: 'a' }).status, 'valid');
  assert.equal(Rules.evaluate(d, { kind: 'remove', blockId: 'missing' }).reason, 'MissingTarget');
});

test('非法目标块判InvalidRecord', () => {
  const d = doc([floating]);
  assert.equal(
    Rules.evaluate(d, { kind: 'add', after: block({ blockId: 'x', typeId: 'nope' }) }).reason,
    'InvalidRecord'
  );
  assert.equal(
    Rules.evaluate(d, { kind: 'add', after: block({ blockId: 'x', colorId: 'nope' }) }).reason,
    'InvalidRecord'
  );
  assert.equal(
    Rules.evaluate(d, { kind: 'add', after: block({ blockId: 'x', x: 1.5 }) }).reason,
    'InvalidRecord'
  );
  assert.equal(
    Rules.evaluate(d, { kind: 'add', after: block({ blockId: 'x', rotationQuarterTurns: 4 }) }).reason,
    'InvalidRecord'
  );
  assert.equal(Rules.evaluate(d, { kind: 'move', blockId: 'zz', after: { ...floating } }).reason, 'MissingTarget');
});

test('冻结输入重复评估结果确定且无副作用', () => {
  const base = full300();
  const snapshot = JSON.stringify(base);
  const req = { kind: 'move', blockId: 'b5', after: block({ blockId: 'b5', x: 21, y: 0, z: 20 }) };
  const first = Rules.evaluate(base, req);
  const second = Rules.evaluate(base, req);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(base), snapshot);
});
