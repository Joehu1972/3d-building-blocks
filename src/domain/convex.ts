import type { ShapeDefinition, Transform, Vec3 } from './types.js';
import { worldPoints } from './coordinates.js';

/** 共享工程容差：逻辑单位，不随屏幕像素变化。 */
export const EPS = 1e-6;

export type ConvexBody = Readonly<{
  vertices: readonly Vec3[];
  faces: readonly (readonly number[])[];
  centroid: Vec3;
}>;

export type Aabb = Readonly<{ min: Vec3; max: Vec3 }>;

const normalCache = new WeakMap<ConvexBody, readonly Vec3[]>();
const edgeCache = new WeakMap<ConvexBody, readonly (readonly [number, number])[]>();

function posZero(value: number): number {
  return value === 0 ? 0 : value;
}

function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  if (length <= EPS) return [0, 0, 0];
  return [posZero(v[0] / length), posZero(v[1] / length), posZero(v[2] / length)];
}

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function centroidOf(vertices: readonly Vec3[]): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const v of vertices) {
    x += v[0];
    y += v[1];
    z += v[2];
  }
  const n = vertices.length;
  return [x / n, y / n, z / n];
}

function faceCenter(body: ConvexBody, face: readonly number[]): Vec3 {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const index of face) {
    const v = body.vertices[index];
    x += v[0];
    y += v[1];
    z += v[2];
  }
  const n = face.length;
  return [x / n, y / n, z / n];
}

/** 由目录形状与锚点变换得到世界坐标凸体。 */
export function makeBody(shape: ShapeDefinition, transform: Transform): ConvexBody {
  const vertices = worldPoints(shape.vertices, transform);
  return Object.freeze({ vertices, faces: shape.faces, centroid: centroidOf(vertices) });
}

export function aabbOf(body: ConvexBody): Aabb {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const v of body.vertices) {
    if (v[0] < minX) minX = v[0];
    if (v[1] < minY) minY = v[1];
    if (v[2] < minZ) minZ = v[2];
    if (v[0] > maxX) maxX = v[0];
    if (v[1] > maxY) maxY = v[1];
    if (v[2] > maxZ) maxZ = v[2];
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  };
}

/**
 * 粗筛：只有明确分离超过容差才返回 false；贴面/贴边保留给窄相判断。
 */
export function aabbOverlap(a: Aabb, b: Aabb, tolerance: number = EPS): boolean {
  for (let axis = 0; axis < 3; axis += 1) {
    if (a.max[axis] < b.min[axis] - tolerance) return false;
    if (b.max[axis] < a.min[axis] - tolerance) return false;
  }
  return true;
}

/** 每个面的外法线：由凸体中心校正朝向，渲染、拾取与规则共用同一语义。 */
export function faceNormals(body: ConvexBody): readonly Vec3[] {
  const cached = normalCache.get(body);
  if (cached) return cached;
  const normals = body.faces.map((face) => {
    const origin = body.vertices[face[0]];
    let sum: Vec3 = [0, 0, 0];
    for (let i = 1; i < face.length - 1; i += 1) {
      const tri = cross(subtract(body.vertices[face[i]], origin), subtract(body.vertices[face[i + 1]], origin));
      sum = [sum[0] + tri[0], sum[1] + tri[1], sum[2] + tri[2]];
    }
    let normal = normalize(sum);
    const outward = subtract(faceCenter(body, face), body.centroid);
    if (dot(normal, outward) < 0) normal = [posZero(-normal[0]), posZero(-normal[1]), posZero(-normal[2])];
    return normal;
  });
  normalCache.set(body, normals);
  return normals;
}

function uniqueEdges(body: ConvexBody): readonly (readonly [number, number])[] {
  const cached = edgeCache.get(body);
  if (cached) return cached;
  const seen = new Set<string>();
  const edges: (readonly [number, number])[] = [];
  for (const face of body.faces) {
    for (let i = 0; i < face.length; i += 1) {
      const a = face[i];
      const b = face[(i + 1) % face.length];
      const low = Math.min(a, b);
      const high = Math.max(a, b);
      const key = `${low}:${high}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push([low, high]);
    }
  }
  edgeCache.set(body, edges);
  return edges;
}

function canonical(v: Vec3): Vec3 {
  if (v[0] < 0 || (v[0] === 0 && v[1] < 0) || (v[0] === 0 && v[1] === 0 && v[2] < 0)) {
    return [posZero(-v[0]), posZero(-v[1]), posZero(-v[2])];
  }
  return v;
}

function satAxes(a: ConvexBody, b: ConvexBody): readonly Vec3[] {
  const axes: Vec3[] = [];
  const seen = new Set<string>();
  const push = (raw: Vec3) => {
    const normal = canonical(normalize(raw));
    if (Math.hypot(normal[0], normal[1], normal[2]) <= EPS) return;
    const key = `${normal[0].toFixed(6)},${normal[1].toFixed(6)},${normal[2].toFixed(6)}`;
    if (seen.has(key)) return;
    seen.add(key);
    axes.push(normal);
  };
  for (const normal of faceNormals(a)) push(normal);
  for (const normal of faceNormals(b)) push(normal);
  const edgesA = uniqueEdges(a);
  const edgesB = uniqueEdges(b);
  for (const [ai, aj] of edgesA) {
    const va = subtract(a.vertices[aj], a.vertices[ai]);
    for (const [bi, bj] of edgesB) {
      const vb = subtract(b.vertices[bj], b.vertices[bi]);
      push(cross(va, vb));
    }
  }
  return axes;
}

function project(vertices: readonly Vec3[], axis: Vec3): readonly [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const v of vertices) {
    const value = dot(v, axis);
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return [min, max];
}

/**
 * 凸体 SAT 窄相：轴集合为两体所有面法线与两体边向量叉积。
 * 任一轴内部重合 ≤ 容差即视为不相交，因此贴面/贴边合法。
 */
export function intersects(a: ConvexBody, b: ConvexBody, tolerance: number = EPS): boolean {
  const axes = satAxes(a, b);
  if (axes.length === 0) return aabbOverlap(aabbOf(a), aabbOf(b), tolerance);
  for (const axis of axes) {
    const [minA, maxA] = project(a.vertices, axis);
    const [minB, maxB] = project(b.vertices, axis);
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap <= tolerance) return false;
  }
  return true;
}
