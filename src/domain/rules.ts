import type { BlockRecord, BoardSpec, Vec3, WorkDocument } from './types.js';
import { colorById, shapeById } from './catalog.js';
import { worldPoints } from './coordinates.js';
import { aabbOf, aabbOverlap, EPS, intersects, makeBody } from './convex.js';

export type RuleIntent =
  | { kind: 'add'; after: BlockRecord }
  | { kind: 'move' | 'rotate' | 'recolor'; blockId: string; after: BlockRecord }
  | { kind: 'remove'; blockId: string };

export type RuleResult =
  | { status: 'valid'; contacts: readonly Vec3[] }
  | { status: 'noop' }
  | {
      status: 'invalid';
      reason: 'Bounds' | 'Height' | 'Capacity' | 'Collision' | 'NoConnection' | 'MissingTarget' | 'InvalidRecord';
    };

function invalid(reason: Extract<RuleResult, { status: 'invalid' }>['reason']): RuleResult {
  return { status: 'invalid', reason };
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

/** 目标块字段合法性：稳定ID、目录类型/颜色、整数锚格与四向朝向。 */
export function isValidBlockRecord(value: unknown): value is BlockRecord {
  if (typeof value !== 'object' || value === null) return false;
  const block = value as Partial<Record<keyof BlockRecord, unknown>>;
  return (
    typeof block.blockId === 'string' &&
    block.blockId.length > 0 &&
    typeof block.typeId === 'string' &&
    shapeById(block.typeId) !== undefined &&
    typeof block.colorId === 'string' &&
    colorById(block.colorId) !== undefined &&
    isInt(block.x) &&
    isInt(block.y) &&
    isInt(block.z) &&
    isInt(block.rotationQuarterTurns) &&
    block.rotationQuarterTurns >= 0 &&
    block.rotationQuarterTurns <= 3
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

/**
 * 完整体边界：x/z 越出格子边界记 Bounds，竖向越出层高记 Height。
 * 不把锚格当作旋转后最小角。
 */
export function boundsViolation(block: BlockRecord, board: BoardSpec): 'Bounds' | 'Height' | null {
  const shape = shapeById(block.typeId);
  if (!shape) return 'Bounds';
  const box = aabbOf(makeBody(shape, block));
  if (box.min[0] < -EPS || box.max[0] > board.width + EPS) return 'Bounds';
  if (box.min[2] < -EPS || box.max[2] > board.depth + EPS) return 'Bounds';
  if (box.min[1] < -EPS || box.max[1] > board.height + EPS) return 'Height';
  return null;
}

/**
 * 至少一个底接点落在地面或其它块的兼容 top 上。
 * 排除自身，避免移动/旋转把旧占位当成新支撑。
 */
function supportContacts(document: WorkDocument, target: BlockRecord, excludeBlockId: string | null): readonly Vec3[] {
  const shape = shapeById(target.typeId);
  if (!shape || shape.bottom.length === 0) return [];
  const bottom = worldPoints(shape.bottom, target);
  const contacts: Vec3[] = [];
  for (const point of bottom) {
    if (Math.abs(point[1]) <= EPS) {
      contacts.push(point);
      continue;
    }
    let matched = false;
    for (const other of document.blocks) {
      if (other.blockId === target.blockId) continue;
      if (excludeBlockId !== null && other.blockId === excludeBlockId) continue;
      const otherShape = shapeById(other.typeId);
      if (!otherShape || otherShape.top.length === 0) continue;
      if (Math.abs(other.y + otherShape.size[1] - point[1]) > EPS) continue;
      const tops = worldPoints(otherShape.top, other);
      for (const top of tops) {
        if (
          Math.abs(top[0] - point[0]) <= EPS &&
          Math.abs(top[1] - point[1]) <= EPS &&
          Math.abs(top[2] - point[2]) <= EPS
        ) {
          matched = true;
          break;
        }
      }
      if (matched) break;
    }
    if (matched) contacts.push(point);
  }
  return contacts;
}

function placement(
  document: WorkDocument,
  after: BlockRecord,
  excludeBlockId: string | null,
  checkCapacity: boolean,
  checkConnection: boolean
): RuleResult {
  const bounds = boundsViolation(after, document.board);
  if (bounds !== null) return invalid(bounds);

  const shape = shapeById(after.typeId);
  if (!shape) return invalid('InvalidRecord');
  const body = makeBody(shape, after);
  const box = aabbOf(body);
  for (const other of document.blocks) {
    if (excludeBlockId !== null && other.blockId === excludeBlockId) continue;
    if (other.blockId === after.blockId) continue;
    const otherShape = shapeById(other.typeId);
    if (!otherShape) continue;
    const otherBody = makeBody(otherShape, other);
    if (!aabbOverlap(box, aabbOf(otherBody))) continue;
    if (intersects(body, otherBody)) return invalid('Collision');
  }

  if (checkCapacity && document.blocks.length >= document.board.capacity) return invalid('Capacity');

  const contacts = supportContacts(document, after, excludeBlockId);
  if (checkConnection && contacts.length === 0) return invalid('NoConnection');
  return { status: 'valid', contacts };
}

/**
 * 预览与提交共用的唯一纯规则入口。严格顺序：
 * 目标/属性合法 → noop → 边界/高度 → 排除自身碰撞 → 仅add容量 → 仅add/move连接。
 */
export const Rules = {
  evaluate(document: WorkDocument, intent: RuleIntent): RuleResult {
    if (intent.kind === 'add') {
      const after = intent.after;
      if (!isValidBlockRecord(after)) return invalid('InvalidRecord');
      if (document.blocks.some((block) => block.blockId === after.blockId)) return invalid('InvalidRecord');
      return placement(document, after, null, true, true);
    }

    const before = document.blocks.find((block) => block.blockId === intent.blockId);
    if (!before) return invalid('MissingTarget');

    if (intent.kind === 'remove') {
      return { status: 'valid', contacts: supportContacts(document, before, before.blockId) };
    }

    const after = intent.after;
    if (!isValidBlockRecord(after)) return invalid('InvalidRecord');
    if (after.blockId !== intent.blockId) return invalid('InvalidRecord');

    if (intent.kind === 'move') {
      if (
        after.typeId !== before.typeId ||
        after.colorId !== before.colorId ||
        after.rotationQuarterTurns !== before.rotationQuarterTurns
      ) {
        return invalid('InvalidRecord');
      }
    } else if (intent.kind === 'rotate') {
      if (
        after.typeId !== before.typeId ||
        after.colorId !== before.colorId ||
        after.x !== before.x ||
        after.y !== before.y ||
        after.z !== before.z
      ) {
        return invalid('InvalidRecord');
      }
    } else {
      if (
        after.typeId !== before.typeId ||
        after.x !== before.x ||
        after.y !== before.y ||
        after.z !== before.z ||
        after.rotationQuarterTurns !== before.rotationQuarterTurns
      ) {
        return invalid('InvalidRecord');
      }
    }

    if (sameBlock(before, after)) return { status: 'noop' };

    return placement(document, after, before.blockId, false, intent.kind === 'move');
  },
};
