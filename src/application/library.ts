import { CATALOG_VERSION } from '../domain/catalog.js';
import type { Clock, ResumePrefs, WorkDocument } from '../domain/types.js';
import type { LoadResult, LoadStatus, Repository } from '../ports/repository.js';
import { DEFAULT_RESUME_PREFS } from '../ports/repository.js';
import type { Lease, OpenWorkState, Session } from '../ports/session.js';
import type { Autosave } from './autosave.js';
import type { Works } from './works.js';

const DEFAULT_BOARD = { width: 32, depth: 32, height: 16, capacity: 300 } as const;
const UNREADABLE_NAME = '无法读取的作品';

/** 缩略图是可重建缓存；删除后迟到结果不得复活卡片。 */
export interface ThumbnailPort {
  put(workId: string, workRev: number, bytes?: unknown): void | Promise<void>;
  removeWork(workId: string): void | Promise<void>;
}

export type LibraryOptions = Readonly<{
  works: Works;
  autosave: Autosave;
  repository: Repository;
  clock: Clock;
  session?: Session;
  newId?: () => string;
  thumbnails?: ThumbnailPort;
}>;

export type LibraryEntry = Readonly<{
  workId: string;
  name: string;
  status: LoadStatus;
  workRev: number | null;
}>;

export type CreateOutcome =
  | { status: 'created'; state: OpenWorkState }
  | { status: 'failed'; reason: string };

export type OpenOutcome =
  | { status: 'ok' | 'fallback'; state: OpenWorkState }
  | { status: 'newer' | 'corrupt' | 'deleted' | 'missing' | 'delete-marker-error'; workId: string };

export type DeleteOutcome =
  | { status: 'deleted'; workId: string }
  | { status: 'failed'; workId: string; reason: string }
  | { status: 'busy'; workId: string };

function fallbackUuid(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  const template = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx';
  return template.replace(/[xy]/g, (token) => {
    const value = Math.floor(Math.random() * 16);
    const digit = token === 'x' ? value : (value & 0x3) | 0x8;
    return digit.toString(16);
  });
}

function sanitizePrefs(prefs: ResumePrefs, document: WorkDocument): ResumePrefs {
  if (prefs.selectedBlockId === null) return prefs;
  if (document.blocks.some((block) => block.blockId === prefs.selectedBlockId)) return prefs;
  return { ...prefs, selectedBlockId: null };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 作品列表/新建/打开/删除协调。删除前只由调用方展示确认；deleteConfirmed 才进入
 * 与保存共用的原生作品锁，删除标记提交成功是逻辑删除的线性化点。
 */
export class Library {
  private readonly works: Works;
  private readonly autosave: Autosave;
  private readonly repository: Repository;
  private readonly clock: Clock;
  private readonly session: Session | undefined;
  private readonly newId: () => string;
  private readonly thumbnails: ThumbnailPort | undefined;
  private readonly createdIds = new Set<string>();
  private readonly deletedIds = new Set<string>();
  private readonly deleting = new Set<string>();

  constructor(options: LibraryOptions) {
    this.works = options.works;
    this.autosave = options.autosave;
    this.repository = options.repository;
    this.clock = options.clock;
    this.session = options.session;
    this.newId = options.newId ?? fallbackUuid;
    this.thumbnails = options.thumbnails;
  }

  /** 从正式作品目录扫描重建列表；异常状态保留占位，已删除作品不出现。 */
  async list(): Promise<readonly LibraryEntry[]> {
    const listed = await this.repository.list();
    const entries: LibraryEntry[] = [];
    for (const work of listed) {
      if (this.deletedIds.has(work.workId)) continue;
      if (work.status === 'deleted' || work.status === 'missing') continue;
      const readable = work.status === 'ok' || work.status === 'fallback';
      entries.push({
        workId: work.workId,
        name: readable && work.name.length > 0 ? work.name : UNREADABLE_NAME,
        status: work.status,
        workRev: null,
      });
    }
    return entries;
  }

  /** 新建：生成不复用 ID/默认名/空文档，可靠提交初始代后才加入作品中心。 */
  async create(): Promise<CreateOutcome> {
    const lease = this.lease();
    if (!lease) return { status: 'failed', reason: 'NoLease' };
    let workId: string;
    try {
      workId = await this.allocateWorkId();
    } catch (error) {
      return { status: 'failed', reason: errorMessage(error) };
    }
    const now = new Date(this.clock.now()).toISOString();
    const document: WorkDocument = {
      workId,
      name: '新作品',
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
      catalogVersion: CATALOG_VERSION,
      anchorConvention: 'first-cell-center-v1',
      board: DEFAULT_BOARD,
      workRev: 0,
      blocks: [],
    };
    const resumePrefs = DEFAULT_RESUME_PREFS;
    try {
      await this.repository.commit(lease, { document, resumePrefs, prefsSeq: 0 }, `create-${workId}`);
    } catch (error) {
      return { status: 'failed', reason: errorMessage(error) };
    }
    this.createdIds.add(workId);
    const state = this.works.restore(workId, resumePrefs, 0, document);
    return { status: 'created', state };
  }

  /**
   * 打开作品：已打开返回内存权威；首次从可靠代恢复文档+偏好，历史为空。
   * newer/corrupt/deleted/delete-marker-error 保留占位，不降级成空作品。
   */
  async open(workId: string): Promise<OpenOutcome> {
    if (this.works.isOpen(workId)) {
      return { status: 'ok', state: this.works.state(workId) };
    }
    const result: LoadResult = await this.repository.load(workId);
    if (result.status === 'ok' || result.status === 'fallback') {
      const { document, resumePrefs, prefsSeq } = result.generation.payload;
      const state = this.works.restore(workId, sanitizePrefs(resumePrefs, document), prefsSeq, document);
      this.autosave.markSaved(workId, document.workRev, prefsSeq);
      return { status: result.status, state };
    }
    return { status: result.status, workId };
  }

  /**
   * 删除确认：禁止新保存并结清旧写 → 可靠提交删除标记（线性化点）→ 清作品
   * 内存/历史/检查点/待存/缩略图。失败解除阻止并保留卡片与历史。
   */
  async deleteConfirmed(workId: string, requestId: string): Promise<DeleteOutcome> {
    if (this.deleting.has(workId)) return { status: 'busy', workId };
    const lease = this.lease();
    if (!lease) return { status: 'failed', workId, reason: 'NoLease' };
    this.deleting.add(workId);
    await this.autosave.suspend(workId);
    try {
      await this.repository.delete(lease, workId, requestId);
    } catch (error) {
      this.deleting.delete(workId);
      this.autosave.resume(workId);
      return { status: 'failed', workId, reason: errorMessage(error) };
    }

    this.deletedIds.add(workId);
    this.createdIds.delete(workId);
    this.autosave.forget(workId);
    this.works.close(workId);
    if (this.session?.dropWork) {
      try {
        this.session.dropWork(lease, workId);
      } catch {
        // 逻辑删除已线性化；清检查点失败不得再打开旧作品。
      }
    }
    if (this.thumbnails) {
      try {
        await this.thumbnails.removeWork(workId);
      } catch {
        // 缩略图是可重建缓存。
      }
    }
    this.deleting.delete(workId);
    return { status: 'deleted', workId };
  }

  /** 缩略图完成回调：作品已删除或未打开时忽略，绝不复活卡片。 */
  async thumbnailReady(workId: string, workRev: number, bytes?: unknown): Promise<boolean> {
    if (this.deletedIds.has(workId) || !this.works.isOpen(workId)) return false;
    if (this.thumbnails) await this.thumbnails.put(workId, workRev, bytes);
    return true;
  }

  private lease(): Lease | null {
    return this.works.currentLease();
  }

  private async allocateWorkId(): Promise<string> {
    const listed = await this.repository.list();
    const taken = new Set(listed.map((entry) => entry.workId));
    for (const id of this.createdIds) taken.add(id);
    for (let attempt = 0; attempt < 16; attempt += 1) {
      const candidate = this.newId();
      if (candidate.length === 0) continue;
      if (this.deletedIds.has(candidate)) continue;
      if (taken.has(candidate)) continue;
      if (this.works.isOpen(candidate)) continue;
      return candidate;
    }
    throw new Error('WorkIdExhausted');
  }
}
