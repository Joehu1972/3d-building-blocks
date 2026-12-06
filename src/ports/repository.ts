import type { ResumePrefs, WorkDocument } from '../domain/types.js';
import type { Lease } from './session.js';

/**
 * 正式磁盘协议（T10）：双代文件自含元信息与 payload，历史/触点/候选/临时状态
 * 绝不能进入 payload。时间戳不参与“最新代”选择，storageSeq 才是选择依据。
 */
export type SaveSnapshot = Readonly<{
  document: WorkDocument;
  resumePrefs: ResumePrefs;
  prefsSeq: number;
}>;

export type Generation = Readonly<{
  schemaVersion: number;
  catalogVersion: number;
  workId: string;
  storageSeq: number;
  workRev: number;
  prefsSeq: number;
  payload: SaveSnapshot;
  checksum: string;
}>;

/** 校验和覆盖除 checksum 外的全部元信息与 payload；只用于完整性，不是防篡改系统。 */
export type GenerationDraft = Omit<Generation, 'checksum'>;

export type CommitReceipt = Readonly<{
  workId: string;
  saveId: string;
  processSessionId: string;
  authorityEpoch: number;
  storageSeq: number;
  workRev: number;
  prefsSeq: number;
}>;

/** 删除标记是逻辑删除的线性化点：携带作品/请求/代次与完整性校验。 */
export type DeletedMarker = Readonly<{
  workId: string;
  requestId: string;
  deleteSeq: number;
  checksum: string;
}>;

export type LoadStatus =
  | 'ok'
  | 'fallback'
  | 'newer'
  | 'corrupt'
  | 'deleted'
  | 'missing'
  | 'delete-marker-error';

export type LoadResult =
  | { status: 'ok' | 'fallback'; generation: Generation }
  | { status: 'newer' | 'corrupt' | 'deleted' | 'missing' | 'delete-marker-error'; workId: string };

export type WorkListing = Readonly<{
  workId: string;
  status: LoadStatus;
  name: string;
}>;

export interface Repository {
  load(workId: string): Promise<LoadResult>;
  commit(lease: Lease, snapshot: SaveSnapshot, saveId: string): Promise<CommitReceipt>;
  delete(lease: Lease, workId: string, requestId: string): Promise<void>;
  list(): Promise<readonly WorkListing[]>;
}

/** 摘要注入接口：Node 测试用 crypto，Android 用已取证的原生摘要能力。 */
export interface HashPort {
  sha256(bytes: Uint8Array): Promise<string>;
}

export interface FileHandle {
  readonly path: string;
}

/**
 * 提交协议涉及的文件阶段。故障注入测试按阶段制造失败，
 * 任何阶段失败都必须保留最新好代且不产生保存成功凭据。
 */
export type StoragePhase =
  | 'create'
  | 'write'
  | 'close'
  | 'fsync'
  | 'readback'
  | 'replace'
  | 'dirsync'
  | 'receipt'
  | 'cache';

/**
 * 私有目录文件端口。实现必须提供同目录原子替换与目录元数据同步；
 * Node 参考实现见 tests/helpers/fakes.mjs，Android 实现见 UTS 插件。
 */
export interface FilePort {
  exists(path: string): Promise<boolean>;
  /** 返回 dirPath 的直接子项名称；目录不存在时返回空数组。 */
  list(dirPath: string): Promise<readonly string[]>;
  create(path: string): Promise<FileHandle>;
  write(handle: FileHandle, bytes: Uint8Array): Promise<void>;
  /** 文件内容 fsync（必须在 close 前调用）。 */
  fsync(handle: FileHandle): Promise<void>;
  close(handle: FileHandle): Promise<void>;
  readback(path: string): Promise<Uint8Array>;
  /** 同目录原子替换；失败必须抛错。 */
  replace(tempPath: string, targetPath: string): Promise<void>;
  /** 目录元数据同步；失败必须抛错。 */
  syncDir(dirPath: string): Promise<void>;
  remove(path: string): Promise<void>;
  removeDir?(dirPath: string): Promise<void>;
  /** 可选：记录可靠提交凭据（故障注入/证据核对）；失败按提交失败处理。 */
  recordReceipt?(receipt: CommitReceipt): Promise<void>;
  /** 可选：可重建缓存写入；失败不得使已可靠提交的保存失效。 */
  writeCache?(key: string, bytes: Uint8Array): Promise<void>;
}

/** 当前原生进程的租约权威；旧 processSessionId/authorityEpoch 的提交必须拒绝。 */
export type LeaseAuthority = Readonly<{
  processSessionId: string;
  authorityEpoch: number;
}>;

export const STORAGE_ROOT = 'block-island';
export const WORK_SLOT_A = 'generation-a.json';
export const WORK_SLOT_B = 'generation-b.json';
export const DELETE_MARKER = 'deleted.marker';
export const CATALOG_INDEX_CACHE = 'catalog-index.json';
export const THUMBNAIL_DIR = 'thumbnails';
export const WORKS_DIR = `${STORAGE_ROOT}/works`;

export type Slot = 'a' | 'b';

export function workDirectory(workId: string): string {
  return `${WORKS_DIR}/${workId}`;
}

export function generationPath(workId: string, slot: Slot): string {
  return `${workDirectory(workId)}/${slot === 'a' ? WORK_SLOT_A : WORK_SLOT_B}`;
}

export function deleteMarkerPath(workId: string): string {
  return `${workDirectory(workId)}/${DELETE_MARKER}`;
}

export function thumbnailKey(workId: string, workRev: number): string {
  return `${workId}-${workRev}`;
}

/** 保存快照的默认继续偏好；与作品中心默认值一致，供迁移与新建作品使用。 */
export const DEFAULT_RESUME_PREFS: ResumePrefs = {
  camera: { target: [16, 0, 16], azimuth: 0.8, elevation: 0.6, distance: 40 },
  material: { typeId: 'brick-1x1', colorId: 'cream', rotationQuarterTurns: 0 },
  mode: 'place',
  selectedBlockId: null,
  tray: { category: 'bricks', page: 0 },
};
