#!/usr/bin/env node
// Runs one of the koi simulations in this folder against a pond project, without a browser:
// the swimming code (src/fish/school.ts) has no GPU in it, so hours of it run in seconds.
//
//   node run.mjs <project folder> <multi|bend|edge|lily|stall|lure> [arguments of the test]
//
// The project needs its dependencies installed (the test is bundled with the project's own
// esbuild, which comes with Vite). Each test prints one line of JSON; its header says what is
// healthy.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const [project, test, ...rest] = process.argv.slice(2);
const tests = fs.readdirSync(here).filter(f => f.endsWith('.ts')).map(f => f.slice(0, -3));
if (!project || !tests.includes(test)) {
  console.error(`usage: node run.mjs <project folder> <${tests.join('|')}> [arguments]`);
  process.exit(2);
}
const root = path.resolve(project);
if (!fs.existsSync(path.join(root, 'src/fish/school.ts'))) {
  console.error(`${root} is not a pond project (no src/fish/school.ts).`);
  process.exit(2);
}
let esbuild;
try { esbuild = createRequire(path.join(root, 'package.json'))('esbuild'); }
catch { console.error(`Run "npm install" in ${root} first (esbuild comes with Vite).`); process.exit(2); }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koi-sim-'));
const out = path.join(dir, test + '.cjs');
await esbuild.build({
  entryPoints: [path.join(here, test + '.ts')], bundle: true, platform: 'node', format: 'cjs',
  outfile: out, logLevel: 'error', alias: { '@pond': path.join(root, 'src') },
});
const run = spawnSync(process.execPath, [out, ...rest], { stdio: 'inherit' });
fs.rmSync(dir, { recursive: true, force: true });
process.exit(run.status ?? 1);
