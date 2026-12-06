import type { Clock, WorkDocument } from '../domain/types.js';
import type { EditRequest, EditResult } from '../ports/protocol.js';
import type { Lease, QueriedResult, Session } from '../ports/session.js';
import { Works } from './works.js';

/**
 * 两类恢复必须可区分：
 * - same-process：同一原生进程内逻辑运行时重建，保留 processSessionId，检查点/历史仍在；
 * - process-restart：宿主进程消失，新 processSessionId，检查点为空，只从磁盘恢复文档且历史为空。
 */
export type RecoveryKind = 'first-launch' | 'same-process' | 'process-restart';

export function classifySession(previous: Lease | null, next: Lease): RecoveryKind {
  if (!previous) return 'first-launch';
  return previous.processSessionId === next.processSessionId ? 'same-process' : 'process-restart';
}

/** 视图重建只提升 viewEpoch；不触碰逻辑侧作品、修订或历史。 */
export class ViewEpochState {
  private epoch = 1;

  get viewEpoch(): number {
    return this.epoch;
  }

  rebuildView(): number {
    this.epoch += 1;
    return this.epoch;
  }

  contextLost(): number {
    this.epoch += 1;
    return this.epoch;
  }

  reset(): void {
    this.epoch = 1;
  }
}

export type RecoveryOptions = Readonly<{
  session: Session;
  load: (workId: string) => Promise<WorkDocument> | WorkDocument;
  clock: Clock;
}>;

export type RecoveryReport = Readonly<{
  kind: RecoveryKind;
  lease: Lease;
  works: Works;
  /** 由原生检查点恢复的已打开作品数量；process-restart 后为 0。 */
  restoredWorks: number;
}>;

/**
 * 逻辑运行时启动/重建协调：先 acquire 新租约，再从原生检查点整体恢复，
 * 然后才允许新编辑。同进程重建保留历史；进程重启走磁盘 load 且历史为空。
 */
export class RecoveryCoordinator {
  private readonly session: Session;
  private readonly load: RecoveryOptions['load'];
  private readonly clock: Clock;
  private previousLease: Lease | null = null;

  constructor(options: RecoveryOptions) {
    this.session = options.session;
    this.load = options.load;
    this.clock = options.clock;
  }

  async recover(openWorkIds: readonly string[]): Promise<RecoveryReport> {
    const works = new Works({ session: this.session, load: this.load, clock: this.clock });
    const acquired = await works.acquire();
    const kind = classifySession(this.previousLease, acquired.lease);
    this.previousLease = acquired.lease;

    for (const workId of openWorkIds) {
      if (!acquired.works.some((work) => work.document.workId === workId)) {
        await works.open(workId);
      }
    }
    return {
      kind,
      lease: acquired.lease,
      works,
      restoredWorks: acquired.works.length,
    };
  }
}

export type PendingPhase = 'idle' | 'pending' | 'waiting' | 'settled';

export type PendingCommitPort = Readonly<{
  clock: Clock;
  query: (requestId: string) => Promise<QueriedResult>;
  resend: (request: EditRequest) => Promise<EditResult | 'unknown'>;
  resync: (workId: string) => Promise<void>;
  onWaiting: (workId: string) => void;
  onRetry: (workId: string) => void;
  onSettled: (requestId: string, result: EditResult | null) => void;
}>;

type ActiveCommit = {
  request: EditRequest;
  queryTimer: unknown;
  retryTimer: unknown;
  settled: boolean;
  querying: boolean;
};

/**
 * PendingCommit 超时策略（冻结语义）：
 * - 开始即冻结新编辑，只允许一个场景编辑请求待确认；
 * - 500ms 未确认按原 requestId 查询；unknown 只重发原请求，不生成新 ID；
 * - expired 请求权威全量并结清该操作；
 * - 2s 仍未结清进入 waiting/重试提示，但保持冻结，不假装取消已接受编辑。
 */
export class PendingCommitController {
  private readonly port: PendingCommitPort;
  private active: ActiveCommit | null = null;
  private phaseValue: PendingPhase = 'idle';

  constructor(port: PendingCommitPort) {
    this.port = port;
  }

  get busy(): boolean {
    return this.active !== null;
  }

  get phase(): PendingPhase {
    return this.phaseValue;
  }

  begin(request: EditRequest): void {
    if (this.active) {
      throw new Error('PendingCommitBusy: a scene edit is already awaiting confirmation');
    }
    const active: ActiveCommit = {
      request,
      queryTimer: null,
      retryTimer: null,
      settled: false,
      querying: false,
    };
    this.active = active;
    this.phaseValue = 'pending';
    active.queryTimer = this.port.clock.set(500, () => {
      void this.onQueryDue(active);
    });
    active.retryTimer = this.port.clock.set(2000, () => {
      if (active.settled || this.active !== active) return;
      this.phaseValue = 'waiting';
      this.port.onWaiting(active.request.workId);
      this.port.onRetry(active.request.workId);
    });
  }

  /** 确认结果按原 requestId 结清；不匹配的迟到结果直接忽略。 */
  settle(requestId: string, result: EditResult): void {
    const active = this.active;
    if (!active || active.request.requestId !== requestId) return;
    this.finish(active, result);
  }

  dispose(): void {
    if (!this.active) return;
    this.port.clock.clear(this.active.queryTimer);
    this.port.clock.clear(this.active.retryTimer);
    this.active = null;
    this.phaseValue = 'idle';
  }

  private async onQueryDue(active: ActiveCommit): Promise<void> {
    if (active.settled || this.active !== active || active.querying) return;
    active.querying = true;
    try {
      const outcome = await this.port.query(active.request.requestId);
      if (active.settled || this.active !== active) return;
      if (outcome === 'unknown') {
        const resent = await this.port.resend(active.request);
        if (active.settled || this.active !== active) return;
        if (resent === 'unknown') {
          active.querying = false;
          return;
        }
        this.finish(active, resent);
        return;
      }
      if (outcome === 'expired') {
        await this.port.resync(active.request.workId);
        if (active.settled || this.active !== active) return;
        this.finish(active, null);
        return;
      }
      this.finish(active, outcome);
    } catch {
      // 查询/重发失败不解除冻结；2s 定时器仍会提示等待/重试。
      active.querying = false;
    }
  }

  private finish(active: ActiveCommit, result: EditResult | null): void {
    if (active.settled) return;
    active.settled = true;
    this.port.clock.clear(active.queryTimer);
    this.port.clock.clear(active.retryTimer);
    this.active = null;
    this.phaseValue = 'settled';
    this.port.onSettled(active.request.requestId, result);
  }
}

/** 应用装配使用的单一视图代次状态（生产代码不直接依赖测试设施）。 */
export const appLifecycle = new ViewEpochState();

/**
 * 离开/切换/后台协调（T11）：先取消活动手势/提交，再立即请求当前权威状态的
 * 最新保存；不把“已请求”当“已可靠提交”，flush 返回前仍可能是“保存中”。
 */
export type LeavePort = Readonly<{
  cancelActive: () => void;
  flush: (workId: string) => Promise<void>;
}>;

export class LeaveSaveCoordinator {
  private readonly port: LeavePort;

  constructor(port: LeavePort) {
    this.port = port;
  }

  /** 返回列表/编辑器退出。 */
  async leave(workId: string): Promise<void> {
    this.port.cancelActive();
    await this.port.flush(workId);
  }

  /** 应用进入后台：同一策略，取消后保存最新快照。 */
  async background(workId: string): Promise<void> {
    this.port.cancelActive();
    await this.port.flush(workId);
  }

  /** 切换作品：先结清旧作品当前权威状态，再允许打开新作品。 */
  async switchWork(previousWorkId: string): Promise<void> {
    this.port.cancelActive();
    await this.port.flush(previousWorkId);
  }
}
