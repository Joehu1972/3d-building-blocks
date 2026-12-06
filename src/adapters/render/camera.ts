import { PerspectiveCamera, Vector3 } from 'three';
import type { BoardSpec, ResumePrefs, Vec3, WorkDocument } from '../../domain/types.js';
import type { ScreenPoint } from './candidates.js';

/** 相机约束：禁止地底、无限远与任意目标漂移。 */
export type CameraLimits = Readonly<{
  minElevation: number;
  maxElevation: number;
  minDistance: number;
  maxDistance: number;
  minTargetY: number;
  maxTargetY: number;
}>;

export const CAMERA_LIMITS: CameraLimits = {
  minElevation: -0.05,
  maxElevation: 1.35,
  minDistance: 6,
  maxDistance: 90,
  minTargetY: 0,
  maxTargetY: 16,
};

export type CameraPose = ResumePrefs['camera'];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function boardCenter(board: BoardSpec): Vec3 {
  return [board.width / 2, 0, board.depth / 2];
}

/** 目标限制在场地内、俯仰/距离限制在工程区间；不改变作品坐标。 */
export function clampCameraPose(pose: CameraPose, board: BoardSpec): CameraPose {
  const center = boardCenter(board);
  const target: Vec3 = [
    clamp(Number.isFinite(pose.target[0]) ? pose.target[0] : center[0], 0, board.width),
    clamp(Number.isFinite(pose.target[1]) ? pose.target[1] : 0, CAMERA_LIMITS.minTargetY, board.height),
    clamp(Number.isFinite(pose.target[2]) ? pose.target[2] : center[2], 0, board.depth),
  ];
  return {
    target,
    azimuth: Number.isFinite(pose.azimuth) ? pose.azimuth : 0.8,
    elevation: clamp(pose.elevation, CAMERA_LIMITS.minElevation, CAMERA_LIMITS.maxElevation),
    distance: clamp(pose.distance, CAMERA_LIMITS.minDistance, CAMERA_LIMITS.maxDistance),
  };
}

export function createRenderCamera(aspect: number): PerspectiveCamera {
  return new PerspectiveCamera(50, aspect > 0 ? aspect : 1, 0.1, 500);
}

/** 斜俯视透视相机：由目标/方位/俯仰/距离推导位置，并写回安全后的姿态。 */
export function applyCameraPose(camera: PerspectiveCamera, pose: CameraPose, board: BoardSpec): CameraPose {
  const safe = clampCameraPose(pose, board);
  const target = new Vector3(safe.target[0], safe.target[1], safe.target[2]);
  const horizontal = safe.distance * Math.cos(safe.elevation);
  camera.position.set(
    target.x + horizontal * Math.sin(safe.azimuth),
    target.y + safe.distance * Math.sin(safe.elevation),
    target.z + horizontal * Math.cos(safe.azimuth)
  );
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  return safe;
}

/** 相机按钮步长：左右各 45°，与产品“四向重排后镜头按钮”一致。 */
export const CAMERA_AZIMUTH_STEP = Math.PI / 4;

/** 观察模式单指环绕：角度增量按屏幕逻辑单位，最终仍受俯仰/距离/目标约束。 */
export function orbitCamera(pose: CameraPose, delta: ScreenPoint, board: BoardSpec): CameraPose {
  return clampCameraPose(
    {
      ...pose,
      azimuth: pose.azimuth + delta.x * 0.008,
      elevation: pose.elevation - delta.y * 0.008,
    },
    board
  );
}

/** 双指缩放：factor<1 拉近、>1 拉远；不改变目标点。 */
export function zoomCamera(pose: CameraPose, factor: number, board: BoardSpec): CameraPose {
  const safeFactor = Number.isFinite(factor) && factor > 0 ? factor : 1;
  return clampCameraPose({ ...pose, distance: pose.distance * safeFactor }, board);
}

/** 双指平移：沿相机右/前方向水平移动目标点，垂直方向不离开场地。 */
export function panCamera(pose: CameraPose, delta: ScreenPoint, board: BoardSpec): CameraPose {
  const scale = pose.distance * 0.0016;
  const rightX = Math.cos(pose.azimuth);
  const rightZ = -Math.sin(pose.azimuth);
  const forwardX = -Math.sin(pose.azimuth);
  const forwardZ = -Math.cos(pose.azimuth);
  const shiftX = -delta.x * rightX * scale + delta.y * forwardX * scale;
  const shiftZ = -delta.x * rightZ * scale + delta.y * forwardZ * scale;
  return clampCameraPose(
    {
      ...pose,
      target: [pose.target[0] + shiftX, pose.target[1], pose.target[2] + shiftZ],
    },
    board
  );
}

/** 按钮左右 45°：quarterTurns=1 顺时针，-1 逆时针；不改变距离/俯仰。 */
export function stepAzimuthCamera(
  pose: CameraPose,
  quarterTurns: number,
  board: BoardSpec
): CameraPose {
  return clampCameraPose(
    { ...pose, azimuth: pose.azimuth + quarterTurns * CAMERA_AZIMUTH_STEP },
    board
  );
}

/** 回小岛：以当前作品包围范围中心为目标并保证距离覆盖，不清作品/历史。 */
export function islandCamera(document: WorkDocument | null, board: BoardSpec): CameraPose {
  let minX = 0;
  let maxX = board.width;
  let minZ = 0;
  let maxZ = board.depth;
  let maxY = 0;
  if (document && document.blocks.length > 0) {
    minX = Number.POSITIVE_INFINITY;
    maxX = Number.NEGATIVE_INFINITY;
    minZ = Number.POSITIVE_INFINITY;
    maxZ = Number.NEGATIVE_INFINITY;
    for (const block of document.blocks) {
      minX = Math.min(minX, block.x);
      maxX = Math.max(maxX, block.x + 1);
      minZ = Math.min(minZ, block.z);
      maxZ = Math.max(maxZ, block.z + 1);
      maxY = Math.max(maxY, block.y + 1);
    }
  }
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;
  const extent = Math.max(maxX - minX, maxZ - minZ, maxY, 8);
  return clampCameraPose(
    {
      target: [centerX, Math.min(maxY, board.height) / 2, centerZ],
      azimuth: 0.8,
      elevation: 0.85,
      distance: extent * 1.9,
    },
    board
  );
}
