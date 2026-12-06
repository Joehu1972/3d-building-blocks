import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EPS,
  aabbOf,
  aabbOverlap,
  faceNormals,
  intersects,
  makeBody,
} from '../../.test-build/src/domain/convex.js';
import { shapeById } from '../../.test-build/src/domain/catalog.js';

const t = (x, y, z, q = 0) => ({ x, y, z, rotationQuarterTurns: q });
const body = (typeId, transform) => makeBody(shapeById(typeId), transform);

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

test('贴面不算相交，内部重叠0.25算相交', () => {
  const a = body('brick-1x1', t(0, 0, 0));
  const touching = body('brick-1x1', t(1, 0, 0));
  const overlapping = body('brick-1x1', t(0.75, 0, 0));
  assert.equal(intersects(a, touching), false);
  assert.equal(intersects(a, overlapping), true);
});

test('重叠小于1e-6容差不算实体相交', () => {
  const a = body('brick-1x1', t(0, 0, 0));
  const tiny = body('brick-1x1', t(1 - 1e-7, 0, 0));
  assert.equal(intersects(a, tiny), false);
  assert.ok(EPS <= 1e-6);
});

test('AABB粗筛：分离的盒体直接不交，屋顶平移后AABB仍相交', () => {
  const a = body('brick-1x1', t(0, 0, 0));
  const far = body('brick-1x1', t(5, 0, 0));
  assert.equal(aabbOverlap(aabbOf(a), aabbOf(far)), false);
  assert.equal(intersects(a, far), false);

  const roof = body('roof-2x2', t(0, 0, 0));
  const shifted = body('roof-2x2', t(0, 0.6, -1.2));
  assert.equal(aabbOverlap(aabbOf(roof), aabbOf(shifted)), true);
  assert.equal(intersects(roof, shifted), false);

  const raised = body('roof-2x2', t(0, 0.2, 0));
  assert.equal(intersects(roof, raised), true);
});

test('面法线按凸体中心校正为外向', () => {
  for (const id of ['brick-1x2', 'tall-2x2', 'roof-2x2']) {
    const b = body(id, t(0, 0, 0));
    const normals = faceNormals(b);
    assert.equal(normals.length, b.faces.length);
    for (let i = 0; i < b.faces.length; i += 1) {
      const face = b.faces[i];
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const idx of face) {
        cx += b.vertices[idx][0];
        cy += b.vertices[idx][1];
        cz += b.vertices[idx][2];
      }
      const center = [cx / face.length, cy / face.length, cz / face.length];
      assert.ok(dot(normals[i], sub(center, b.centroid)) > 0, `${id} face ${i} should face outward`);
    }
  }
  // 屋顶斜面（第5个面 [0,4,5,1]）沿局部 +z 升高，外法线应指向上方且朝向 -z 一侧
  const roof = body('roof-2x2', t(0, 0, 0));
  const slope = faceNormals(roof)[4];
  assert.ok(slope[1] > 0);
  assert.ok(slope[2] < 0);
});
