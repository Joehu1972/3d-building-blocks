import type { Clock } from '../domain/types.js';

/**
 * 采样只记录数值与稳定 ID，不在帧循环序列化整份作品，也不联网。
 * 系统呈现帧、应用事件与 rAF 辅助数据必须按 source 单列；rAF 不能签工程帧结论。
 */
export type SampleSource = 'system-present' | 'app-event' | 'raf-helper';

export type Sample = Readonly<{
  runId: string;
  phase: 'stable' | 'transition';
  monotonicMs: number;
  presentedFrameMs?: number;
  inputFeedbackMs?: number;
  commitAckMs?: number;
  durableSaveMs?: number;
  source: SampleSource;
  operationId?: string;
}>;

/** 60Hz 工程参考之外的异常门槛：严格大于 50ms 记一次长帧。 */
export const LONG_FRAME_MS = 50;
/** 有效稳定窗最短 60s；不足即 incomplete。 */
export const STABLE_WINDOW_MS = 60_000;
export const DEFAULT_RING_CAPACITY = 512;
export const DEFAULT_FLUSH_INTERVAL_MS = 1000;

export type FrameStatus = 'pass' | 'pending-closure' | 'failed' | 'incomplete';
export type FrameIncompleteReason = 'ok' | 'too-short' | 'missing-system-present' | 'no-frames';

export type FrameSample = Readonly<{ monotonicMs: number; frameMs: number }>;

export type FrameSummary = Readonly<{
  runId: string;
  phase: 'stable' | 'transition';
  source: SampleSource | 'none';
  count: number;
  spanMs: number;
  p50: number;
  p95: number;
  p99: number;
  meanFrameMs: number;
  meanFps: number;
  longFrameCount: number;
  longFrames: readonly FrameSample[];
  complete: boolean;
  reason: FrameIncompleteReason;
  status: FrameStatus;
}>;

export type SummarizeOptions = Readonly<{
  phase?: 'stable' | 'transition';
  source?: SampleSource;
  windowMs?: number;
}>;

/** 分位定义固定为排序升序后的 ceil(p*n)-1（0-based，越界夹到端点）。 */
export function percentile(sortedAscending: readonly number[], p: number): number {
  if (sortedAscending.length === 0) return 0;
  const index = Math.ceil(p * sortedAscending.length) - 1;
  const clamped = Math.min(Math.max(index, 0), sortedAscending.length - 1);
  return sortedAscending[clamped];
}

function pickSource(
  samples: readonly Sample[],
  requested: SampleSource | undefined
): SampleSource | 'none' {
  if (requested) return requested;
  if (samples.some((sample) => sample.source === 'system-present')) return 'system-present';
  if (samples.some((sample) => sample.source === 'raf-helper')) return 'raf-helper';
  return 'none';
}

/**
 * 汇总一个 phase 的呈现帧。transition 必须单列，不能把普通交互长帧改 phase 剔除；
 * 无 system-present 数据时即使 rAF 时序完整也只给 incomplete。
 */
export function summarizeFrames(
  samples: readonly Sample[],
  options: SummarizeOptions = {}
): FrameSummary {
  const phase = options.phase ?? 'stable';
  const windowMs = options.windowMs ?? STABLE_WINDOW_MS;
  const phaseSamples = samples.filter(
    (sample) => sample.phase === phase && typeof sample.presentedFrameMs === 'number'
  );
  const source = pickSource(phaseSamples, options.source);
  const chosen =
    source === 'none' ? [] : phaseSamples.filter((sample) => sample.source === source);

  const frames: readonly FrameSample[] = chosen.map((sample) => ({
    monotonicMs: sample.monotonicMs,
    frameMs: sample.presentedFrameMs as number,
  }));
  const runId = (chosen[0] ?? samples[0])?.runId ?? '';

  if (frames.length === 0) {
    return {
      runId,
      phase,
      source,
      count: 0,
      spanMs: 0,
      p50: 0,
      p95: 0,
      p99: 0,
      meanFrameMs: 0,
      meanFps: 0,
      longFrameCount: 0,
      longFrames: [],
      complete: false,
      reason: 'no-frames',
      status: 'incomplete',
    };
  }

  const intervals = frames.map((frame) => frame.frameMs);
  const spanMs = intervals.reduce((sum, value) => sum + value, 0);
  const sorted = [...intervals].sort((left, right) => left - right);
  const longFrames = frames.filter((frame) => frame.frameMs > LONG_FRAME_MS);
  const meanFrameMs = spanMs / frames.length;
  const meanFps = meanFrameMs > 0 ? 1000 / meanFrameMs : 0;

  const complete = source === 'system-present' && spanMs >= windowMs;
  let reason: FrameIncompleteReason;
  if (source !== 'system-present') reason = 'missing-system-present';
  else if (spanMs < windowMs) reason = 'too-short';
  else reason = 'ok';

  let status: FrameStatus;
  if (!complete) status = 'incomplete';
  else if (longFrames.length >= 2) status = 'failed';
  else if (longFrames.length === 1) status = 'pending-closure';
  else status = 'pass';

  return {
    runId,
    phase,
    source,
    count: frames.length,
    spanMs,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    meanFrameMs,
    meanFps,
    longFrameCount: longFrames.length,
    longFrames,
    complete,
    reason,
    status,
  };
}

export type SampleSink = Readonly<{
  /** 定时批量写出；实现负责本地文件，不得联网。 */
  writeBatch: (samples: readonly Sample[]) => void | Promise<void>;
}>;

export type SamplerOptions = Readonly<{
  sink: SampleSink;
  clock: Clock;
  capacity?: number;
  flushIntervalMs?: number;
}>;

/**
 * 本地环形数值缓冲 + 定时批量写出。满了丢最旧；dispose 后不再记录或写出。
 */
export class Sampler {
  private readonly sink: SampleSink;
  private readonly clock: Clock;
  private readonly capacity: number;
  private readonly flushIntervalMs: number;
  private buffer: Sample[] = [];
  private timer: unknown = null;
  private disposed = false;
  private droppedCount = 0;

  constructor(options: SamplerOptions) {
    this.sink = options.sink;
    this.clock = options.clock;
    this.capacity = Math.max(1, options.capacity ?? DEFAULT_RING_CAPACITY);
    this.flushIntervalMs = Math.max(1, options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS);
    this.schedule();
  }

  get size(): number {
    return this.buffer.length;
  }

  get dropped(): number {
    return this.droppedCount;
  }

  record(sample: Sample): void {
    if (this.disposed) return;
    this.buffer.push(sample);
    while (this.buffer.length > this.capacity) {
      this.buffer.shift();
      this.droppedCount += 1;
    }
  }

  flush(): void {
    if (this.buffer.length === 0) return;
    const batch = this.buffer;
    this.buffer = [];
    try {
      const written = this.sink.writeBatch(batch);
      if (written && typeof (written as Promise<void>).catch === 'function') {
        void (written as Promise<void>).catch(() => {
          // 本地写出失败不能阻塞采样；批次已从环中移除，避免无限增长。
        });
      }
    } catch {
      // 同上：采样不得影响游戏主循环。
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clock.clear(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.timer = this.clock.set(this.flushIntervalMs, () => {
      this.flush();
      if (!this.disposed) this.schedule();
    });
  }
}
