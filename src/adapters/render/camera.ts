import { PerspectiveCamera, Vector3 } from 'three';
import type { BoardSpec, ResumePrefs, Vec3 } from '../../domain/types.js';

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
