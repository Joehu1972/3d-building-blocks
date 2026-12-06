import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LONG_FRAME_MS,
  Sampler,
  STABLE_WINDOW_MS,
  percentile,
  summarizeFrames,
} from '../../.test-build/src/diagnostics/sampler.js';
import { fakeClock } from '../helpers/fakes.mjs';

function frames(intervals, over = {}) {
  let monotonicMs = 0;
  return intervals.map((frameMs) => {
    monotonicMs += frameMs;
    return {
      runId: 'run-1',
      phase: 'stable',
      monotonicMs,
      presentedFrameMs: frameMs,
      source: 'system-present',
      ...over,
    };
  });
}

function completeWindow(longFramesAt = []) {
  // 15min 的 16ms 帧；总数 3750 → 60000ms，夹入长帧后仍超过 60s。
  const intervals = Array.from({ length: 3750 }, () => 16);
  for (const index of longFramesAt) intervals[index] = 60;
  return intervals;
}

test('分位按排序后 ceil(p*n)-1，[16,16,16,60] 的 p95=60', () => {
  const sorted = [16, 16, 16, 60];
  assert.equal(percentile(sorted, 0.5), 16);
  assert.equal(percentile(sorted, 0.95), 60);
  assert.equal(percentile(sorted, 0.99), 60);
  assert.equal(percentile(sorted, 1), 60);
  assert.equal(percentile([], 0.95), 0);
});

test('短窗口 [16,16,16,60] 报告一次长帧与 p95=60，但不足 60s 只能 incomplete', () => {
  const summary = summarizeFrames(frames([16, 16, 16, 60]));
  assert.equal(summary.count, 4);
  assert.equal(summary.spanMs, 108);
  assert.equal(summary.longFrameCount, 1);
  assert.equal(summary.longFrames[0].frameMs, 60);
  assert.equal(summary.p50, 16);
  assert.equal(summary.p95, 60);
  assert.equal(summary.p99, 60);
  assert.equal(summary.complete, false);
  assert.equal(summary.reason, 'too-short');
  assert.equal(summary.status, 'incomplete');
});

test('完整 15min 夹入一次 60ms 为待闭环，两次为失败', () => {
  const one = summarizeFrames(frames(completeWindow([1000])));
  assert.equal(one.complete, true);
  assert.equal(one.reason, 'ok');
  assert.equal(one.longFrameCount, 1);
  assert.equal(one.status, 'pending-closure');
  assert.ok(one.spanMs >= STABLE_WINDOW_MS);
  assert.ok(one.meanFps >= 59, `有效 FPS 应 >=59，实际 ${one.meanFps}`);
  assert.equal(one.longFrames.length, 1);
  assert.equal(one.longFrames[0].frameMs, 60);

  const two = summarizeFrames(frames(completeWindow([1000, 2000])));
  assert.equal(two.complete, true);
  assert.equal(two.longFrameCount, 2);
  assert.equal(two.status, 'failed');

  const clean = summarizeFrames(frames(completeWindow()));
  assert.equal(clean.longFrameCount, 0);
  assert.equal(clean.status, 'pass');
});

test('只有 raf-helper 数据时工程帧结论必须 incomplete', () => {
  const raf = summarizeFrames(frames(completeWindow(), { source: 'raf-helper' }));
  assert.equal(raf.source, 'raf-helper');
  assert.equal(raf.count, 3750);
  assert.equal(raf.complete, false);
  assert.equal(raf.reason, 'missing-system-present');
  assert.equal(raf.status, 'incomplete');

  const system = summarizeFrames(frames(completeWindow()));
  assert.equal(system.source, 'system-present');
  assert.equal(system.status, 'pass');
});

test('transition 单列统计，不把普通交互长帧改 phase 剔除', () => {
  const stable = frames(completeWindow());
  const transition = frames([60, 16, 16], { phase: 'transition' });
  const mixed = [...stable, ...transition];

  const stableSummary = summarizeFrames(mixed);
  assert.equal(stableSummary.phase, 'stable');
  assert.equal(stableSummary.longFrameCount, 0);
  assert.equal(stableSummary.status, 'pass');

  const transitionSummary = summarizeFrames(mixed, { phase: 'transition' });
  assert.equal(transitionSummary.phase, 'transition');
  assert.equal(transitionSummary.count, 3);
  assert.equal(transitionSummary.longFrameCount, 1, 'transition 的长帧必须保留并单列');
  assert.equal(transitionSummary.longFrames[0].frameMs, 60);
  // 过渡窗很短，因此只能 incomplete，但不能被静默丢弃或并入稳定窗。
  assert.equal(transitionSummary.complete, false);
  assert.equal(transitionSummary.status, 'incomplete');
});

test('采样器环形缓冲丢弃最旧并定时批量写出，不联网', async () => {
  const clock = fakeClock();
  const batches = [];
  const sampler = new Sampler({
    sink: { writeBatch: (batch) => batches.push(batch) },
    clock,
    capacity: 3,
    flushIntervalMs: 100,
  });

  for (let index = 1; index <= 5; index += 1) {
    sampler.record({
      runId: 'run-1',
      phase: 'stable',
      monotonicMs: index * 16,
      presentedFrameMs: 16,
      source: 'system-present',
    });
  }
  assert.equal(sampler.size, 3);
  assert.equal(sampler.dropped, 2);

  await clock.advance(99);
  assert.equal(batches.length, 0, '未到批量间隔不得写出');
  await clock.advance(1);
  assert.equal(batches.length, 1);
  assert.deepEqual(
    batches[0].map((sample) => sample.monotonicMs),
    [48, 64, 80]
  );

  sampler.record({ runId: 'run-1', phase: 'stable', monotonicMs: 96, presentedFrameMs: 16, source: 'system-present' });
  await clock.advance(100);
  assert.equal(batches.length, 2);
  assert.equal(batches[1].length, 1);

  sampler.dispose();
  assert.equal(clock.pendingTimers(), 0);
  sampler.record({ runId: 'run-1', phase: 'stable', monotonicMs: 112, presentedFrameMs: 16, source: 'system-present' });
  await clock.advance(500);
  assert.equal(batches.length, 2, 'dispose 后不得再写出');
  assert.equal(LONG_FRAME_MS, 50);
});
