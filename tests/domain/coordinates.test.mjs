import test from 'node:test';
import assert from 'node:assert/strict';
import { rotateXZ, worldPoint, worldPoints } from '../../.test-build/src/domain/coordinates.js';

test('1x2第二格四向围绕固定第一格中心旋转', () => {
  assert.deepEqual(
    [0, 1, 2, 3].map((q) => rotateXZ(0, 1, q)),
    [
      [0, 1],
      [-1, 0],
      [0, -1],
      [1, 0],
    ]
  );
  assert.deepEqual(worldPoint([0, 0, 1], { x: 4, y: 2, z: 5, rotationQuarterTurns: 1 }), [3.5, 2, 5.5]);
});

test('锚点自身在所有四个朝向下固定不变', () => {
  const transform = (q) => ({ x: 7, y: 3, z: 11, rotationQuarterTurns: q });
  for (const q of [0, 1, 2, 3]) {
    assert.deepEqual(worldPoint([0, 0, 0], transform(q)), [7.5, 3, 11.5]);
  }
});

test('负坐标四向旋转保持原支点且不折叠尺寸', () => {
  assert.deepEqual(rotateXZ(-1, 2, 0), [-1, 2]);
  assert.deepEqual(rotateXZ(-1, 2, 1), [-2, -1]);
  assert.deepEqual(rotateXZ(-1, 2, 2), [1, -2]);
  assert.deepEqual(rotateXZ(-1, 2, 3), [2, 1]);
  // 1x2 的第二格旋转 180° 后落在锚点格的 -z 方向，锚点(第一格中心)没有移动
  assert.deepEqual(worldPoint([0, 0, 1], { x: -3, y: 0, z: -4, rotationQuarterTurns: 2 }), [-2.5, 0, -4.5]);
});

test('worldPoints 与逐点 worldPoint 一致', () => {
  const t = { x: 1, y: 2, z: 3, rotationQuarterTurns: 3 };
  const local = [
    [0, 0, 0],
    [0, 0, 1],
    [0, 1, 1],
  ];
  assert.deepEqual(worldPoints(local, t), local.map((p) => worldPoint(p, t)));
});
