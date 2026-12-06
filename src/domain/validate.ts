import type { BlockRecord, BoardSpec, WorkDocument } from './types.js';
import { ANCHOR_CONVENTION } from './types.js';
import { CATALOG_VERSION, shapeById } from './catalog.js';
import { aabbOf, aabbOverlap, intersects, makeBody } from './convex.js';
import type { RuleResult } from './rules.js';
import { boundsViolation, isValidBlockRecord } from './rules.js';

/** 当前支持的存档 schema 版本；与目录版本分开演进。 */
export const SUPPORTED_SCHEMA_VERSION = 1;

function invalid(reason: Extract<RuleResult, { status: 'invalid' }>['reason']): RuleResult {
  return { status: 'invalid', reason };
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * 存档语义校验：字段/版本/唯一ID/合法type/color/整数格与quarter/完整边界/数量/相交。
 * 不检查连接图，因此合法悬空块与单接点悬挑都应加载成功。
 */
export function validateDocument(document: unknown, supportedCapacity: number): RuleResult {
  if (typeof document !== 'object' || document === null) return invalid('InvalidRecord');
  const doc = document as Partial<Record<keyof WorkDocument, unknown>>;

  if (typeof doc.workId !== 'string' || doc.workId.length === 0) return invalid('InvalidRecord');
  if (typeof doc.name !== 'string') return invalid('InvalidRecord');
  if (typeof doc.createdAt !== 'string' || typeof doc.updatedAt !== 'string') return invalid('InvalidRecord');
  if (doc.schemaVersion !== SUPPORTED_SCHEMA_VERSION) return invalid('InvalidRecord');
  if (doc.catalogVersion !== CATALOG_VERSION) return invalid('InvalidRecord');
  if (doc.anchorConvention !== ANCHOR_CONVENTION) return invalid('InvalidRecord');
  if (!isNonNegativeInt(doc.workRev)) return invalid('InvalidRecord');

  if (typeof doc.board !== 'object' || doc.board === null) return invalid('InvalidRecord');
  const board = doc.board as Partial<Record<keyof BoardSpec, unknown>>;
  const width = board.width;
  const depth = board.depth;
  const height = board.height;
  const capacity = board.capacity;
  if (!isPositiveInt(width) || !isPositiveInt(depth) || !isPositiveInt(height) || !isPositiveInt(capacity)) {
    return invalid('InvalidRecord');
  }
  if (capacity > supportedCapacity) return invalid('InvalidRecord');

  if (!Array.isArray(doc.blocks)) return invalid('InvalidRecord');
  const blocks: readonly unknown[] = doc.blocks;

  const seen = new Set<string>();
  for (const block of blocks) {
    if (!isValidBlockRecord(block)) return invalid('InvalidRecord');
    if (seen.has(block.blockId)) return invalid('InvalidRecord');
    seen.add(block.blockId);
  }

  const boardSpec: BoardSpec = { width, depth, height, capacity };
  const records = blocks as readonly BlockRecord[];

  for (const block of records) {
    const bounds = boundsViolation(block, boardSpec);
    if (bounds !== null) return invalid(bounds);
  }

  if (records.length > capacity) return invalid('Capacity');

  const bodies = records.map((block) => {
    const shape = shapeById(block.typeId);
    if (!shape) return null;
    const body = makeBody(shape, block);
    return { body, box: aabbOf(body) };
  });
  if (bodies.some((entry) => entry === null)) return invalid('InvalidRecord');

  for (let i = 0; i < bodies.length; i += 1) {
    const left = bodies[i];
    if (left === null) continue;
    for (let j = i + 1; j < bodies.length; j += 1) {
      const right = bodies[j];
      if (right === null) continue;
      if (!aabbOverlap(left.box, right.box)) continue;
      if (intersects(left.body, right.body)) return invalid('Collision');
    }
  }

  return { status: 'valid', contacts: [] };
}
