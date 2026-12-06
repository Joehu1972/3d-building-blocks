import * as THREE from 'three';
import { shapeById } from '../../domain/catalog.js';
import type { BoardSpec, BlockRecord } from '../../domain/types.js';
import type { ScreenPoint, SurfaceHit } from './candidates.js';

/**
 * 最近可见表面拾取（视图适配层，可导入 Three；不参与纯规则测试）。
 *
 * 顺序契约：
 * - 从实际操作点发射射线，收集所有实体交点后按距离排序；
 * - 侧面/斜面虽然不可连接，仍参与排序并阻挡背后的 top，不先过滤再穿透；
 * - 只有最近的一个交点 visible=true，其余视为被它遮挡；
 * - 移动事务中，原块自身的交点返回 origin（原位无变化目标），不把自身顶面当新支撑；
 * - 预览/标记/接触环等叠加对象不进入拾取目标。
 */

export type PickBlockSource = Readonly<{
  mesh: THREE.InstancedMesh;
  typeId: string;
  blockIdAt(instanceId: number): string | null;
  blockById(blockId: string): BlockRecord | null;
}>;

export type PickingContext = Readonly<{
  board: BoardSpec;
  blocks: readonly PickBlockSource[];
  ground: THREE.Mesh | null;
  /** 当前移动事务引用的原块；命中它时返回 origin，而不是 top/side。 */
  originBlockId: string | null;
}>;

type TypedHit = Readonly<{ distance: number; hit: Omit<SurfaceHit, 'visible'> }>;

const TOP_NORMAL = 0.5;
const SLOPE_NORMAL = 0.15;

/** 面类别：普通盒体只有朝上为可连接 top；屋顶朝上斜面为 slope（阻挡、不可连接）。 */
export function classifyFace(typeId: string, normal: THREE.Vector3): 'top' | 'side' | 'slope' {
  const shape = shapeById(typeId);
  if (!shape) return 'side';
  if (shape.top.length === 0) {
    return normal.y > SLOPE_NORMAL ? 'slope' : 'side';
  }
  return normal.y > TOP_NORMAL ? 'top' : 'side';
}

function worldNormal(mesh: THREE.InstancedMesh, instanceId: number, face: THREE.Face | null): THREE.Vector3 {
  const source = face ? face.normal : new THREE.Vector3(0, 1, 0);
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(instanceId, matrix);
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  return source.clone().applyMatrix3(normalMatrix).normalize();
}

/** 屏幕逻辑坐标（相对 canvas 左上）→ 射线；y 轴向下与 NDC 相反。 */
export function rayFromScreen(
  raycaster: THREE.Raycaster,
  camera: THREE.Camera,
  screen: ScreenPoint,
  width: number,
  height: number
): void {
  const safeWidth = width > 0 ? width : 1;
  const safeHeight = height > 0 ? height : 1;
  const ndc = {
    x: (screen.x / safeWidth) * 2 - 1,
    y: -(screen.y / safeHeight) * 2 + 1,
  };
  raycaster.setFromCamera(ndc as THREE.Vector2, camera);
}

/** 拾取最近可见实体，返回按距离排序的命中列表（只有第一个 visible=true）。 */
export function pickHits(raycaster: THREE.Raycaster, context: PickingContext): readonly SurfaceHit[] {
  const hits: TypedHit[] = [];

  if (context.ground) {
    for (const intersection of raycaster.intersectObject(context.ground, false)) {
      hits.push({
        distance: intersection.distance,
        hit: {
          surfaceId: 'ground',
          kind: 'ground',
          blockId: null,
          world: [intersection.point.x, 0, intersection.point.z],
          level: 0,
        },
      });
    }
  }

  for (const source of context.blocks) {
    for (const intersection of raycaster.intersectObject(source.mesh, false)) {
      const instanceId = intersection.instanceId;
      if (instanceId === undefined) continue;
      const blockId = source.blockIdAt(instanceId);
      if (blockId === null) continue;
      const block = source.blockById(blockId);
      if (!block) continue;

      if (blockId === context.originBlockId) {
        hits.push({
          distance: intersection.distance,
          hit: {
            surfaceId: `origin:${blockId}`,
            kind: 'origin',
            blockId,
            world: [intersection.point.x, intersection.point.y, intersection.point.z],
            level: block.y,
          },
        });
        continue;
      }

      const shape = shapeById(source.typeId);
      const kind = classifyFace(source.typeId, worldNormal(source.mesh, instanceId, intersection.face ?? null));
      const level = kind === 'top' && shape ? block.y + shape.size[1] : block.y;
      hits.push({
        distance: intersection.distance,
        hit: {
          surfaceId: kind === 'top' ? `top:${blockId}` : `${kind}:${blockId}`,
          kind,
          blockId,
          world: [intersection.point.x, intersection.point.y, intersection.point.z],
          level,
        },
      });
    }
  }

  hits.sort((a, b) => a.distance - b.distance);
  return hits.map((entry, index) => ({ ...entry.hit, visible: index === 0 }));
}
