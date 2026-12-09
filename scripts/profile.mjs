// Development helper: bundles test/dev/profile.ts and runs it; pass --cpu-prof to write a profile.
import * as esbuild from 'esbuild';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

const out = path.resolve('.cache/profile.cjs');
await esbuild.build({
  entryPoints: ['test/dev/profile.ts'],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  mainFields: ['module', 'main'],
  logLevel: 'warning'
});
const flags = process.argv.includes('--cpu-prof') ? ['--cpu-prof', '--cpu-prof-dir=.cache/prof'] : [];
const args = process.argv.slice(2).filter((a) => a !== '--cpu-prof');
const result = spawnSync(process.execPath, [...flags, out, ...args], { stdio: 'inherit' });
process.exit(result.status ?? 1);
