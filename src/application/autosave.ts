import type { Clock } from '../domain/types.js';
import type { CommitReceipt, Repository, SaveSnapshot } from '../ports/repository.js';
import type { Lease, Session } from '../ports/session.js';
import type { WorkEvent, Works } from './works.js';

/** 合法编辑去抖 500ms；持续编辑最长 1s 必须请求一次最新权威状态。 */
export const AUTOSAVE_DEBOUNCE_MS = 500;
export const AUTOSAVE_MAX_WAIT_MS = 1000;

export type SaveStatus = 'saving' | 'saved' | 'unsaved';

export type SaveState = Readonly<{
  workId: string;
  pendingSince: number | null;
  lastRequestedAt: number | null;
  inFlight: boolean;
  queuedSnapshot: SaveSnapshot | null;
  savedWorkRev: number;
  savedPrefsSeq: number;
  status: SaveStatus;
}>;

export type AutosaveOptions = Readonly<{
  works: Works;
  repository: Repository;
  session: Session;
  clock: Clock;
}>;

type Waiter = Readonly<{
  workRev: number;
  prefsSeq: number;
  resolve: () => void;
  reject: (error: unknown) => void;
}>;

type InternalState = {
  workId: string;
  pendingSince: number | null;
  lastRequestedAt: number | null;
  inFlight: boolean;
  queuedSnapshot: SaveSnapshot | null;
  savedWorkRev: number;
  savedPrefsSeq: number;
  status: SaveStatus;
  debounceTimer: unknown;
  maxTimer: unknown;
  waiters: Waiter[];
};

type ActiveWrite = Readonly<{ workId: string; snapshot: SaveSnapshot; done: Promise<void> }>;

/**
 * 保存调度器：只把“当前作品中心采集的不可变快照”交给 Repository，并以可靠回执
 * 推进水位。排队、checkpoint 成功、旧回执或缩略图完成都不能标成已保存。
 * 同一作品只有一个 inFlight；不同作品经单一写入队列公平轮转。
 */
export class Autosave {
  private readonly works: Works;
  private readonly repository: Repository;
  private readonly session: Session;
  private readonly clock: Clock;
  private readonly states = new Map<string, InternalState>();
  private readonly queue: string[] = [];
  private readonly suspended = new Set<string>();
  private readonly deleted = new Set<string>();
  private readonly unsubscribe: () => void;
  private readonly statusListeners = new Set<(workId: string, status: SaveStatus) => void>();
  private readonly lastNotifiedStatus = new Map<string, SaveStatus>();
  private active: ActiveWrite | null = null;
  private saveSeq = 0;
  private disposed = false;

  constructor(options: AutosaveOptions) {
    this.works = options.works;
    this.repository = options.repository;
    this.session = options.session;
    this.clock = options.clock;
    this.unsubscribe = options.works.subscribe((event) => this.onWorkEvent(event));
  }

  /** 立即请求当前权威状态并等待该快照或更新快照被可靠提交。 */
  async flush(workId: string): Promise<void> {
    if (this.disposed) return;
    const state = this.ensure(workId);
    if (!this.works.isOpen(workId)) return;
    const current = this.works.snapshot(workId);
    const idle = !state.inFlight && this.active === null && !this.queue.includes(workId);
    if (idle && state.pendingSince === null && state.queuedSnapshot === null && this.covers(state, current)) {
      return;
    }
    this.clearTimers(state);
    state.pendingSince = null;
    const promise = new Promise<void>((resolve, reject) => {
      state.waiters.push({
        workRev: current.document.workRev,
        prefsSeq: current.prefsSeq,
        resolve,
        reject,
      });
    });
    this.request(workId);
    return promise;
  }

  /** 失败后重试当前权威状态；满盘恢复/用户点按重试使用。 */
  async retry(workId: string): Promise<void> {
    const state = this.ensure(workId);
    state.status = 'unsaved';
    this.emitStatus(workId);
    return this.flush(workId);
  }

  status(workId: string): SaveStatus {
    return this.states.get(workId)?.status ?? 'unsaved';
  }

  /** UI 保存状态订阅：只在 status 实际改变时通知，避免刷新时重复渲染。 */
  subscribeStatus(listener: (workId: string, status: SaveStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  /** 从可靠磁盘代打开后初始化水位，避免把“刚读出即已保存”显示成暂未保存。 */
  markSaved(workId: string, workRev: number, prefsSeq: number): void {
    const state = this.ensure(workId);
    state.savedWorkRev = Math.max(state.savedWorkRev, workRev);
    state.savedPrefsSeq = Math.max(state.savedPrefsSeq, prefsSeq);
    this.refresh(workId);
  }

  /** UI 只读视图，不暴露定时器/等待者等内部可变结构。 */
  saveState(workId: string): SaveState {
    const state = this.states.get(workId);
    if (!state) {
      return {
        workId,
        pendingSince: null,
        lastRequestedAt: null,
        inFlight: false,
        queuedSnapshot: null,
        savedWorkRev: 0,
        savedPrefsSeq: 0,
        status: 'unsaved',
      };
    }
    return {
      workId: state.workId,
      pendingSince: state.pendingSince,
      lastRequestedAt: state.lastRequestedAt,
      inFlight: state.inFlight,
      queuedSnapshot: state.queuedSnapshot,
      savedWorkRev: state.savedWorkRev,
      savedPrefsSeq: state.savedPrefsSeq,
      status: state.status,
    };
  }

  /** 删除协调：取消待保存、退出队列，并等待进行中的写入结清后返回。 */
  async suspend(workId: string): Promise<void> {
    this.suspended.add(workId);
    const state = this.states.get(workId);
    if (state) {
      this.clearTimers(state);
      state.pendingSince = null;
      state.queuedSnapshot = null;
      this.resolveWaiters(state.workId);
    }
    const index = this.queue.indexOf(workId);
    if (index >= 0) this.queue.splice(index, 1);
    if (this.active?.workId === workId) await this.active.done;
  }

  /** 删除失败解除临时阻止；作品内存与历史仍由调用方保留。 */
  resume(workId: string): void {
    this.suspended.delete(workId);
    const state = this.states.get(workId);
    if (state && state.status !== 'saved') {
      state.status = 'unsaved';
      this.emitStatus(workId);
    }
  }

  /** 删除成功后彻底丢弃该作品的排队、水位与迟到回执。 */
  forget(workId: string): void {
    const state = this.states.get(workId);
    if (state) {
      this.clearTimers(state);
      this.resolveWaiters(state.workId);
    }
    this.states.delete(workId);
    this.suspended.delete(workId);
    this.lastNotifiedStatus.delete(workId);
    this.deleted.add(workId);
    const index = this.queue.indexOf(workId);
    if (index >= 0) this.queue.splice(index, 1);
  }

  isSuspended(workId: string): boolean {
    return this.suspended.has(workId);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    for (const state of this.states.values()) {
      this.clearTimers(state);
      this.resolveWaiters(state.workId);
    }
    this.queue.length = 0;
  }

  private onWorkEvent(event: WorkEvent): void {
    if (this.disposed) return;
    const workId = event.kind === 'accepted' ? event.result.workId : event.workId;
    if (this.suspended.has(workId) || this.deleted.has(workId)) return;
    if (!this.works.isOpen(workId)) return;
    const state = this.ensure(workId);
    const now = this.clock.now();
    if (state.pendingSince === null) {
      state.pendingSince = now;
      state.maxTimer = this.clock.set(AUTOSAVE_MAX_WAIT_MS, () => this.onDue(workId));
    }
    if (state.debounceTimer !== null) this.clock.clear(state.debounceTimer);
    state.debounceTimer = this.clock.set(AUTOSAVE_DEBOUNCE_MS, () => this.onDue(workId));
    state.status = 'saving';
    this.emitStatus(workId);
  }

  private onDue(workId: string): void {
    if (this.disposed || this.suspended.has(workId) || this.deleted.has(workId)) return;
    const state = this.states.get(workId);
    if (!state || state.pendingSince === null) return;
    this.request(workId);
  }

  /** 采集最新权威快照；同作品正在写时合并为最新排队快照。 */
  private request(workId: string): void {
    if (this.disposed || this.suspended.has(workId) || this.deleted.has(workId)) return;
    if (!this.works.isOpen(workId)) return;
    const state = this.ensure(workId);
    this.clearTimers(state);
    state.pendingSince = null;
    const snapshot = this.works.snapshot(workId);
    state.lastRequestedAt = this.clock.now();

    if (this.active) {
      state.queuedSnapshot = snapshot;
      state.status = 'saving';
      if (this.active.workId !== workId && !this.queue.includes(workId)) this.queue.push(workId);
      return;
    }
    this.start(workId, snapshot);
  }

  private start(workId: string, snapshot: SaveSnapshot): void {
    const state = this.ensure(workId);
    state.inFlight = true;
    state.status = 'saving';
    state.queuedSnapshot = null;
    this.emitStatus(workId);
    let settle!: () => void;
    const done = new Promise<void>((resolve) => {
      settle = resolve;
    });
    this.active = { workId, snapshot, done };
    void this.run(workId, snapshot).finally(settle);
  }

  private async run(workId: string, snapshot: SaveSnapshot): Promise<void> {
    const state = this.states.get(workId);
    if (!state) {
      this.active = null;
      return;
    }
    const lease = this.currentLease();
    let progressed = false;
    if (!lease) {
      this.fail(workId, new Error('NoLease'));
    } else {
      try {
        const receipt = await this.repository.commit(
          lease,
          snapshot,
          `save-${workId}-${(this.saveSeq += 1)}`
        );
        progressed = this.applyReceipt(workId, lease, snapshot, receipt);
      } catch (error) {
        this.fail(workId, error);
      }
    }

    const current = this.states.get(workId);
    if (current) {
      current.inFlight = false;
      // 保存进行中再次 flush/请求可能把同一快照排进 queuedSnapshot；回执已覆盖
      // 它时必须清掉，否则 refresh 会误判仍有排队写入而永远停在“保存中”。
      if (current.queuedSnapshot !== null && this.covers(current, current.queuedSnapshot)) {
        current.queuedSnapshot = null;
      }
    }
    this.active = null;
    this.resolveWaiters(workId);
    this.drain();

    if (progressed && !this.coversNow(workId)) {
      // 旧回执只推进水位，必须继续请求最新状态。
      this.request(workId);
    } else {
      this.refresh(workId);
    }
  }

  /** 核对回执归属；只有覆盖已提交快照的合法回执才可让水位推进。 */
  private applyReceipt(
    workId: string,
    lease: Lease,
    snapshot: SaveSnapshot,
    receipt: CommitReceipt
  ): boolean {
    const state = this.states.get(workId);
    if (!state) return false;
    if (this.suspended.has(workId) || this.deleted.has(workId)) return false;
    if (receipt.workId !== workId) return false;
    if (receipt.processSessionId !== lease.processSessionId) return false;
    if (receipt.authorityEpoch !== lease.authorityEpoch) return false;
    if (!Number.isInteger(receipt.workRev) || receipt.workRev < 0) return false;
    if (!Number.isInteger(receipt.prefsSeq) || receipt.prefsSeq < 0) return false;

    state.savedWorkRev = Math.max(state.savedWorkRev, receipt.workRev);
    state.savedPrefsSeq = Math.max(state.savedPrefsSeq, receipt.prefsSeq);
    return receipt.workRev >= snapshot.document.workRev && receipt.prefsSeq >= snapshot.prefsSeq;
  }

  private fail(workId: string, error: unknown): void {
    const state = this.states.get(workId);
    if (!state) return;
    state.status = 'unsaved';
    state.queuedSnapshot = null;
    this.clearTimers(state);
    state.pendingSince = null;
    const index = this.queue.indexOf(workId);
    if (index >= 0) this.queue.splice(index, 1);
    this.emitStatus(workId);
    for (const waiter of state.waiters.splice(0)) waiter.reject(error);
  }

  /** 单一写入队列：不同作品 FIFO，出队时重新采集最新快照避免旧状态覆盖。 */
  private drain(): void {
    if (this.disposed || this.active) return;
    while (this.queue.length > 0) {
      const workId = this.queue.shift() as string;
      if (this.suspended.has(workId) || this.deleted.has(workId)) continue;
      if (!this.works.isOpen(workId)) continue;
      if (!this.currentLease()) break;
      const snapshot = this.works.snapshot(workId);
      this.start(workId, snapshot);
      return;
    }
  }

  private refresh(workId: string): void {
    const state = this.states.get(workId);
    if (!state || this.disposed) return;
    if (this.suspended.has(workId) || this.deleted.has(workId)) return;
    const busy =
      state.inFlight ||
      this.active?.workId === workId ||
      state.queuedSnapshot !== null ||
      state.pendingSince !== null ||
      this.queue.includes(workId);
    if (busy) {
      state.status = 'saving';
      this.emitStatus(workId);
      return;
    }
    if (this.coversNow(workId)) state.status = 'saved';
    else if (state.status !== 'unsaved') state.status = 'unsaved';
    this.emitStatus(workId);
  }

  private emitStatus(workId: string): void {
    const state = this.states.get(workId);
    if (!state) return;
    if (this.lastNotifiedStatus.get(workId) === state.status) return;
    this.lastNotifiedStatus.set(workId, state.status);
    for (const listener of [...this.statusListeners]) listener(workId, state.status);
  }

  private coversNow(workId: string): boolean {
    if (!this.works.isOpen(workId)) return false;
    const state = this.states.get(workId);
    if (!state) return false;
    const current = this.works.snapshot(workId);
    return state.savedWorkRev >= current.document.workRev && state.savedPrefsSeq >= current.prefsSeq;
  }

  private covers(state: InternalState, current: SaveSnapshot): boolean {
    return state.savedWorkRev >= current.document.workRev && state.savedPrefsSeq >= current.prefsSeq;
  }

  private resolveWaiters(workId: string): void {
    const state = this.states.get(workId);
    if (!state) return;
    const remaining: Waiter[] = [];
    for (const waiter of state.waiters) {
      if (state.savedWorkRev >= waiter.workRev && state.savedPrefsSeq >= waiter.prefsSeq) {
        waiter.resolve();
      } else {
        remaining.push(waiter);
      }
    }
    state.waiters = remaining;
  }

  private currentLease(): Lease | null {
    return this.session.currentLease?.() ?? this.works.currentLease();
  }

  private clearTimers(state: InternalState): void {
    if (state.debounceTimer !== null) {
      this.clock.clear(state.debounceTimer);
      state.debounceTimer = null;
    }
    if (state.maxTimer !== null) {
      this.clock.clear(state.maxTimer);
      state.maxTimer = null;
    }
  }

  private ensure(workId: string): InternalState {
    let state = this.states.get(workId);
    if (!state) {
      state = {
        workId,
        pendingSince: null,
        lastRequestedAt: null,
        inFlight: false,
        queuedSnapshot: null,
        savedWorkRev: 0,
        savedPrefsSeq: 0,
        status: 'unsaved',
        debounceTimer: null,
        maxTimer: null,
        waiters: [],
      };
      this.states.set(workId, state);
    }
    return state;
  }
}
