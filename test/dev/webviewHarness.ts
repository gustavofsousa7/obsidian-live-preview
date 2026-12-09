/**
 * Development helper: builds the real view page (shell + dist/webview.js) with a stub of the
 * VS Code webview API, to exercise the view script in a browser. Writes .cache/preview/harness.html.
 * Usage: `node scripts/webview-harness.mjs` (after `npm run build`).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { folderHost } from '../helpers/host';
import { renderDocument } from '../../src/render/pipeline';
import { DEFAULT_OPTIONS } from '../../src/render/types';
import { buildShellHtml, fileDataUri } from '../../src/view/document';
import { DEFAULT_VIEW } from '../../src/view/viewSettings';
import type { HostMessage, InitData } from '../../src/view/protocol';

const projectRoot = process.cwd();
const outDir = path.resolve('.cache/preview');
const file = path.resolve('test/fixtures/showcase.md');
const host = { ...folderHost(path.dirname(file), file), resourceUri: (p: string) => fileDataUri(p) };
const text = fs.readFileSync(file, 'utf8');
const options = { ...DEFAULT_OPTIONS, interactiveTasks: true };
const first = renderDocument(text, options, host);

// A second version: one paragraph changed and one block inserted, sent as a diff.
const changedText = text.replace('Um segundo parágrafo serve', 'Um segundo parágrafo (ALTERADO) serve') + '\n\nBloco novo no fim com $a^2+b^2$.\n';
const second = renderDocument(changedText, options, host);
const sent = new Set(first.blocks.map((b) => b.id));
const next: HostMessage = {
  type: 'render',
  uri: 'file:///showcase.md',
  title: second.title ?? 'showcase',
  blocks: second.blocks.map((b) => ({ id: b.id, line: b.line, endLine: b.endLine, html: sent.has(b.id) ? undefined : b.html })),
  toc: second.toc.map((h) => ({ level: h.level, text: h.text, line: h.line, number: h.number })),
  reset: false,
  canGoBack: true,
  canGoForward: false
};

const init: InitData = {
  uri: 'file:///showcase.md',
  title: first.title ?? 'showcase',
  mode: 'beside',
  view: { ...DEFAULT_VIEW, interactiveTasks: true },
  toc: first.toc.map((h) => ({ level: h.level, text: h.text, line: h.line, number: h.number })),
  canGoBack: false,
  canGoForward: false
};

const nonce = 'harnessNonce123';
let html = buildShellHtml({
  cspSource: 'http://127.0.0.1:5179',
  nonce,
  cssUri: 'view.css',
  scriptUri: 'webview.js',
  title: init.title,
  view: init.view,
  blocks: first.blocks,
  init
});
const stub = `<script nonce="${nonce}">
window.__posted = [];
window.__state = undefined;
window.__nextRender = ${JSON.stringify(next).replace(/</g, '\\u003c')};
window.acquireVsCodeApi = () => ({
  postMessage: (m) => { window.__posted.push(m); },
  getState: () => window.__state,
  setState: (s) => { window.__state = s; }
});
</script>`;
html = html.replace('<script nonce=', stub + '\n<script nonce=');

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'harness.html'), html);
fs.copyFileSync(path.join(projectRoot, 'dist/webview.js'), path.join(outDir, 'webview.js'));
fs.copyFileSync(path.join(projectRoot, 'media/view.css'), path.join(outDir, 'view.css'));
fs.cpSync(path.join(projectRoot, 'media/fonts'), path.join(outDir, 'fonts'), { recursive: true });
console.log(`harness: ${first.blocks.length} blocks; next render changes ${next.blocks.filter((b) => b.html !== undefined).length} block(s)`);
