import { build } from 'vite';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

/**
 * 本地 render 构建：Vite library 模式 → IIFE 单文件 → 生成 manifest。
 * 产物只由本脚本生成，不手改。manifest 记录协议/目录版本、
 * 规则与源码指纹、产物 SHA-256，供两侧开场核对。
 */
const OUT_DIR = 'src/static/render';
const ARTIFACT = `${OUT_DIR}/block-render.js`;
const MANIFEST = `${OUT_DIR}/manifest.json`;

const RULE_SOURCES = [
  'src/domain/types.ts',
  'src/domain/catalog.ts',
  'src/domain/coordinates.ts',
  'src/domain/convex.ts',
  'src/domain/rules.ts',
  'src/domain/validate.ts',
];

const RENDER_SOURCES = [
  'src/adapters/render/entry.ts',
  'src/adapters/render/scene.ts',
  'src/adapters/render/instances.ts',
  'src/adapters/render/camera.ts',
  'src/ports/protocol.ts',
  ...RULE_SOURCES,
];

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

async function digestSources(paths) {
  const parts = await Promise.all(paths.map((path) => readFile(path)));
  return sha256(Buffer.concat(parts.map((part) => Buffer.concat([part, Buffer.from('\n---\n')]))));
}

function readVersion(source, name, fallback) {
  const match = new RegExp(`${name}\\s*=\\s*(\\d+)`).exec(source);
  return match ? Number(match[1]) : fallback;
}

await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    outDir: OUT_DIR,
    emptyOutDir: false,
    target: 'es2020',
    minify: 'esbuild',
    sourcemap: false,
    lib: {
      entry: 'src/adapters/render/entry.ts',
      name: 'BlockRender',
      formats: ['iife'],
      fileName: () => 'block-render.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        entryFileNames: 'block-render.js',
        assetFileNames: 'block-render.[ext]',
      },
    },
  },
});

const [artifact, protocolSource, catalogSource, rulesHash, sourceRevision] = await Promise.all([
  readFile(ARTIFACT),
  readFile('src/ports/protocol.ts', 'utf8'),
  readFile('src/domain/catalog.ts', 'utf8'),
  digestSources(RULE_SOURCES),
  digestSources(RENDER_SOURCES),
]);

const manifest = {
  protocolVersion: readVersion(protocolSource, 'PROTOCOL_VERSION', 1),
  catalogVersion: readVersion(catalogSource, 'CATALOG_VERSION', 1),
  rulesHash,
  sourceRevision,
  artifactSha256: sha256(artifact),
};

await writeFile(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`[build-render] ${ARTIFACT} ${artifact.length} bytes`);
console.log(`[build-render] ${MANIFEST}`, manifest);
