// Development helper: bundles test/dev/renderSample.ts and runs it (renders a .md file to HTML).
import * as esbuild from 'esbuild';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

const out = path.resolve('.cache/render-sample.cjs');
await esbuild.build({
  entryPoints: ['test/dev/renderSample.ts'],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  mainFields: ['module', 'main'],
  logLevel: 'warning'
});
const result = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(result.status ?? 1);
