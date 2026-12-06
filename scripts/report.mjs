import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

/**
 * 本地性能证据汇总：只读实际 run 目录的 CSV/JSON，不生成虚假测量行。
 * - 分组：runId/deviceId/count/quality/orientation/phase（不跨设备冲抵）；
 * - 分位：排序升序后 ceil(p*n)-1；
 * - 有效稳定 60s 窗：只认 phase=stable 且 source=system-present 的呈现帧；
 * - 无 system-present 数据时工程帧结论固定 incomplete，不能用 rAF 签通过；
 * - transition 单列保留，普通交互长帧不得改 phase 剔除。
 */
const STABLE_WINDOW_MS = 60_000;
const LONG_FRAME_MS = 50;

function usage() {
  return 'usage: node scripts/report.mjs <run-directory> [--out <report.json>]';
}

function percentile(sortedAscending, p) {
  if (sortedAscending.length === 0) return 0;
  const index = Math.ceil(p * sortedAscending.length) - 1;
  return sortedAscending[Math.min(Math.max(index, 0), sortedAscending.length - 1)];
}

function mean(values) {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
    } else if (char !== '\r') {
      field += char;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  if (rows.length === 0) return [];
  const header = rows[0].map((cell) => cell.trim());
  return rows.slice(1).map((cells) => {
    const record = {};
    header.forEach((name, index) => {
      record[name] = cells[index] ?? '';
    });
    return record;
  });
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function summarizeGroup(rows, phase = 'stable') {
  const frameRows = rows
    .filter((row) => row.phase === phase && row.source === 'system-present')
    .map((row) => ({
      monotonicMs: numberOrNull(row.monotonicMs) ?? 0,
      frameMs: numberOrNull(row.presentedFrameMs),
      input: numberOrNull(row.inputFeedbackMs),
      commit: numberOrNull(row.commitAckMs),
      save: numberOrNull(row.durableSaveMs),
    }))
    .filter((row) => row.frameMs !== null)
    .sort((left, right) => left.monotonicMs - right.monotonicMs);

  const allFrames = rows
    .filter((row) => typeof row.presentedFrameMs === 'string' && row.presentedFrameMs !== '')
    .map((row) => ({
      monotonicMs: numberOrNull(row.monotonicMs) ?? 0,
      frameMs: numberOrNull(row.presentedFrameMs) ?? 0,
      source: row.source,
      phase: row.phase,
    }))
    .sort((left, right) => left.monotonicMs - right.monotonicMs);

  const intervals = frameRows.map((row) => row.frameMs).sort((left, right) => left - right);
  const totalSpan = frameRows.reduce((sum, row) => sum + row.frameMs, 0);
  const longFrames = frameRows.filter((row) => row.frameMs > LONG_FRAME_MS);
  const windows = [];
  let start = frameRows[0]?.monotonicMs ?? 0;
  const end = frameRows[frameRows.length - 1]?.monotonicMs ?? 0;
  // 只有 stable 参与 60s 有效窗判定；transition 单列保留原始时延与长帧。
  while (phase === 'stable' && frameRows.length > 0 && start <= end) {
    const inWindow = frameRows.filter(
      (row) => row.monotonicMs >= start && row.monotonicMs < start + STABLE_WINDOW_MS
    );
    const windowSpan = inWindow.reduce((sum, row) => sum + row.frameMs, 0);
    if (inWindow.length > 0 && windowSpan >= STABLE_WINDOW_MS) {
      const sorted = inWindow.map((row) => row.frameMs).sort((left, right) => left - right);
      windows.push({
        startMonotonicMs: start,
        spanMs: windowSpan,
        count: inWindow.length,
        p50: percentile(sorted, 0.5),
        p95: percentile(sorted, 0.95),
        p99: percentile(sorted, 0.99),
        meanFps: 1000 / mean(sorted),
        longFrameCount: inWindow.filter((row) => row.frameMs > LONG_FRAME_MS).length,
      });
    }
    start += STABLE_WINDOW_MS;
  }

  const inputSamples = frameRows.map((row) => row.input).filter((value) => value !== null);
  const commitSamples = frameRows.map((row) => row.commit).filter((value) => value !== null);
  const saveSamples = frameRows.map((row) => row.save).filter((value) => value !== null);
  const rafOnly =
    frameRows.length === 0 &&
    rows.some((row) => row.phase === phase && row.source === 'raf-helper');

  let status = 'incomplete';
  let reason = 'missing-system-present';
  if (phase === 'transition') {
    if (frameRows.length > 0) {
      status = 'recorded';
      reason = 'transition-separate';
    }
  } else if (frameRows.length > 0) {
    reason = 'too-short';
    if (windows.length > 0) {
      reason = 'ok';
      if (longFrames.length >= 2) status = 'failed';
      else if (longFrames.length === 1) status = 'pending-closure';
      else status = 'pass';
    }
  }

  return {
    source: frameRows.length > 0 ? 'system-present' : rafOnly ? 'raf-helper' : 'none',
    status,
    reason,
    rows: rows.length,
    frameCount: frameRows.length,
    spanMs: totalSpan,
    p50: percentile(intervals, 0.5),
    p95: percentile(intervals, 0.95),
    p99: percentile(intervals, 0.99),
    meanFps: intervals.length > 0 ? 1000 / mean(intervals) : 0,
    longFrameCount: longFrames.length,
    longFrames: longFrames.map((row) => ({ monotonicMs: row.monotonicMs, frameMs: row.frameMs })),
    inputP95: percentile(inputSamples.sort((a, b) => a - b), 0.95),
    commitP95: percentile(commitSamples.sort((a, b) => a - b), 0.95),
    saveP95: percentile(saveSamples.sort((a, b) => a - b), 0.95),
    validStableWindows: windows,
    allFrameSources: [...new Set(allFrames.map((row) => row.source))],
  };
}

async function readIfExists(path) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === '--help') {
    console.log(usage());
    process.exit(args.length === 0 ? 1 : 0);
  }
  const runDir = resolve(process.cwd(), args[0]);
  const outIndex = args.indexOf('--out');
  const outFile = outIndex >= 0 ? args[outIndex + 1] : null;

  const conditionsText = await readIfExists(resolve(runDir, 'conditions.json'));
  const samplesText = await readIfExists(resolve(runDir, 'samples.csv'));
  const transitionsText = await readIfExists(resolve(runDir, 'transitions.csv'));

  const conditions = conditionsText ? JSON.parse(conditionsText) : null;
  const groups = new Map();
  for (const [name, text] of [
    ['samples', samplesText],
    ['transitions', transitionsText],
  ]) {
    if (!text) continue;
    const rows = parseCsv(text);
    for (const row of rows) {
      const key = [
        row.runId || conditions?.runId || 'unknown-run',
        row.deviceId || conditions?.deviceId || 'unknown-device',
        row.count || conditions?.count || 'unknown-count',
        row.quality || conditions?.quality || 'unknown-quality',
        row.orientation || conditions?.orientation || 'unknown-orientation',
        row.phase || (name === 'transitions' ? 'transition' : 'stable'),
      ].join('|');
      if (!groups.has(key)) groups.set(key, { key, rows: [] });
      groups.get(key).rows.push(row);
    }
  }

  const report = {
    runDirectory: runDir,
    conditions,
    generatedAt: new Date().toISOString(),
    note:
      '仅汇总实际 CSV/JSON；无 system-present 数据时工程帧结论为 incomplete。' +
      '不得跨设备冲抵，transition 与 stable 分列。',
    groups: [...groups.values()].map((group) => {
      const [runId, deviceId, count, quality, orientation, phase] = group.key.split('|');
      return {
        runId,
        deviceId,
        count,
        quality,
        orientation,
        phase,
        ...summarizeGroup(group.rows, phase),
      };
    }),
  };

  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (outFile) {
    await writeFile(resolve(process.cwd(), outFile), text);
    console.log(`[report] wrote ${outFile}`);
  } else {
    process.stdout.write(text);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
