import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUILD_FLAVORS, buildConfig } from '../../.test-build/src/config/build.js';

const EXPECTED = {
  production: {
    flavor: 'production',
    capacity: 300,
    storageNamespace: 'block-island-production',
    applicationIdSuffix: '',
    diagnostics: false,
    faultInjection: false,
  },
  diagnostics: {
    flavor: 'diagnostics',
    capacity: 300,
    storageNamespace: 'block-island-diagnostics',
    applicationIdSuffix: '.diagnostics',
    diagnostics: true,
    faultInjection: true,
  },
  stress: {
    flavor: 'stress',
    capacity: 500,
    storageNamespace: 'block-island-stress',
    applicationIdSuffix: '.stress',
    diagnostics: true,
    faultInjection: true,
  },
};

function parseJsonc(source) {
  return JSON.parse(
    source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
  );
}

test('三种构建配置命名空间/包后缀完全隔离且冻结', () => {
  const configs = BUILD_FLAVORS.map((flavor) => buildConfig(flavor));
  assert.deepEqual(BUILD_FLAVORS, ['production', 'diagnostics', 'stress']);

  for (const flavor of BUILD_FLAVORS) {
    const config = buildConfig(flavor);
    assert.deepEqual({ ...config }, EXPECTED[flavor], `${flavor} 配置`);
    assert.equal(Object.isFrozen(config), true, `${flavor} 配置必须冻结`);
  }

  const namespaces = new Set(configs.map((config) => config.storageNamespace));
  const suffixes = new Set(configs.map((config) => config.applicationIdSuffix));
  assert.equal(namespaces.size, 3, '三套存储命名空间必须不同');
  assert.equal(suffixes.size, 3, '三套包后缀必须不同');
});

test('只有 stress 使用 500 容量，正式与诊断保持 300 同玩法', () => {
  assert.equal(buildConfig('production').capacity, 300);
  assert.equal(buildConfig('diagnostics').capacity, 300);
  assert.equal(buildConfig('stress').capacity, 500);
  assert.equal(buildConfig('production').flavor, 'production');
});

test('production 关闭诊断与故障注入，测试配置才开启', () => {
  const production = buildConfig('production');
  assert.equal(production.diagnostics, false);
  assert.equal(production.faultInjection, false);

  for (const flavor of ['diagnostics', 'stress']) {
    const config = buildConfig(flavor);
    assert.equal(config.diagnostics, true);
    assert.equal(config.faultInjection, true);
  }
});

test('src/manifest.json 的测试构建装配与 build.ts 完全一致', () => {
  const manifest = parseJsonc(readFileSync('src/manifest.json', 'utf8'));
  assert.ok(manifest.blockIsland, 'manifest 必须有 blockIsland 构建装配块');
  assert.equal(manifest.blockIsland.buildConfigSource, 'src/config/build.ts');
  const flavors = manifest.blockIsland.flavors;
  assert.deepEqual(Object.keys(flavors), [...BUILD_FLAVORS]);

  for (const flavor of BUILD_FLAVORS) {
    assert.deepEqual(flavors[flavor], { ...buildConfig(flavor) }, `${flavor} manifest 装配`);
  }
});
