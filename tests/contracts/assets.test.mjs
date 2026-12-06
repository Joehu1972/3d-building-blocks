import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG, COLORS } from '../../.test-build/src/domain/catalog.js';
import { islandDecor, isOutsideBuildable } from '../../.test-build/src/features/content/island.js';
import {
  COMPANION_GAP_MS,
  COMPANION_REACTION_MAX_MS,
  Feedback,
  PLACE_SOUND_MAX_MS,
  PLACE_SOUND_MIN_MS,
  planFeedback,
} from '../../.test-build/src/features/feedback/feedback.js';
import {
  OFFLINE_CSS_PIXEL,
  inlineRemoteCssAssets,
} from '../../.test-build/src/config/offline-css.js';

/**
 * T16 资产/反馈契约测试（直接读 Node fs，不纳入 TS 编译）。
 * - 运行入口/CSS/资源清单不得含运行时远端 URL；
 * - 每个本地资产必须在 licenses.json 登记且 SHA-256 一致；
 * - 许可元数据中的来源 URL 不得被运行代码加载；
 * - 仅新的 accepted 编辑发声，noop/取消/重复 accepted 无第二音；
 * - reduceMotion 关闭非必要动画但保留预览/结果/层标记；
 * - 落位音效 120–200ms，伙伴反应 <1s。
 */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const RUNTIME_FILES = [
  'src/main.ts',
  'src/App.vue',
  'src/pages.json',
  'src/manifest.json',
  'src/uni.scss',
  'src/pages/index/index.vue',
  'src/adapters/uni/SceneHost.vue',
  'src/adapters/uni/bridge.ts',
  'src/adapters/uni/probe.ts',
  'src/adapters/render/entry.ts',
  'src/adapters/render/scene.ts',
  'src/features/feedback/feedback.ts',
  'src/features/feedback/audio.ts',
  'src/features/settings/SettingsPanel.vue',
  'src/features/editor/EditorPanel.vue',
  'src/static/render/manifest.json',
];

const AUDIO_FILES = ['src/static/game/audio/place.wav', 'src/static/game/audio/companion.wav'];

async function sha256File(relativePath) {
  const bytes = await readFile(join(ROOT, relativePath));
  return createHash('sha256').update(bytes).digest('hex');
}

async function collectFiles(relativeDir, accepts) {
  const out = [];
  const entries = await readdir(join(ROOT, relativeDir), { withFileTypes: true });
  for (const entry of entries) {
    const child = `${relativeDir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await collectFiles(child, accepts)));
    else if (accepts(entry.name)) out.push(child);
  }
  return out;
}

function stripComments(text) {
  let out = '';
  let index = 0;
  let quote = null;
  while (index < text.length) {
    const ch = text[index];
    const next = text[index + 1];
    if (quote) {
      out += ch;
      if (ch === '\\') {
        out += next ?? '';
        index += 2;
        continue;
      }
      if (ch === quote) quote = null;
      index += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      out += ch;
      index += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') index += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      index += 2;
      while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) index += 1;
      index += 2;
      continue;
    }
    out += ch;
    index += 1;
  }
  return out;
}

async function licenseEntries() {
  const raw = await readFile(join(ROOT, 'src/assets/licenses.json'), 'utf8');
  const parsed = JSON.parse(raw);
  assert.ok(Array.isArray(parsed), 'licenses.json 必须为条目数组');
  return parsed;
}

async function collectGameAssets() {
  const game = await collectFiles('src/static/game', (name) => /\.(png|wav)$/u.test(name));
  return [...game, 'src/static/logo.png'].sort();
}

async function wavDurationMs(relativePath) {
  const buffer = await readFile(join(ROOT, relativePath));
  assert.equal(buffer.toString('ascii', 0, 4), 'RIFF', `${relativePath} 不是 RIFF`);
  assert.equal(buffer.toString('ascii', 8, 12), 'WAVE', `${relativePath} 不是 WAVE`);
  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;
  let format = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'fmt ') {
      format = buffer.readUInt16LE(offset + 8);
      byteRate = buffer.readUInt32LE(offset + 8 + 8);
    } else if (id === 'data') {
      dataSize = size;
    }
    offset += 8 + size + (size % 2);
  }
  assert.equal(format, 1, `${relativePath} 必须是 PCM`);
  assert.ok(byteRate > 0 && dataSize > 0, `${relativePath} 缺少 fmt/data`);
  return (dataSize / byteRate) * 1000;
}

test('12 形状 / 8 色全部开放且 ID 唯一', () => {
  assert.equal(CATALOG.length, 12);
  assert.equal(new Set(CATALOG.map((shape) => shape.typeId)).size, 12);
  assert.equal(COLORS.length, 8);
  assert.equal(new Set(COLORS.map((color) => color.colorId)).size, 8);
});

test('固定装饰不占可搭建格，目录接点不被装饰改写', () => {
  const board = { width: 32, depth: 32, height: 16, capacity: 300 };
  const decor = islandDecor(board);
  assert.deepEqual(
    [...new Set(decor.map((entry) => entry.kind))].sort(),
    ['bear', 'flower', 'rock', 'tree']
  );
  for (const entry of decor) {
    assert.equal(
      isOutsideBuildable(entry, board),
      true,
      `${entry.kind}@${entry.x},${entry.z} 不得占可搭建格`
    );
  }
  const single = CATALOG.find((shape) => shape.typeId === 'brick-1x1');
  assert.deepEqual(single.size, [1, 1, 1]);
  assert.deepEqual(single.bottom, [[0, 0, 0]]);
  assert.deepEqual(single.top, [[0, 1, 0]]);
  const roof = CATALOG.find((shape) => shape.typeId === 'roof-2x2');
  assert.equal(roof.top.length, 0, '屋顶不得有虚构顶接点');
});

test('运行入口/CSS/资源清单不含运行时远端 URL', async () => {
  for (const relativePath of RUNTIME_FILES) {
    const source = await readFile(join(ROOT, relativePath), 'utf8');
    const code = stripComments(source);
    const remote = code.match(/https?:\/\/[^\s"'`)]*/giu);
    assert.equal(remote, null, `${relativePath} 含运行时远端 URL: ${remote && remote.join(', ')}`);
    assert.ok(
      !/url\(\s*['"]?\/\//iu.test(code) && !/["']\/\/cdn\./iu.test(code),
      `${relativePath} 含 CDN 样式/脚本`
    );
  }
});

test('所有本地资产在 licenses.json 登记且 SHA-256 一致', async () => {
  const assets = await collectGameAssets();
  assert.ok(assets.includes('src/static/logo.png'), '演示 logo 必须被替换/登记');
  assert.ok(assets.length >= 9, `离线资产数量不足：${assets.length}`);
  const entries = await licenseEntries();
  const byPath = new Map();
  for (const entry of entries) {
    for (const field of ['path', 'sha256', 'author', 'source', 'license', 'redistributionEvidence']) {
      assert.equal(typeof entry[field], 'string', `${entry.path || '?'} 缺 ${field}`);
      assert.ok(entry[field].length > 0, `${entry.path || '?'} 的 ${field} 为空`);
    }
    assert.equal(typeof entry.modified, 'boolean', `${entry.path} 的 modified 必须为布尔`);
    assert.ok(!byPath.has(entry.path), `licenses.json 重复登记 ${entry.path}`);
    byPath.set(entry.path, entry);
  }
  assert.equal(entries.length, assets.length, 'licenses.json 条目数必须与本地资产数一致');
  for (const relativePath of assets) {
    const entry = byPath.get(relativePath);
    assert.ok(entry, `资产未登记许可：${relativePath}`);
    assert.match(entry.sha256, /^[a-f0-9]{64}$/u, `${relativePath} 的 sha256 非法`);
    assert.equal(await sha256File(relativePath), entry.sha256, `${relativePath} 哈希不匹配`);
  }
});

test('许可中的来源 URL 只作元数据，运行代码不得加载', async () => {
  const entries = await licenseEntries();
  const runtimeText = (
    await Promise.all(RUNTIME_FILES.map((relativePath) => readFile(join(ROOT, relativePath), 'utf8')))
  ).join('\n');
  for (const entry of entries) {
    const urls = `${entry.source}\n${entry.redistributionEvidence}`.match(/https?:\/\/[^\s"'`)]*/giu) ?? [];
    for (const url of urls) {
      assert.ok(!runtimeText.includes(url), `运行代码加载了许可元数据 URL：${url}`);
    }
  }
  const audioSource = await readFile(join(ROOT, 'src/features/feedback/audio.ts'), 'utf8');
  assert.ok(audioSource.includes('/static/game/audio/place.wav'), '音频必须使用本地 static 路径');
  assert.equal(/https?:\/\//iu.test(stripComments(audioSource)), false, '音频适配器不得含远端 URL');
});

test('构建产物离线守卫内联框架远端图片，残留远端 url() 必须显式失败', () => {
  const remote =
    '@keyframes shadow-preload{0%{background-image:url(https://cdn.dcloud.net.cn/img/shadow-grey.png)}to{background-image:url(https://cdn.dcloud.net.cn/img/shadow-grey.png)}}';
  const result = inlineRemoteCssAssets(remote);
  assert.equal(result.replaced, 2);
  assert.equal(result.css.includes('cdn.dcloud.net.cn'), false);
  assert.ok(result.css.includes(OFFLINE_CSS_PIXEL));
  assert.deepEqual(result.remainingRemote, []);

  const local =
    '.a{background:url(/static/game/island/island.png)}.b{background:url(data:image/png;base64,AAAA)}';
  const localResult = inlineRemoteCssAssets(local);
  assert.equal(localResult.replaced, 0);
  assert.equal(localResult.css, local);
  assert.deepEqual(localResult.remainingRemote, []);

  const unknown = '.x{background-image:url("https://fonts.example.com/font.woff2")}';
  const unknownResult = inlineRemoteCssAssets(unknown);
  assert.equal(unknownResult.replaced, 0);
  assert.deepEqual(unknownResult.remainingRemote, ['https://fonts.example.com/font.woff2']);
});

test('落位音效 120–200ms，伙伴反应 <1s', async () => {
  const placeMs = await wavDurationMs(AUDIO_FILES[0]);
  const companionMs = await wavDurationMs(AUDIO_FILES[1]);
  assert.ok(placeMs >= PLACE_SOUND_MIN_MS && placeMs <= PLACE_SOUND_MAX_MS, `place.wav=${placeMs}ms`);
  assert.ok(companionMs > 0 && companionMs < COMPANION_REACTION_MAX_MS, `companion.wav=${companionMs}ms`);
});

test('仅新的 accepted 编辑播放音效；noop/取消/重复 accepted 无第二音', () => {
  const visuals = [];
  const sounds = [];
  const feedback = new Feedback({
    sink: { visual: (event) => visuals.push(event), sound: (operationId) => sounds.push(operationId) },
    now: () => 1000,
  });

  const accepted = { kind: 'accepted', operationId: 'op-1', result: { status: 'accepted', workRev: 1 } };
  assert.equal(feedback.handle(accepted), true);
  assert.equal(feedback.handle(accepted), false);
  assert.equal(feedback.handle({ kind: 'prefs', workId: 'w', prefsSeq: 1 }), false);
  assert.equal(feedback.handle({ kind: 'noop', operationId: 'op-2' }), false);
  assert.equal(feedback.handle({ kind: 'rejected', operationId: 'op-3' }), false);
  assert.deepEqual(sounds, ['op-1']);
  assert.equal(visuals.length, 1);
});

test('静音保留视觉；reduceMotion 非必要动画 0 且预览/结果/层标记仍在', () => {
  const settings = { sound: true, reduceMotion: false, vibrate: false, quality: 'high' };
  const loud = planFeedback(settings, null, 2000);
  assert.equal(loud.sound, true);
  assert.ok(loud.soundDurationMs >= PLACE_SOUND_MIN_MS && loud.soundDurationMs <= PLACE_SOUND_MAX_MS);
  assert.equal(loud.preview, true);
  assert.equal(loud.resultMarker, true);
  assert.equal(loud.layerMarker, true);
  assert.ok(loud.animations.length > 0, '正常设置应有非必要动效');

  const muted = planFeedback({ ...settings, sound: false }, null, 2000);
  assert.equal(muted.sound, false);
  assert.equal(muted.preview, true);
  assert.equal(muted.resultMarker, true);
  assert.equal(muted.layerMarker, true);

  const reduced = planFeedback({ ...settings, reduceMotion: true }, null, 2000);
  assert.equal(reduced.animations.length, 0, 'reduceMotion 下非必要动画数必须为 0');
  assert.equal(reduced.preview, true);
  assert.equal(reduced.resultMarker, true);
  assert.equal(reduced.layerMarker, true);
  assert.equal(reduced.bounce, false);

  const lowQuality = planFeedback({ ...settings, quality: 'low' }, null, 2000);
  assert.equal(lowQuality.preview, true, '低质量不得减预览');
  assert.equal(lowQuality.resultMarker, true, '低质量不得减结果');
  assert.equal(lowQuality.layerMarker, true, '低质量不得减层标记');
});

test('连续操作间隙触发伙伴反应，且反应延迟 <1s', () => {
  const settings = { sound: true, reduceMotion: false, vibrate: false, quality: 'high' };
  const first = planFeedback(settings, null, 0);
  assert.equal(first.companion, true);
  assert.ok(first.companionDelayMs < COMPANION_REACTION_MAX_MS);

  const close = planFeedback(settings, 0, 200);
  assert.equal(close.companion, false, '连续操作间隙不足时不得连续触发伙伴反应');

  const spaced = planFeedback(settings, 0, COMPANION_GAP_MS);
  assert.equal(spaced.companion, true);

  const reduced = planFeedback({ ...settings, reduceMotion: true }, null, 0);
  assert.equal(reduced.companion, true, '减弱动效仍保留伙伴反应，只去掉弹跳');
  assert.ok(reduced.companionDelayMs < COMPANION_REACTION_MAX_MS);
});
