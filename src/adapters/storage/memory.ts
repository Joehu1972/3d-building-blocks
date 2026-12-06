import { CATALOG_VERSION } from '../../domain/catalog.js';
import { SUPPORTED_SCHEMA_VERSION } from '../../domain/validate.js';
import type {
  CommitReceipt,
  Generation,
  LoadResult,
  Repository,
  SaveSnapshot,
  WorkListing,
} from '../../ports/repository.js';
import type { Lease } from '../../ports/session.js';

/**
 * 内存 Repository：H5/测试与无原生存储适配时的显式降级实现。
 *
 * 只保证“应用组装层能把 Works/Autosave/Library 跑起来”，不代表可靠落盘，
 * 也不冒充 Android 双代文件存储。UI 必须显示内存/降级状态；刷新即丢失。
 */
export type MemoryRepositoryOptions = Readonly<{
  leaseAuthority: () => Lease | null;
}>;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class MemoryRepository implements Repository {
  private readonly leaseAuthority: MemoryRepositoryOptions['leaseAuthority'];
  private readonly works = new Map<string, Generation>();
  private readonly deleted = new Set<string>();
  private seq = 0;

  constructor(options: MemoryRepositoryOptions) {
    this.leaseAuthority = options.leaseAuthority;
  }

  async load(workId: string): Promise<LoadResult> {
    if (this.deleted.has(workId)) return { status: 'deleted', workId };
    const generation = this.works.get(workId);
    if (!generation) return { status: 'missing', workId };
    return { status: 'ok', generation: clone(generation) };
  }

  async commit(lease: Lease, snapshot: SaveSnapshot, saveId: string): Promise<CommitReceipt> {
    this.assertLease(lease);
    const workId = snapshot.document.workId;
    if (this.deleted.has(workId)) throw new Error('Deleted');

    const highest = this.works.get(workId);
    if (highest) {
      if (snapshot.document.workRev < highest.workRev) throw new Error('StaleWorkRev');
      if (snapshot.prefsSeq < highest.prefsSeq) throw new Error('StalePrefsSeq');
    }

    this.seq += 1;
    const generation: Generation = {
      schemaVersion: SUPPORTED_SCHEMA_VERSION,
      catalogVersion: CATALOG_VERSION,
      workId,
      storageSeq: (highest?.storageSeq ?? 0) + 1,
      workRev: snapshot.document.workRev,
      prefsSeq: snapshot.prefsSeq,
      payload: clone(snapshot),
      checksum: 'memory',
    };
    this.works.set(workId, generation);
    return {
      workId,
      saveId,
      processSessionId: lease.processSessionId,
      authorityEpoch: lease.authorityEpoch,
      storageSeq: generation.storageSeq,
      workRev: generation.workRev,
      prefsSeq: generation.prefsSeq,
    };
  }

  async delete(lease: Lease, workId: string, _requestId: string): Promise<void> {
    this.assertLease(lease);
    this.deleted.add(workId);
    this.works.delete(workId);
  }

  async list(): Promise<readonly WorkListing[]> {
    const entries: WorkListing[] = [];
    for (const [workId, generation] of this.works) {
      if (this.deleted.has(workId)) continue;
      entries.push({ workId, status: 'ok', name: generation.payload.document.name });
    }
    entries.sort((left, right) => left.workId.localeCompare(right.workId));
    return entries;
  }

  private assertLease(lease: Lease): void {
    const authority = this.leaseAuthority();
    if (
      !authority ||
      lease.processSessionId !== authority.processSessionId ||
      lease.authorityEpoch !== authority.authorityEpoch
    ) {
      throw new Error('StaleSession');
    }
  }
}
