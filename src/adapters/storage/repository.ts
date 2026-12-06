import { CATALOG_VERSION } from '../../domain/catalog.js';
import { SUPPORTED_SCHEMA_VERSION } from '../../domain/validate.js';
import type {
  CommitReceipt,
  DeletedMarker,
  DurableCommitPort,
  DurableWriteResult,
  FilePort,
  FileReaderPort,
  Generation,
  LoadResult,
  Repository,
  SaveSnapshot,
  WorkListing,
} from '../../ports/repository.js';
import {
  CATALOG_INDEX_CACHE,
  DEFAULT_RESUME_PREFS,
  DELETE_MARKER,
  STORAGE_ROOT,
  WORK_SLOT_A,
  WORK_SLOT_B,
  WORKS_DIR,
  deleteMarkerPath,
  generationPath,
  workDirectory,
} from '../../ports/repository.js';
import type { HashPort, LeaseAuthority, Slot } from '../../ports/repository.js';
import type { Lease } from '../../ports/session.js';
import { canonicalJson, decodeGeneration, encodeGeneration, sealGeneration } from './codec.js';
import { migrateGeneration } from './migration.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export class StorageError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'StorageError';
    this.code = code;
  }
}

/** 租约权威：可用固定对象（Node 契约测试）或读取当前租约的函数（生产装配）。 */
export type AuthoritySource = LeaseAuthority | (() => LeaseAuthority | null);

export type StorageRepositoryOptions = Readonly<{
  /** 只读/清理端口；未提供 durable 时必须同时具备写入原语（FilePort）。 */
  files: FileReaderPort;
  hash: HashPort;
  authority: AuthoritySource;
  /**
   * 原生可靠提交端口（Android UTS `storageCommitGeneration`/`storageCommitDeleteMarker`）。
   * 提供时提交/删除走整段原子原语，`files` 只需读/删能力；不提供时走本文件的 FilePort 协议。
   */
  durable?: DurableCommitPort;
}>;

type SlotState = Readonly<{
  slot: Slot;
  path: string;
  state: 'missing' | 'ok' | 'newer' | 'corrupt';
  generation: Generation | null;
}>;

type MarkerState =
  | { state: 'missing' }
  | { state: 'valid'; marker: DeletedMarker }
  | { state: 'error' };

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false;
  return true;
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/**
 * 私有双代参考实现（Node 契约测试与逻辑侧装配使用）。
 * - 每作品串行：同一作品只有一个提交/删除事务；
 * - 分配 storageSeq、写全新临时文件、fsync/close、读回校验、替换较旧/无效槽、目录同步、
 *   确认新代可读后才返回 receipt；最新好代全程保留；
 * - Android 由 UTS 插件在作品锁内执行同样的“临时文件→同步→读回→替换→目录同步”，
 *   经 `durable` 端口接入，槽位选择/编码校验/删除墓碑仍由本文件唯一裁决；
 * - 缓存更新失败不否定可靠提交；删除标记是线性化点，之后提交/读取不再复活作品。
 */
export class StorageRepository implements Repository {
  private readonly files: FileReaderPort;
  private readonly hash: HashPort;
  private readonly authority: AuthoritySource;
  private readonly durable: DurableCommitPort | null;
  private readonly locks = new Map<string, Promise<void>>();
  private readonly tombstones = new Set<string>();
  private cacheSeq = 0;

  constructor(options: StorageRepositoryOptions) {
    this.files = options.files;
    this.hash = options.hash;
    this.authority = options.authority;
    this.durable = options.durable ?? null;
  }

  async load(workId: string): Promise<LoadResult> {
    if (this.tombstones.has(workId)) return { status: 'deleted', workId };
    const marker = await this.readMarker(workId);
    if (marker.state === 'valid') return { status: 'deleted', workId };
    if (marker.state === 'error') return { status: 'delete-marker-error', workId };

    const slots = await this.readSlots(workId);
    if (slots.some((slot) => slot.state === 'newer')) return { status: 'newer', workId };
    const valid = slots
      .filter((slot) => slot.state === 'ok' && slot.generation !== null)
      .map((slot) => slot.generation as Generation);
    if (valid.length > 0) {
      const newest = valid.reduce((best, next) => (next.storageSeq > best.storageSeq ? next : best));
      const hasCorrupt = slots.some((slot) => slot.state === 'corrupt');
      return { status: hasCorrupt ? 'fallback' : 'ok', generation: newest };
    }
    if (slots.some((slot) => slot.state === 'corrupt')) return { status: 'corrupt', workId };
    return { status: 'missing', workId };
  }

  async commit(lease: Lease, snapshot: SaveSnapshot, saveId: string): Promise<CommitReceipt> {
    const workId = snapshot.document.workId;
    this.assertLease(lease);
    return this.exclusive(workId, async () => {
      this.assertLease(lease);
      if (this.tombstones.has(workId)) throw new StorageError('Deleted');
      const marker = await this.readMarker(workId);
      if (marker.state === 'valid') throw new StorageError('Deleted');
      if (marker.state === 'error') throw new StorageError('DeleteMarkerError');

      const slots = await this.readSlots(workId);
      if (slots.some((slot) => slot.state === 'newer')) throw new StorageError('NewerFormat');
      const valid = slots
        .filter((slot) => slot.state === 'ok' && slot.generation !== null)
        .map((slot) => slot.generation as Generation);
      if (valid.length === 0 && slots.some((slot) => slot.state === 'corrupt')) {
        // 两代都不可读时不自动用新快照覆盖原字节；需要显式恢复/另建。
        throw new StorageError('CorruptGeneration');
      }
      const highest = valid.length
        ? valid.reduce((best, next) => (next.storageSeq > best.storageSeq ? next : best))
        : null;
      if (highest !== null) {
        if (snapshot.document.workRev < highest.workRev) throw new StorageError('StaleWorkRev');
        if (snapshot.prefsSeq < highest.prefsSeq) throw new StorageError('StalePrefsSeq');
      }

      const storageSeq = (highest?.storageSeq ?? 0) + 1;
      const generation = await sealGeneration(
        {
          schemaVersion: SUPPORTED_SCHEMA_VERSION,
          catalogVersion: CATALOG_VERSION,
          workId,
          storageSeq,
          workRev: snapshot.document.workRev,
          prefsSeq: snapshot.prefsSeq,
          payload: snapshot,
        },
        this.hash
      );
      const bytes = await encodeGeneration(generation, this.hash);
      const target = this.chooseTargetSlot(slots);
      const targetPath = generationPath(workId, target);
      const tempPath = `${workDirectory(workId)}/pending-${saveId}.tmp`;

      try {
        if (this.durable) {
          const expectedSha256 = await this.hash.sha256(bytes);
          await this.durableCommit(() =>
            this.durable!.commitGeneration(lease, {
              workId,
              saveId,
              tempPath,
              targetPath,
              payload: decoder.decode(bytes),
              expectedSha256,
            })
          );
        } else {
          const files = this.requireWritable();
          await this.writeVerified(files, tempPath, bytes);
          await files.replace(tempPath, targetPath);
          await files.syncDir(workDirectory(workId));
        }
        const confirmed = await this.readSlot(workId, target);
        if (confirmed.state !== 'ok' || confirmed.generation === null) {
          throw new StorageError('ConfirmFailed');
        }
        if (
          confirmed.generation.storageSeq !== storageSeq ||
          confirmed.generation.workRev !== snapshot.document.workRev ||
          confirmed.generation.prefsSeq !== snapshot.prefsSeq
        ) {
          throw new StorageError('ConfirmMismatch');
        }
      } catch (error) {
        await this.files.remove(tempPath).catch(() => undefined);
        throw error;
      }

      const receipt: CommitReceipt = {
        workId,
        saveId,
        processSessionId: lease.processSessionId,
        authorityEpoch: lease.authorityEpoch,
        storageSeq,
        workRev: snapshot.document.workRev,
        prefsSeq: snapshot.prefsSeq,
      };
      // 凭据记录失败按提交失败处理；缓存失败不影响可靠提交。
      if (this.files.recordReceipt) await this.files.recordReceipt(receipt);
      await this.updateCache(workId, generation);
      return receipt;
    });
  }

  async delete(lease: Lease, workId: string, requestId: string): Promise<void> {
    this.assertLease(lease);
    await this.exclusive(workId, async () => {
      this.assertLease(lease);
      const marker = await this.readMarker(workId);
      if (marker.state === 'valid') return;

      const deleteSeq = 1;
      const draft = { workId, requestId, deleteSeq };
      const checksum = await this.hash.sha256(encoder.encode(canonicalJson(draft)));
      const bytes = encoder.encode(canonicalJson({ ...draft, checksum }));
      const tempPath = `${workDirectory(workId)}/pending-delete-${requestId}.tmp`;
      const markerPath = deleteMarkerPath(workId);

      try {
        if (this.durable) {
          const expectedSha256 = await this.hash.sha256(bytes);
          await this.durableCommit(() =>
            this.durable!.commitDeleteMarker(lease, {
              workId,
              requestId,
              tempPath,
              markerPath,
              payload: decoder.decode(bytes),
              expectedSha256,
            })
          );
        } else {
          const files = this.requireWritable();
          await this.writeVerified(files, tempPath, bytes);
          await files.replace(tempPath, markerPath);
          await files.syncDir(workDirectory(workId));
        }
        const confirmed = await this.readMarker(workId);
        if (confirmed.state !== 'valid' || confirmed.marker.requestId !== requestId) {
          throw new StorageError('DeleteConfirmFailed');
        }
      } catch (error) {
        await this.files.remove(tempPath).catch(() => undefined);
        throw error;
      }

      // 线性化点已过：之后本进程内的读取/提交都按 deleted 处理并禁止复活。
      this.tombstones.add(workId);
      await this.reclaim(workId);
    });
  }

  async list(): Promise<readonly WorkListing[]> {
    let names: readonly string[];
    try {
      names = await this.files.list(WORKS_DIR);
    } catch {
      names = [];
    }
    const entries: WorkListing[] = [];
    for (const workId of names) {
      if (this.tombstones.has(workId)) continue;
      const result = await this.load(workId);
      if (result.status === 'deleted' || result.status === 'missing') continue;
      const name =
        result.status === 'ok' || result.status === 'fallback'
          ? result.generation.payload.document.name
          : '无法读取的作品';
      entries.push({ workId, status: result.status, name });
    }
    entries.sort((left, right) => left.workId.localeCompare(right.workId));
    await this.writeIndexCache(entries);
    return entries;
  }

  private assertLease(lease: Lease): void {
    const authority = this.currentAuthority();
    if (!authority) throw new StorageError('StaleSession');
    if (lease.processSessionId !== authority.processSessionId) {
      throw new StorageError('StaleSession');
    }
    if (lease.authorityEpoch !== authority.authorityEpoch) {
      throw new StorageError('StaleSession');
    }
  }

  private currentAuthority(): LeaseAuthority | null {
    return typeof this.authority === 'function' ? this.authority() : this.authority;
  }

  /** 未提供原生原子提交端口时，必须能对正式槽逐文件写入。 */
  private requireWritable(): FilePort {
    const files = this.files as Partial<FilePort>;
    if (
      typeof files.create !== 'function' ||
      typeof files.write !== 'function' ||
      typeof files.fsync !== 'function' ||
      typeof files.close !== 'function' ||
      typeof files.replace !== 'function' ||
      typeof files.syncDir !== 'function'
    ) {
      throw new StorageError('FileWriterMissing');
    }
    return this.files as FilePort;
  }

  private async durableCommit(commit: () => Promise<DurableWriteResult>): Promise<void> {
    const result = await commit();
    if (result.synced !== true || result.replaced !== true) {
      // 原生侧只能返回“已同步且已替换”；否则按提交失败处理，绝不标记已保存。
      throw new StorageError('UnverifiedNativeCommit');
    }
  }

  /** 按作品串行的事务队列；失败不会阻塞后续事务。 */
  private exclusive<T>(workId: string, action: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(workId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.locks.set(workId, tail);
    return previous
      .catch(() => undefined)
      .then(action)
      .finally(() => {
        release();
        if (this.locks.get(workId) === tail) this.locks.delete(workId);
      });
  }

  private chooseTargetSlot(slots: readonly SlotState[]): Slot {
    const slotA = slots.find((slot) => slot.slot === 'a');
    const slotB = slots.find((slot) => slot.slot === 'b');
    if (!slotA || !slotB) return 'a';
    if (slotA.state !== 'ok' && slotB.state !== 'ok') return 'a';
    if (slotA.state === 'ok' && slotB.state !== 'ok') return 'b';
    if (slotB.state === 'ok' && slotA.state !== 'ok') return 'a';
    const seqA = slotA.generation?.storageSeq ?? 0;
    const seqB = slotB.generation?.storageSeq ?? 0;
    return seqA <= seqB ? 'a' : 'b';
  }

  private async readSlots(workId: string): Promise<readonly SlotState[]> {
    return Promise.all([this.readSlot(workId, 'a'), this.readSlot(workId, 'b')]);
  }

  private async readSlot(workId: string, slot: Slot): Promise<SlotState> {
    const path = generationPath(workId, slot);
    let bytes: Uint8Array;
    try {
      if (!(await this.files.exists(path))) return { slot, path, state: 'missing', generation: null };
      bytes = await this.files.readback(path);
    } catch {
      return { slot, path, state: 'corrupt', generation: null };
    }
    const decoded = await decodeGeneration(bytes, this.hash);
    if (decoded.status === 'ok') return { slot, path, state: 'ok', generation: decoded.generation };
    if (decoded.status === 'newer') return { slot, path, state: 'newer', generation: null };
    if (decoded.status === 'legacy') {
      const migrated = migrateGeneration(bytes, 0);
      if (migrated.status === 'migrated') {
        const generation: Generation = {
          schemaVersion: SUPPORTED_SCHEMA_VERSION,
          catalogVersion: CATALOG_VERSION,
          workId,
          storageSeq: 0,
          workRev: migrated.snapshot.document.workRev,
          prefsSeq: migrated.snapshot.prefsSeq,
          payload: migrated.snapshot,
          checksum: '',
        };
        return { slot, path, state: 'ok', generation };
      }
      if (migrated.status === 'newer') return { slot, path, state: 'newer', generation: null };
    }
    return { slot, path, state: 'corrupt', generation: null };
  }

  private async readMarker(workId: string): Promise<MarkerState> {
    const path = deleteMarkerPath(workId);
    let bytes: Uint8Array;
    try {
      if (!(await this.files.exists(path))) return { state: 'missing' };
      bytes = await this.files.readback(path);
    } catch {
      return { state: 'error' };
    }
    let raw: unknown;
    try {
      raw = JSON.parse(decoder.decode(bytes));
    } catch {
      return { state: 'error' };
    }
    if (!isJsonRecord(raw)) return { state: 'error' };
    const marker = raw as Partial<Record<keyof DeletedMarker, unknown>>;
    if (typeof marker.workId !== 'string' || marker.workId !== workId) return { state: 'error' };
    if (typeof marker.requestId !== 'string' || marker.requestId.length === 0) return { state: 'error' };
    if (!isPositiveInteger(marker.deleteSeq)) return { state: 'error' };
    if (typeof marker.checksum !== 'string') return { state: 'error' };
    const draft = { workId: marker.workId, requestId: marker.requestId, deleteSeq: marker.deleteSeq };
    const expected = await this.hash.sha256(encoder.encode(canonicalJson(draft)));
    if (expected !== marker.checksum) return { state: 'error' };
    return {
      state: 'valid',
      marker: { workId: marker.workId, requestId: marker.requestId, deleteSeq: marker.deleteSeq, checksum: marker.checksum },
    };
  }

  private async writeVerified(files: FilePort, path: string, bytes: Uint8Array): Promise<void> {
    const handle = await files.create(path);
    try {
      await files.write(handle, bytes);
      await files.fsync(handle);
    } finally {
      await files.close(handle);
    }
    const readBack = await files.readback(path);
    if (!bytesEqual(readBack, bytes)) throw new StorageError('ReadbackMismatch');
  }

  private async updateCache(workId: string, generation: Generation): Promise<void> {
    if (!this.files.writeCache) return;
    this.cacheSeq += 1;
    const path = `${workDirectory(workId)}/cache.json`;
    const payload = encoder.encode(
      canonicalJson({
        workId,
        workRev: generation.workRev,
        name: generation.payload.document.name,
        cacheSeq: this.cacheSeq,
      })
    );
    try {
      await this.files.writeCache(path, payload);
    } catch {
      // 缓存是可重建数据，失败不把已可靠保存的作品改成坏档。
    }
  }

  private async writeIndexCache(entries: readonly WorkListing[]): Promise<void> {
    if (!this.files.writeCache) return;
    try {
      await this.files.writeCache(
        `${STORAGE_ROOT}/${CATALOG_INDEX_CACHE}`,
        encoder.encode(canonicalJson(entries))
      );
    } catch {
      // 索引损坏时下次 list 仍从正式作品目录扫描重建。
    }
  }

  /** 回收先删两代/pending/缓存，最后删除标记与空目录；中途失败保留标记防止复活。 */
  private async reclaim(workId: string): Promise<void> {
    const directory = workDirectory(workId);
    try {
      await this.files.remove(generationPath(workId, 'a'));
      await this.files.remove(generationPath(workId, 'b'));
      const children = await this.files.list(directory);
      for (const child of children) {
        if (child.startsWith('pending-') || child === 'cache.json') {
          await this.files.remove(`${directory}/${child}`);
        }
      }
      await this.files.remove(deleteMarkerPath(workId));
      if (this.files.removeDir) await this.files.removeDir(directory);
    } catch {
      // 物理回收可重试；墓碑已让本进程不再接受该作品的写入。
    }
  }
}

export {
  CATALOG_INDEX_CACHE,
  DEFAULT_RESUME_PREFS,
  DELETE_MARKER,
  STORAGE_ROOT,
  WORK_SLOT_A,
  WORK_SLOT_B,
  WORKS_DIR,
  deleteMarkerPath,
  generationPath,
  workDirectory,
};
