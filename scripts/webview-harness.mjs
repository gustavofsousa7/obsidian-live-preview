// Development helper: bundles test/dev/webviewHarness.ts and runs it (see that file).
import * as esbuild from 'esbuild';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';

const out = path.resolve('.cache/webview-harness.cjs');
await esbuild.build({
  entryPoints: ['test/dev/webviewHarness.ts'],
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
