import type { BlockRecord, Quarter, Vec3, WorkDocument } from '../../domain/types.js';
import { shapeById } from '../../domain/catalog.js';
import { rotateXZ, worldPoints } from '../../domain/coordinates.js';
import { Rules } from '../../domain/rules.js';
import type { RuleIntent } from '../../domain/rules.js';
import { stableSerialize } from '../../ports/protocol.js';
import type { CandidateIdentity } from '../../ports/protocol.js';

/**
 * 屏幕逻辑单位与世界格分开：本模块不导入 Three/DOM，投影由视图注入。
 * 获取半径 32、原表面/层滞回保留 48（逻辑单位），仅用于指针到候选支点的距离。
 */
export type ScreenPoint = Readonly<{ x: number; y: number }>;

/** 拾取结果的一个表面命中；hits 按射线距离从近到远排列，最近可见命中拥有阻挡权。 */
export type SurfaceHit = Readonly<{
  surfaceId: string;
  kind: 'ground' | 'top' | 'side' | 'slope' | 'origin';
  blockId: string | null;
  world: Vec3;
  level: number;
  visible: boolean;
}>;

/**
 * 唯一候选 token：作品修订 + 表面/层 + 确定的 after 变换 + 接触点 + 规则结论 + 代次。
 * candidateId 由这些稳定字段确定生成，重算同一候选必须相等；不写时间/随机新 ID。
 */
export type CandidateToken = Readonly<{
  candidateId: string;
  workId: string;
  workRev: number;
  viewEpoch: number;
  modeEpoch: number;
  cameraEpoch: number;
  layoutEpoch: number;
  surfaceId: string;
  level: number;
  after: BlockRecord;
  contacts: readonly Vec3[];
  status: 'valid' | 'noop' | 'invalid';
}>;

/** 编译期保证视图候选与协议身份同构，任一侧字段漂移即编译失败。 */
type AssertSameShape<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
export const CANDIDATE_IDENTITY_SHAPE: AssertSameShape<CandidateToken, CandidateIdentity> = true;

export type PlacementMaterial = Readonly<{
  typeId: string;
  colorId: string;
  rotationQuarterTurns: Quarter;
}>;

export type CandidateEpochs = Readonly<{
  viewEpoch: number;
  modeEpoch: number;
  cameraEpoch: number;
  layoutEpoch: number;
}>;

/** 世界点 → 屏幕逻辑坐标；视图注入相机投影，返回 null 表示不可投影。 */
export type ProjectPoint = (world: Vec3) => ScreenPoint | null;

export type ResolveCandidateInput = Readonly<{
  document: WorkDocument;
  material: PlacementMaterial;
  /** 按射线距离从近到远排列的表面命中。 */
  hits: readonly SurfaceHit[];
  /** 实际操作点（逻辑单位）。 */
  q: ScreenPoint;
  epochs: CandidateEpochs;
  /** 上一帧候选；仅用于同表面/层的 48 滞回保留。 */
  previous: CandidateToken | null;
  /** 移动事务的原块 ID；提供时按 move 意图评估，否则按 add。 */
  excludeBlockId?: string | null;
  /** 新手势开始只分配一次的新块 ID；未提供时复用 previous 的同一次分配。 */
  newBlockId?: string | null;
  /** 手势操作 ID，仅用于缺省块 ID 的稳定兜底。 */
  operationId?: string;
  /** 视图注入的相机投影；缺省用世界 x/z 的确定性代用投影。 */
  project?: ProjectPoint;
}>;

export const ACQUIRE_RADIUS = 32;
export const RETAIN_RADIUS = 48;

/** 纯模块内的确定性代用投影：仅用于没有相机时保持排序稳定。 */
export const DEFAULT_PROJECT: ProjectPoint = (world) => ({ x: world[0], y: world[2] });

type Evaluated = Readonly<{ status: 'valid' | 'noop' | 'invalid'; contacts: readonly Vec3[] }>;

type Anchor = Readonly<{ x: number; y: number; z: number }>;

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function evaluate(
  document: WorkDocument,
  after: BlockRecord,
  excludeBlockId: string | null
): Evaluated {
  const intent: RuleIntent =
    excludeBlockId === null
      ? { kind: 'add', after }
      : { kind: 'move', blockId: excludeBlockId, after };
  const result = Rules.evaluate(document, intent);
  if (result.status === 'valid') return { status: 'valid', contacts: result.contacts };
  if (result.status === 'noop') return { status: 'noop', contacts: [] };
  return { status: 'invalid', contacts: [] };
}

/** FNV-1a 32 位：确定性摘要，不依赖时钟/随机，仅用于候选身份。 */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function candidateIdOf(parts: Omit<CandidateToken, 'candidateId'>): string {
  return `cand-${fnv1a(stableSerialize(parts))}`;
}

function buildToken(
  document: WorkDocument,
  epochs: CandidateEpochs,
  surfaceId: string,
  level: number,
  after: BlockRecord,
  result: Evaluated
): CandidateToken {
  const base: Omit<CandidateToken, 'candidateId'> = {
    workId: document.workId,
    workRev: document.workRev,
    viewEpoch: epochs.viewEpoch,
    modeEpoch: epochs.modeEpoch,
    cameraEpoch: epochs.cameraEpoch,
    layoutEpoch: epochs.layoutEpoch,
    surfaceId,
    level,
    after,
    contacts: result.contacts,
    status: result.status,
  };
  return { candidateId: candidateIdOf(base), ...base };
}

function pivotOf(block: BlockRecord): Vec3 {
  return [block.x + 0.5, block.y, block.z + 0.5];
}

function screenDistance(project: ProjectPoint, world: Vec3, q: ScreenPoint): number {
  const point = project(world);
  if (!point) return Number.POSITIVE_INFINITY;
  return Math.hypot(point.x - q.x, point.y - q.y);
}

/** 材料底接点的旋转后整数偏移；同一偏移去重，避免 1xN 重复接点重复枚举。 */
function bottomOffsets(material: PlacementMaterial): readonly Readonly<{ dx: number; dz: number }>[] {
  const shape = shapeById(material.typeId);
  if (!shape) return [];
  const seen = new Set<string>();
  const offsets: Array<Readonly<{ dx: number; dz: number }>> = [];
  for (const local of shape.bottom) {
    const [dx, dz] = rotateXZ(local[0], local[2], material.rotationQuarterTurns);
    const key = `${dx},${dz}`;
    if (seen.has(key)) continue;
    seen.add(key);
    offsets.push({ dx, dz });
  }
  return offsets;
}

/** 地面：把材料底接点对齐到最近命中格中心，反推整数锚格。 */
function groundAnchors(hit: SurfaceHit, document: WorkDocument, material: PlacementMaterial): readonly Anchor[] {
  const cellX = clampInt(Math.floor(hit.world[0]), 0, document.board.width - 1);
  const cellZ = clampInt(Math.floor(hit.world[2]), 0, document.board.depth - 1);
  return bottomOffsets(material).map((offset) => ({
    x: cellX - offset.dx,
    y: 0,
    z: cellZ - offset.dz,
  }));
}

/**
 * 兼容顶面：只用目录 top 接点中离命中最近的可见连接点反推锚格。
 * 屋顶 top 为空，因此不会把屋顶 AABB 顶当可连接表面。
 */
function topAnchors(
  hit: SurfaceHit,
  document: WorkDocument,
  material: PlacementMaterial,
  excludeBlockId: string | null
): readonly Anchor[] | null {
  const block = document.blocks.find((candidate) => candidate.blockId === hit.blockId);
  if (!block) return null;
  if (excludeBlockId !== null && block.blockId === excludeBlockId) return null;
  const shape = shapeById(block.typeId);
  if (!shape || shape.top.length === 0) return null;

  const topPoints = worldPoints(shape.top, block);
  let best: Vec3 | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const point of topPoints) {
    const distance = Math.hypot(
      point[0] - hit.world[0],
      point[1] - hit.world[1],
      point[2] - hit.world[2]
    );
    if (distance < bestDistance) {
      bestDistance = distance;
      best = point;
    }
  }
  if (!best) return null;

  const level = block.y + shape.size[1];
  const supportX = Math.round(best[0] - 0.5);
  const supportZ = Math.round(best[2] - 0.5);
  return bottomOffsets(material).map((offset) => ({
    x: supportX - offset.dx,
    y: level,
    z: supportZ - offset.dz,
  }));
}

/** 同表面/层的 48 滞回保留条件：身份、修订、代次、目标层全等且规则仍可提交。 */
function canRetain(
  previous: CandidateToken,
  surfaceId: string,
  level: number,
  document: WorkDocument,
  epochs: CandidateEpochs,
  excludeBlockId: string | null
): boolean {
  if (previous.workId !== document.workId || previous.workRev !== document.workRev) return false;
  if (previous.viewEpoch !== epochs.viewEpoch || previous.modeEpoch !== epochs.modeEpoch) return false;
  if (previous.cameraEpoch !== epochs.cameraEpoch || previous.layoutEpoch !== epochs.layoutEpoch) {
    return false;
  }
  if (previous.surfaceId !== surfaceId || previous.level !== level) return false;
  if (previous.status === 'invalid') return false;
  return evaluate(document, previous.after, excludeBlockId).status !== 'invalid';
}

type Scored = Readonly<{
  anchor: Anchor;
  after: BlockRecord;
  distance: number;
  result: Evaluated;
}>;

/** 固定顺序：屏幕距离 → x → y → z → quarter，保证同输入重算同一候选。 */
function compareScored(a: Scored, b: Scored): number {
  if (a.distance !== b.distance) return a.distance < b.distance ? -1 : 1;
  if (a.anchor.x !== b.anchor.x) return a.anchor.x - b.anchor.x;
  if (a.anchor.y !== b.anchor.y) return a.anchor.y - b.anchor.y;
  if (a.anchor.z !== b.anchor.z) return a.anchor.z - b.anchor.z;
  return a.after.rotationQuarterTurns - b.after.rotationQuarterTurns;
}

/**
 * 求解纯候选：
 * 1) 取最近可见命中；side/slope 阻挡（返回 null），origin 只服务显式移动；
 * 2) ground/top 先做 48 滞回保留，否则枚举邻近格/材料底接点反推锚格；
 * 3) Rules 评估后按屏幕距离与 x,y,z,quarter 固定顺序稳定排序，取 ≤32 的最近候选。
 */
export function resolveCandidate(input: ResolveCandidateInput): CandidateToken | null {
  const { document, material, hits, q, epochs, previous } = input;
  const excludeBlockId = input.excludeBlockId ?? null;
  const project = input.project ?? DEFAULT_PROJECT;

  const hit = hits.find((candidate) => candidate.visible);
  if (!hit) return null;

  if (hit.kind === 'origin') {
    if (excludeBlockId === null) return null;
    const original = document.blocks.find((block) => block.blockId === excludeBlockId);
    if (!original) return null;
    const result = evaluate(document, original, excludeBlockId);
    if (result.status === 'invalid') return null;
    return buildToken(document, epochs, hit.surfaceId, hit.level, original, result);
  }

  // 侧/斜面不可连接但阻挡；不能先过滤它再去穿透后面的可见 top。
  if (hit.kind !== 'ground' && hit.kind !== 'top') return null;
  if (hit.kind === 'top' && excludeBlockId !== null && hit.blockId === excludeBlockId) return null;

  // 原表面/层滞回：仍在 48 内且规则仍成立就保留同一候选，避免跨过 32 立即抖动。
  if (previous && canRetain(previous, hit.surfaceId, hit.level, document, epochs, excludeBlockId)) {
    if (screenDistance(project, pivotOf(previous.after), q) <= RETAIN_RADIUS) {
      const result = evaluate(document, previous.after, excludeBlockId);
      if (result.status !== 'invalid') {
        return buildToken(
          document,
          epochs,
          previous.surfaceId,
          previous.level,
          previous.after,
          result
        );
      }
    }
  }

  const anchors =
    hit.kind === 'ground'
      ? groundAnchors(hit, document, material)
      : topAnchors(hit, document, material, excludeBlockId);
  if (!anchors) return null;

  const original =
    excludeBlockId === null
      ? null
      : document.blocks.find((block) => block.blockId === excludeBlockId) ?? null;
  if (excludeBlockId !== null && original === null) return null;

  const blockId =
    excludeBlockId ??
    input.newBlockId ??
    previous?.after.blockId ??
    `add-${input.operationId ?? 'gesture'}`;

  const seen = new Set<string>();
  const evaluated: Scored[] = [];
  for (const anchor of anchors) {
    const key = `${anchor.x},${anchor.y},${anchor.z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const after: BlockRecord =
      original === null
        ? {
            blockId,
            typeId: material.typeId,
            colorId: material.colorId,
            rotationQuarterTurns: material.rotationQuarterTurns,
            x: anchor.x,
            y: anchor.y,
            z: anchor.z,
          }
        : { ...original, x: anchor.x, y: anchor.y, z: anchor.z };
    const result = evaluate(document, after, excludeBlockId);
    // invalid 也保留为候选：界面画无效叉，但 canRelease 永远拒绝。
    evaluated.push({
      anchor,
      after,
      distance: screenDistance(project, pivotOf(after), q),
      result,
    });
  }
  if (evaluated.length === 0) return null;
  evaluated.sort(compareScored);
  const nearest = evaluated[0];
  if (!nearest || nearest.distance > ACQUIRE_RADIUS) return null;
  return buildToken(
    document,
    epochs,
    hit.surfaceId,
    hit.level,
    nearest.after,
    nearest.result
  );
}

function sameBlock(a: BlockRecord, b: BlockRecord): boolean {
  return (
    a.blockId === b.blockId &&
    a.typeId === b.typeId &&
    a.colorId === b.colorId &&
    a.x === b.x &&
    a.y === b.y &&
    a.z === b.z &&
    a.rotationQuarterTurns === b.rotationQuarterTurns
  );
}

function sameContacts(a: readonly Vec3[], b: readonly Vec3[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index][0] !== b[index][0] || a[index][1] !== b[index][1] || a[index][2] !== b[index][2]) {
      return false;
    }
  }
  return true;
}

function sameToken(a: CandidateToken, b: CandidateToken): boolean {
  return (
    a.candidateId === b.candidateId &&
    a.workId === b.workId &&
    a.workRev === b.workRev &&
    a.viewEpoch === b.viewEpoch &&
    a.modeEpoch === b.modeEpoch &&
    a.cameraEpoch === b.cameraEpoch &&
    a.layoutEpoch === b.layoutEpoch &&
    a.surfaceId === b.surfaceId &&
    a.level === b.level &&
    a.status === b.status &&
    sameBlock(a.after, b.after) &&
    sameContacts(a.contacts, b.contacts)
  );
}

function releasable(token: CandidateToken | null): token is CandidateToken {
  return token !== null && (token.status === 'valid' || token.status === 'noop');
}

/**
 * 松手门控：终点 token 必须与最后已呈现 token 完全一致（身份/修订/epochs/surface/
 * after/contacts/status），且 p、q 都在可操作场景内，才允许发出唯一 Submit。
 */
export function canRelease(
  current: CandidateToken | null,
  lastPresented: CandidateToken | null,
  pInScene: boolean,
  qInScene: boolean
): boolean {
  if (!pInScene || !qInScene) return false;
  if (!releasable(current) || !releasable(lastPresented)) return false;
  return sameToken(current, lastPresented);
}
