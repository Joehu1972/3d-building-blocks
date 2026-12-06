import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATALOG,
  CATALOG_VERSION,
  COLORS,
  colorById,
  shapeById,
} from '../../.test-build/src/domain/catalog.js';

const EXPECTED_IDS = [
  'brick-1x1',
  'brick-1x2',
  'brick-1x3',
  'brick-1x4',
  'brick-2x2',
  'brick-2x3',
  'brick-2x4',
  'tall-1x1',
  'tall-1x2',
  'tall-2x2',
  'roof-1x2',
  'roof-2x2',
];

test('目录固定12形状并按批准顺序导出', () => {
  assert.equal(CATALOG.length, 12);
  assert.deepEqual(
    CATALOG.map((s) => s.typeId),
    EXPECTED_IDS
  );
  assert.equal(CATALOG_VERSION, 1);
});

test('形状ID唯一且可被shapeById精确查找', () => {
  assert.equal(new Set(CATALOG.map((s) => s.typeId)).size, 12);
  for (const shape of CATALOG) {
    assert.equal(shapeById(shape.typeId), shape);
  }
  assert.equal(shapeById('brick-9x9'), undefined);
});

test('尺寸顺序为 [宽,高,深]，普通砖高1高砖高2', () => {
  const byId = new Map(CATALOG.map((s) => [s.typeId, s]));
  assert.deepEqual(byId.get('brick-1x1').size, [1, 1, 1]);
  assert.deepEqual(byId.get('brick-1x2').size, [1, 1, 2]);
  assert.deepEqual(byId.get('brick-2x4').size, [2, 1, 4]);
  assert.deepEqual(byId.get('tall-1x1').size, [1, 2, 1]);
  assert.deepEqual(byId.get('tall-1x2').size, [1, 2, 2]);
  assert.deepEqual(byId.get('tall-2x2').size, [2, 2, 2]);
  assert.deepEqual(byId.get('roof-1x2').size, [1, 1, 2]);
  for (const id of EXPECTED_IDS.slice(0, 7)) assert.equal(byId.get(id).size[1], 1);
  for (const id of EXPECTED_IDS.slice(7, 10)) assert.equal(byId.get(id).size[1], 2);
});

test('盒体8顶点落在 [-.5,w-.5]×[0,h]×[-.5,d-.5] 且底/顶接点为整数格', () => {
  for (const shape of CATALOG) {
    const [w, h, d] = shape.size;
    if (!shape.typeId.startsWith('roof-')) {
      assert.equal(shape.vertices.length, 8);
      assert.equal(shape.faces.length, 6);
      for (const [x, y, z] of shape.vertices) {
        assert.ok(x >= -0.5 && x <= w - 0.5);
        assert.ok(y >= 0 && y <= h);
        assert.ok(z >= -0.5 && z <= d - 0.5);
      }
      assert.equal(shape.top.length, w * d);
    }
    assert.equal(shape.bottom.length, w * d);
    for (const [x, y, z] of shape.bottom) {
      assert.equal(Number.isInteger(x), true);
      assert.equal(Number.isInteger(y), true);
      assert.equal(Number.isInteger(z), true);
      assert.equal(y, 0);
    }
  }
});

test('屋顶6顶点5面且顶部接点为空', () => {
  for (const id of ['roof-1x2', 'roof-2x2']) {
    const shape = shapeById(id);
    assert.equal(shape.vertices.length, 6);
    assert.equal(shape.faces.length, 5);
    assert.deepEqual(shape.faces, [
      [0, 1, 3, 2],
      [2, 3, 5, 4],
      [0, 2, 4],
      [1, 5, 3],
      [0, 4, 5, 1],
    ]);
    assert.equal(shape.top.length, 0);
    const [w, h, d] = shape.size;
    assert.deepEqual(shape.vertices, [
      [-0.5, 0, -0.5],
      [w - 0.5, 0, -0.5],
      [-0.5, 0, d - 0.5],
      [w - 0.5, 0, d - 0.5],
      [-0.5, h, d - 0.5],
      [w - 0.5, h, d - 0.5],
    ]);
    // 斜面沿局部 +z 升高：后两个顶点位于 z 的高端
    assert.equal(shape.vertices[4][2], d - 0.5);
    assert.equal(shape.vertices[5][2], d - 0.5);
    assert.equal(shape.vertices[4][1], h);
  }
});

test('8色固定ID与sRGB，顺序稳定且唯一', () => {
  assert.equal(COLORS.length, 8);
  assert.deepEqual(
    COLORS.map((c) => c.colorId),
    ['cream', 'coral', 'sun', 'apricot', 'leaf', 'mint', 'sky', 'lilac']
  );
  assert.deepEqual(
    COLORS.map((c) => c.srgb),
    ['#FFF2D6', '#F47F77', '#F4CD58', '#EFA574', '#81AB70', '#9ACDB4', '#83BBDD', '#B4A0CE']
  );
  assert.equal(new Set(COLORS.map((c) => c.colorId)).size, 8);
  for (const color of COLORS) assert.match(color.srgb, /^#[0-9A-F]{6}$/i);
  for (const color of COLORS) assert.equal(colorById(color.colorId), color);
  assert.equal(colorById('nope'), undefined);
});
