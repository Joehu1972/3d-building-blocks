import { CATALOG_VERSION } from '../../domain/catalog.js';
import type { BlockRecord, Quarter, WorkDocument } from '../../domain/types.js';
import { validateDocument, SUPPORTED_SCHEMA_VERSION } from '../../domain/validate.js';
import type { SaveSnapshot } from '../../ports/repository.js';
import { DEFAULT_RESUME_PREFS } from '../../ports/repository.js';
import { MAX_SUPPORTED_CAPACITY } from './codec.js';

/**
 * v0 是明确的测试/早期格式：{id,name,blocks:[{id,shape,color,anchor:[x,y,z],quarter}]}。
 * 迁移只在内存候选上操作，先保留原 bytes 不动，再验证新候选；写盘必须复用
 * Repository 的双代可靠提交，本模块绝不触碰原槽，也不按包围盒重算锚点。
 */
export type MigrationOutcome =
  | { status: 'migrated'; workId: string; snapshot: SaveSnapshot }
  | { status: 'newer'; workId: string | null }
  | { status: 'corrupt'; reason: string };

const decoder = new TextDecoder('utf-8', { fatal: true });

/** v0 没有时间戳；用固定 epoch 保证迁移确定，不引入设备时钟。 */
const LEGACY_TIMESTAMP = '1970-01-01T00:00:00.000Z';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function migrateBlock(raw: unknown): BlockRecord | null {
  if (!isRecord(raw)) return null;
  const blockId = raw.id;
  const typeId = raw.shape;
  const colorId = raw.color;
  const anchor = raw.anchor;
  const quarter = raw.quarter ?? 0;
  if (typeof blockId !== 'string' || blockId.length === 0) return null;
  if (typeof typeId !== 'string' || typeId.length === 0) return null;
  if (typeof colorId !== 'string' || colorId.length === 0) return null;
  if (!Array.isArray(anchor) || anchor.length !== 3) return null;
  if (!anchor.every((value) => typeof value === 'number' && Number.isInteger(value))) return null;
  if (typeof quarter !== 'number' || !Number.isInteger(quarter) || quarter < 0 || quarter > 3) return null;
  return {
    blockId,
    typeId,
    colorId,
    x: anchor[0],
    y: anchor[1],
    z: anchor[2],
    rotationQuarterTurns: quarter as Quarter,
  };
}

export function migrateGeneration(oldBytes: Uint8Array, fromVersion: number): MigrationOutcome {
  if (fromVersion > SUPPORTED_SCHEMA_VERSION) return { status: 'newer', workId: null };
  if (fromVersion !== 0) return { status: 'corrupt', reason: 'UnsupportedMigrationSource' };

  let raw: unknown;
  try {
    raw = JSON.parse(decoder.decode(oldBytes));
  } catch {
    return { status: 'corrupt', reason: 'InvalidJson' };
  }
  if (!isRecord(raw)) return { status: 'corrupt', reason: 'InvalidLegacyRecord' };

  if (typeof raw.schemaVersion === 'number' && raw.schemaVersion > SUPPORTED_SCHEMA_VERSION) {
    return { status: 'newer', workId: null };
  }
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== 0) {
    return { status: 'corrupt', reason: 'UnsupportedMigrationSource' };
  }

  const workId = raw.workId ?? raw.id;
  if (typeof workId !== 'string' || workId.length === 0) {
    return { status: 'corrupt', reason: 'InvalidWorkId' };
  }
  const name = typeof raw.name === 'string' ? raw.name : '作品';
  if (!Array.isArray(raw.blocks)) return { status: 'corrupt', reason: 'InvalidBlocks' };

  const blocks: BlockRecord[] = [];
  for (const item of raw.blocks) {
    const block = migrateBlock(item);
    if (block === null) return { status: 'corrupt', reason: 'InvalidBlock' };
    blocks.push(block);
  }

  const workRev = isNonNegativeInteger(raw.workRev) ? raw.workRev : 0;
  const prefsSeq = isNonNegativeInteger(raw.prefsSeq) ? raw.prefsSeq : 0;
  const document: WorkDocument = {
    workId,
    name,
    createdAt: LEGACY_TIMESTAMP,
    updatedAt: LEGACY_TIMESTAMP,
    schemaVersion: SUPPORTED_SCHEMA_VERSION,
    catalogVersion: CATALOG_VERSION,
    anchorConvention: 'first-cell-center-v1',
    board: { width: 32, depth: 32, height: 16, capacity: MAX_SUPPORTED_CAPACITY },
    workRev,
    blocks,
  };

  const verdict = validateDocument(document, MAX_SUPPORTED_CAPACITY);
  if (verdict.status === 'invalid') return { status: 'corrupt', reason: verdict.reason };

  return {
    status: 'migrated',
    workId,
    snapshot: { document, resumePrefs: DEFAULT_RESUME_PREFS, prefsSeq },
  };
}
