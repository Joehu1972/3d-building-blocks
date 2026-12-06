import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, readdir } from 'node:fs/promises';

const compile = spawnSync(
  process.execPath,
  ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.rules.json'],
  { stdio: 'inherit' }
);
if (compile.status !== 0) process.exit(compile.status ?? 1);

await mkdir('.test-build', { recursive: true });
await writeFile('.test-build/package.json', '{"type":"module"}\n');

async function collect(dir) {
  const found = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.isDirectory()) found.push(...(await collect(`${dir}/${e.name}`)));
    else if (e.name.endsWith('.test.mjs')) found.push(`${dir}/${e.name}`);
  }
  return found;
}

const files = process.argv.slice(2);
const selected = files.length ? files : await collect('tests');
if (!selected.length) throw new Error('No tests selected');

const run = spawnSync(process.execPath, ['--test', ...selected], { stdio: 'inherit' });
process.exit(run.status ?? 1);
