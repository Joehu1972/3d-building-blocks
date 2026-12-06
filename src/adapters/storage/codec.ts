import { colorById, shapeById } from '../../domain/catalog.js';
import { CATALOG_VERSION } from '../../domain/catalog.js';
import type { ResumePrefs, Vec3 } from '../../domain/types.js';
import { SUPPORTED_SCHEMA_VERSION, validateDocument } from '../../domain/validate.js';
import type {
  Generation,
  GenerationDraft,
  HashPort,
  SaveSnapshot,
} from '../../ports/repository.js';

/** 正式规格上限：容量只允许按存档声明并受支持规格校验，不能借此突破 300。 */
export const MAX_SUPPORTED_CAPACITY = 300;

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export class CodecError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(reason);
    this.name = 'CodecError';
    this.reason = reason;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * 确定性 JSON：递归按 key 排序、拒绝非有限数/undefined/函数/符号/循环。
 * 同一快照无论字段插入顺序如何都必须产生相同字节，checksum 才可复算。
 */
export function canonicalJson(value: unknown): string {
  return encodeValue(value, new Set());
}

function encodeValue(value: unknown, stack: Set<object>): string {
  if (value === null) return 'null';
  const kind = typeof value;
  if (kind === 'string') return JSON.stringify(value);
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'number') {
    if (!Number.isFinite(value as number)) throw new CodecError('NonFiniteNumber');
    return JSON.stringify(value);
  }
  if (kind === 'undefined' || kind === 'function' || kind === 'symbol' || kind === 'bigint') {
    throw new CodecError(`UnsupportedValue:${kind}`);
  }
  if (Array.isArray(value)) {
    if (stack.has(value)) throw new CodecError('CircularValue');
    stack.add(value);
    const encoded = `[${value.map((item) => encodeValue(item, stack)).join(',')}]`;
    stack.delete(value);
    return encoded;
  }
  if (!isPlainObject(value)) throw new CodecError('UnsupportedObject');
  if (stack.has(value)) throw new CodecError('CircularValue');
  stack.add(value);
  const keys = Object.keys(value).sort();
  const encoded = `{${keys
    .map((key) => `${JSON.stringify(key)}:${encodeValue(value[key], stack)}`)
    .join(',')}}`;
  stack.delete(value);
  return encoded;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every(isFiniteNumber);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/** 继续偏好结构校验；selectedBlockId 的引用由恢复方按当前文档清洗。 */
export function isResumePrefs(value: unknown): value is ResumePrefs {
  if (!isPlainObject(value)) return false;
  const prefs = value as Partial<Record<keyof ResumePrefs, unknown>>;
  const camera = prefs.camera as Record<string, unknown> | undefined;
  if (!isPlainObject(camera)) return false;
  if (!isVec3(camera.target)) return false;
  if (!isFiniteNumber(camera.azimuth) || !isFiniteNumber(camera.elevation) || !isFiniteNumber(camera.distance)) {
    return false;
  }
  const material = prefs.material as Record<string, unknown> | undefined;
  if (!isPlainObject(material)) return false;
  if (typeof material.typeId !== 'string' || shapeById(material.typeId) === undefined) return false;
  if (typeof material.colorId !== 'string' || colorById(material.colorId) === undefined) return false;
  if (
    typeof material.rotationQuarterTurns !== 'number' ||
    !Number.isInteger(material.rotationQuarterTurns) ||
    material.rotationQuarterTurns < 0 ||
    material.rotationQuarterTurns > 3
  ) {
    return false;
  }
  if (prefs.mode !== 'place' && prefs.mode !== 'edit' && prefs.mode !== 'observe') return false;
  if (prefs.selectedBlockId !== null && typeof prefs.selectedBlockId !== 'string') return false;
  const tray = prefs.tray as Record<string, unknown> | undefined;
  if (!isPlainObject(tray)) return false;
  if (typeof tray.category !== 'string') return false;
  if (!isNonNegativeInteger(tray.page)) return false;
  return true;
}

/** 保存前的 T04 语义校验：唯一 ID/目录/整数格/边界/容量/相交；不检查连接图。 */
export function validateSaveSnapshot(value: unknown): string | null {
  if (!isPlainObject(value)) return 'InvalidSnapshot';
  const snapshot = value as Partial<Record<keyof SaveSnapshot, unknown>>;
  if (!isNonNegativeInteger(snapshot.prefsSeq)) return 'InvalidPrefsSeq';
  if (!isResumePrefs(snapshot.resumePrefs)) return 'InvalidResumePrefs';
  const verdict = validateDocument(snapshot.document, MAX_SUPPORTED_CAPACITY);
  if (verdict.status === 'invalid') return verdict.reason;
  return null;
}

function assertDraftConsistency(draft: GenerationDraft): void {
  if (draft.schemaVersion !== SUPPORTED_SCHEMA_VERSION) throw new CodecError('UnsupportedSchema');
  if (draft.catalogVersion !== CATALOG_VERSION) throw new CodecError('UnsupportedCatalog');
  if (typeof draft.workId !== 'string' || draft.workId.length === 0) throw new CodecError('InvalidWorkId');
  if (!isPositiveInteger(draft.storageSeq)) throw new CodecError('InvalidStorageSeq');
  if (!isNonNegativeInteger(draft.workRev)) throw new CodecError('InvalidWorkRev');
  if (!isNonNegativeInteger(draft.prefsSeq)) throw new CodecError('InvalidPrefsSeq');
  const problem = validateSaveSnapshot(draft.payload);
  if (problem !== null) throw new CodecError(problem);
  const document = draft.payload.document;
  if (document.workId !== draft.workId) throw new CodecError('WorkIdMismatch');
  if (document.workRev !== draft.workRev) throw new CodecError('WorkRevMismatch');
  if (draft.payload.prefsSeq !== draft.prefsSeq) throw new CodecError('PrefsSeqMismatch');
  if (document.schemaVersion !== draft.schemaVersion) throw new CodecError('SchemaVersionMismatch');
  if (document.catalogVersion !== draft.catalogVersion) throw new CodecError('CatalogVersionMismatch');
}

async function checksumOf(draft: GenerationDraft, hash: HashPort): Promise<string> {
  const digest = await hash.sha256(encoder.encode(canonicalJson(draft)));
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) {
    throw new CodecError('InvalidHash');
  }
  return digest;
}

export async function sealGeneration(draft: GenerationDraft, hash: HashPort): Promise<Generation> {
  assertDraftConsistency(draft);
  const checksum = await checksumOf(draft, hash);
  return { ...draft, checksum };
}

/** 完整自含代文件字节：UTF-8 确定性 JSON，checksum 必须与内容一致。 */
export async function encodeGeneration(generation: Generation, hash: HashPort): Promise<Uint8Array> {
  const { checksum, ...draft } = generation;
  const expected = await checksumOf(draft, hash);
  if (expected !== checksum) throw new CodecError('ChecksumMismatch');
  return encoder.encode(canonicalJson(generation));
}

export type DecodeOutcome =
  | { status: 'ok'; generation: Generation }
  | { status: 'legacy'; raw: unknown; workId: string | null }
  | { status: 'newer'; workId: string | null }
  | { status: 'corrupt'; reason: string };

function legacyWorkId(raw: unknown): string | null {
  if (!isPlainObject(raw)) return null;
  const id = raw.workId ?? raw.id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/**
 * 解码与完整性/语义校验。较新 schema/catalog 在 checksum 之前识别并返回 newer，
 * 从而保护未知新格式；v0 只交给 migration.ts，不在 codec 内静默解释。
 */
export async function decodeGeneration(bytes: Uint8Array, hash: HashPort): Promise<DecodeOutcome> {
  let raw: unknown;
  try {
    raw = JSON.parse(decoder.decode(bytes));
  } catch {
    return { status: 'corrupt', reason: 'InvalidJson' };
  }
  if (!isPlainObject(raw)) return { status: 'corrupt', reason: 'InvalidGenerationRecord' };

  const schemaVersion = raw.schemaVersion;
  const catalogVersion = raw.catalogVersion;
  if (typeof schemaVersion === 'number' && Number.isInteger(schemaVersion)) {
    if (schemaVersion > SUPPORTED_SCHEMA_VERSION) {
      return { status: 'newer', workId: legacyWorkId(raw) };
    }
  }
  if (typeof catalogVersion === 'number' && Number.isInteger(catalogVersion)) {
    if (catalogVersion > CATALOG_VERSION) {
      return { status: 'newer', workId: legacyWorkId(raw) };
    }
  }
  if (typeof schemaVersion === 'number' && Number.isInteger(schemaVersion) && schemaVersion === 0) {
    return { status: 'legacy', raw, workId: legacyWorkId(raw) };
  }
  if (schemaVersion === undefined) {
    // 明确的 v0 测试/早期格式没有 schemaVersion，但有 blocks 与稳定身份。
    const looksLegacy =
      Array.isArray(raw.blocks) &&
      (typeof raw.id === 'string' || typeof raw.workId === 'string');
    if (looksLegacy) return { status: 'legacy', raw, workId: legacyWorkId(raw) };
    return { status: 'corrupt', reason: 'MissingSchemaVersion' };
  }
  if (schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    return { status: 'corrupt', reason: 'UnsupportedSchema' };
  }
  if (catalogVersion !== CATALOG_VERSION) {
    return { status: 'corrupt', reason: 'UnsupportedCatalog' };
  }
  const workId = raw.workId;
  const storageSeq = raw.storageSeq;
  const workRev = raw.workRev;
  const prefsSeq = raw.prefsSeq;
  if (typeof workId !== 'string' || workId.length === 0) {
    return { status: 'corrupt', reason: 'InvalidWorkId' };
  }
  if (!isPositiveInteger(storageSeq)) return { status: 'corrupt', reason: 'InvalidStorageSeq' };
  if (!isNonNegativeInteger(workRev)) return { status: 'corrupt', reason: 'InvalidWorkRev' };
  if (!isNonNegativeInteger(prefsSeq)) return { status: 'corrupt', reason: 'InvalidPrefsSeq' };
  if (typeof raw.checksum !== 'string') return { status: 'corrupt', reason: 'MissingChecksum' };

  const draft: GenerationDraft = {
    schemaVersion: SUPPORTED_SCHEMA_VERSION,
    catalogVersion: CATALOG_VERSION,
    workId,
    storageSeq,
    workRev,
    prefsSeq,
    payload: raw.payload as SaveSnapshot,
  };
  let expected: string;
  try {
    expected = await checksumOf(draft, hash);
  } catch {
    return { status: 'corrupt', reason: 'InvalidChecksumPayload' };
  }
  if (expected !== raw.checksum) return { status: 'corrupt', reason: 'ChecksumMismatch' };

  try {
    assertDraftConsistency(draft);
  } catch (error) {
    return { status: 'corrupt', reason: error instanceof CodecError ? error.reason : 'InvalidGeneration' };
  }
  const generation: Generation = { ...draft, checksum: raw.checksum };
  return { status: 'ok', generation };
}
