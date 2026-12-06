import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * 固定 100/300/500 场景生成器（rack-v1）。
 * 纯编译成功后导入目录/校验器；输出固化到 test-fixtures/，运行时不再随机生成。
 * 500 只属于 stress 配置，必须被 300 容量校验拒绝。
 */
const ROOT = process.cwd();
const BUILD_DIR = resolve(ROOT, '.test-build');
const OUTPUT_DIR = resolve(ROOT, 'test-fixtures');
const GENERATOR_VERSION = 'rack-v1';
const GENERATED_AT = '2026-12-07T00:00:00.000Z';
const COUNTS = [100, 300, 500];
const BOARD = { width: 32, depth: 32, height: 16 };

function compileRules() {
  const compile = spawnSync(
    process.execPath,
    ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.rules.json'],
    { stdio: 'inherit', cwd: ROOT }
  );
  if (compile.status !== 0) process.exit(compile.status ?? 1);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function loadBuild(relativePath) {
  return import(pathToFileURL(resolve(BUILD_DIR, relativePath)).href);
}

function buildRack(count, catalog, colors) {
  const heights = Array(64).fill(0);
  const blocks = Array.from({ length: count }, (_, index) => {
    const slot = index % 64;
    const level = Math.floor(index / 64);
    const override = slot === 0 ? ['brick-2x2', 'brick-1x4', 'roof-2x2'][level] : undefined;
    const typeId = override ?? catalog[index % 12].typeId;
    const shape = catalog.find((candidate) => candidate.typeId === typeId);
    if (!shape) throw new Error(`rack-v1: unknown catalog type ${typeId}`);
    const quarter = slot === 0 && level === 1 ? 1 : 0;
    const block = {
      blockId: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      typeId: shape.typeId,
      colorId: colors[index % 8].colorId,
      x: (slot % 8) * 4 + (quarter === 1 ? 3 : 0),
      y: heights[slot],
      z: Math.floor(slot / 8) * 4,
      rotationQuarterTurns: quarter,
    };
    heights[slot] += shape.size[1];
    return block;
  });
  return { blocks, heights };
}

function histogram(catalog, colors, blocks, key, entries) {
  const counts = Object.fromEntries(entries.map((entry) => [entry, 0]));
  for (const block of blocks) counts[block[key]] += 1;
  const missing = Object.entries(counts)
    .filter(([, value]) => value === 0)
    .map(([id]) => id);
  if (missing.length > 0) {
    throw new Error(`rack-v1: ${key} histogram missing ${missing.join(', ')}`);
  }
  return counts;
}

async function main() {
  compileRules();
  await writeFile(resolve(BUILD_DIR, 'package.json'), '{"type":"module"}\n');

  const [{ CATALOG, CATALOG_VERSION, COLORS }, { validateDocument }, { buildConfig }] = await Promise.all([
    loadBuild('src/domain/catalog.js'),
    loadBuild('src/domain/validate.js'),
    loadBuild('src/config/build.js'),
  ]);

  await mkdir(OUTPUT_DIR, { recursive: true });

  const manifest = {
    generatorVersion: GENERATOR_VERSION,
    algorithm: '8x8 slots, 4x4 cells, slot0 overhang+roof override, color=index%8',
    generatedAt: GENERATED_AT,
    board: BOARD,
    fixtures: {},
  };

  for (const count of COUNTS) {
    const capacity = count === 500 ? 500 : 300;
    const allowedFlavors = count === 500 ? ['stress'] : ['production', 'diagnostics'];
    const { blocks, heights } = buildRack(count, CATALOG, COLORS);
    const document = {
      workId: `fixture-${GENERATOR_VERSION}-${count}`,
      name: `固定样本 ${count}`,
      createdAt: GENERATED_AT,
      updatedAt: GENERATED_AT,
      schemaVersion: 1,
      catalogVersion: CATALOG_VERSION,
      anchorConvention: 'first-cell-center-v1',
      board: { ...BOARD, capacity },
      workRev: 0,
      blocks,
    };

    const verdict = validateDocument(document, capacity);
    if (verdict.status !== 'valid') {
      throw new Error(`rack-v1 ${count}: validateDocument failed ${JSON.stringify(verdict)}`);
    }
    if (count === 500 && validateDocument(document, 300).status === 'valid') {
      throw new Error('rack-v1 500: 压力样本不得通过 300 正式配置');
    }

    const slotCounts = Array(64).fill(0);
    let maxHeight = 0;
    for (const block of blocks) {
      const slot = Math.floor(block.z / 4) * 8 + Math.floor(block.x / 4);
      if (slot >= 0 && slot < 64) slotCounts[slot] += 1;
      const shape = CATALOG.find((candidate) => candidate.typeId === block.typeId);
      if (!shape) throw new Error(`rack-v1 ${count}: unknown type ${block.typeId}`);
      if (shape.size[0] > 4 || shape.size[2] > 4) {
        throw new Error(`rack-v1 ${count}: footprint exceeds 4x4 slot for ${block.typeId}`);
      }
      if (shape.size[1] > 2) {
        throw new Error(`rack-v1 ${count}: tall shape exceeds 2 for ${block.typeId}`);
      }
      maxHeight = Math.max(maxHeight, block.y + shape.size[1]);
    }
    if (Math.max(...slotCounts) > 8) {
      throw new Error(`rack-v1 ${count}: slot has more than 8 layers`);
    }
    if (maxHeight > BOARD.height) {
      throw new Error(`rack-v1 ${count}: max height ${maxHeight} exceeds ${BOARD.height}`);
    }

    // 第 0 槽：2x2 底座 → quarter1 的 1x4 悬挑 → 屋顶凸体邻接。
    const slotZero = blocks.filter((_, index) => index % 64 === 0);
    if (slotZero[0]?.typeId !== 'brick-2x2' || slotZero[0]?.x !== 0 || slotZero[0]?.y !== 0) {
      throw new Error(`rack-v1 ${count}: slot0 base override missing`);
    }
    if (slotZero[1]?.typeId !== 'brick-1x4' || slotZero[1]?.rotationQuarterTurns !== 1 || slotZero[1]?.x !== 3) {
      throw new Error(`rack-v1 ${count}: slot0 overhang override missing`);
    }
    if (count >= 129) {
      if (slotZero[2]?.typeId !== 'roof-2x2' || slotZero[2]?.y !== 2) {
        throw new Error(`rack-v1 ${count}: slot0 roof adjacency missing`);
      }
    }

    const colors = histogram(CATALOG, COLORS, blocks, 'colorId', COLORS.map((color) => color.colorId));
    const shapes = histogram(CATALOG, COLORS, blocks, 'typeId', CATALOG.map((shape) => shape.typeId));
    const bytes = Buffer.from(`${JSON.stringify(document, null, 2)}\n`, 'utf8');
    const file = `scene-${count}.json`;
    await writeFile(resolve(OUTPUT_DIR, file), bytes);

    manifest.fixtures[file] = {
      count,
      capacity,
      allowedFlavors,
      maxHeight,
      sha256: sha256(bytes),
      colors,
      shapes,
    };
    console.log(
      `[fixtures] ${file} count=${count} capacity=${capacity} maxHeight=${maxHeight} sha256=${manifest.fixtures[file].sha256}`
    );
  }

  const production = buildConfig('production');
  const stress = buildConfig('stress');
  if (production.capacity !== 300 || stress.capacity !== 500) {
    throw new Error('rack-v1: buildConfig capacity mismatch (300/500)');
  }

  await writeFile(resolve(OUTPUT_DIR, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log('[fixtures] test-fixtures/manifest.json written');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
