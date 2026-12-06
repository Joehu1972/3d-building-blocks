import type { Quarter, Transform, Vec3 } from './types.js';

/**
 * 正 90° 的水平偏移映射为 (dx,dz) → (-dz,dx)。
 * 旋转始终围绕固定锚格（第一格中心），不改变锚点本身。
 * 用 0 - v 而非一元负号，避免 0 被写成 -0（目录断言按严格相等比较）。
 */
function neg(v: number): number {
  return 0 - v;
}

export function rotateXZ(dx: number, dz: number, q: Quarter): readonly [number, number] {
  switch (q) {
    case 0:
      return [dx, dz];
    case 1:
      return [neg(dz), dx];
    case 2:
      return [neg(dx), neg(dz)];
    case 3:
      return [dz, neg(dx)];
    default:
      throw new Error(`Invalid rotationQuarterTurns: ${String(q)}`);
  }
}

/** 局部点先做四向旋转，再加锚点偏移 [x+0.5, y, z+0.5]。 */
export function worldPoint(local: Vec3, t: Transform): Vec3 {
  const [rx, rz] = rotateXZ(local[0], local[2], t.rotationQuarterTurns);
  return [rx + t.x + 0.5, local[1] + t.y, rz + t.z + 0.5];
}

export function worldPoints(locals: readonly Vec3[], t: Transform): readonly Vec3[] {
  return locals.map((local) => worldPoint(local, t));
}
