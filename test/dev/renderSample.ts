/**
 * Development helper: renders a Markdown file to self-contained HTML pages (one per theme) for
 * visual checks in a browser. Usage: `node scripts/render-sample.mjs [file.md] [outDir]`.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { folderHost } from '../helpers/host';
import { renderDocument } from '../../src/render/pipeline';
import { DEFAULT_OPTIONS } from '../../src/render/types';
import { buildExportHtml, fileDataUri, inlineCssAssets } from '../../src/view/document';
import { DEFAULT_VIEW, type ThemeName } from '../../src/view/viewSettings';

const projectRoot = process.cwd();
const file = path.resolve(process.argv[2] ?? 'test/fixtures/showcase.md');
const outDir = path.resolve(process.argv[3] ?? '.cache/preview');
const root = path.dirname(file);
const host = { ...folderHost(root, file), resourceUri: (p: string) => fileDataUri(p) };
const text = fs.readFileSync(file, 'utf8');

const first = renderDocument(text, DEFAULT_OPTIONS, host);
const second = renderDocument(text, DEFAULT_OPTIONS, host);
console.log(
  `render: ${first.stats.totalMs.toFixed(0)} ms (cold), ${second.stats.totalMs.toFixed(0)} ms (warm); ` +
    `${first.stats.blocks} blocks, ${first.stats.formulas} formulas, ${first.diagnostics.length} diagnostics`
);
for (const d of first.diagnostics) console.log(`  line ${d.line + 1}: ${d.message}`);

const css = inlineCssAssets(fs.readFileSync(path.join(projectRoot, 'media/view.css'), 'utf8'), path.join(projectRoot, 'media'));
fs.mkdirSync(outDir, { recursive: true });
for (const theme of ['paper', 'dark'] as ThemeName[]) {
  const html = buildExportHtml({ title: first.title ?? path.basename(file), blocks: first.blocks, view: { ...DEFAULT_VIEW, theme }, css });
  const out = path.join(outDir, `${path.basename(file, path.extname(file))}-${theme}.html`);
  fs.writeFileSync(out, html);
  console.log('wrote', out);
}
