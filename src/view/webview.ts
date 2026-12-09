/**
 * Script of the view panel (runs inside the webview, no Node APIs).
 *
 * - patches the page block by block (by id), keeping the reading position;
 * - maps scroll positions to source lines in both directions (data-line + data-l);
 * - turns clicks into messages for the host (links, double-click, tasks, toolbar);
 * - copies formulas as their LaTeX source.
 */
import type { BlockPayload, HostMessage, InitData, PersistedState, ScrollTarget, TocEntry, ViewMessage } from './protocol';
import { bodyClasses, bodyStyle, clampFontSize, THEMES, THEME_LABELS, PAGE_WIDTHS, PAGE_WIDTH_LABELS, type ViewSettings } from './viewSettings';

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();
const post = (message: ViewMessage): void => vscode.postMessage(message);

const page = document.getElementById('page') as HTMLElement;
const toolbar = document.querySelector('.toolbar') as HTMLElement;
const tocPanel = document.querySelector('.toc-panel') as HTMLElement;
const popup = document.querySelector('.ref-popup') as HTMLElement;
const notice = toolbar.querySelector('.notice') as HTMLElement;

const init = JSON.parse(document.body.dataset.init ?? '{}') as InitData;
delete document.body.dataset.init;

const state = {
  uri: init.uri,
  title: init.title,
  mode: init.mode,
  view: init.view,
  toc: init.toc ?? ([] as TocEntry[]),
  canGoBack: init.canGoBack,
  canGoForward: init.canGoForward
};

/* ------------------------------------------------------------------------------------------ */
/* Persisted state                                                                             */
/* ------------------------------------------------------------------------------------------ */

let lastTopLine = 0;

function persist(): void {
  const saved: PersistedState = { uri: state.uri, mode: state.mode, scrollLine: Math.floor(lastTopLine) };
  vscode.setState(saved);
}

/* ------------------------------------------------------------------------------------------ */
/* Line map                                                                                    */
/* ------------------------------------------------------------------------------------------ */

interface Entry {
  el: HTMLElement;
  line: number;
  end?: number;
}

let lineMap: Entry[] | null = null;

function invalidateLineMap(): void {
  lineMap = null;
}

function getLineMap(): Entry[] {
  if (lineMap) return lineMap;
  const out: Entry[] = [];
  for (const child of Array.from(page.children)) {
    const block = child as HTMLElement;
    const base = Number(block.dataset.line);
    if (!Number.isFinite(base) || block.getClientRects().length === 0) continue;
    const end = Number(block.dataset.end);
    out.push({ el: block, line: base, end: Number.isFinite(end) ? end : base });
    block.querySelectorAll<HTMLElement>('[data-l]').forEach((el) => {
      if (el.closest('.embed-content')) return;
      const offset = Number(el.dataset.l);
      if (!(offset > 0) || el.getClientRects().length === 0) return;
      out.push({ el, line: base + offset });
    });
  }
  out.sort((a, b) => a.line - b.line);
  lineMap = out;
  return out;
}

function toolbarHeight(): number {
  return toolbar.getBoundingClientRect().height;
}

function viewTop(): number {
  return window.scrollY + toolbarHeight() + 2;
}

function topOf(el: Element): number {
  return el.getBoundingClientRect().top + window.scrollY;
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/** Next entry after `index` with a greater line. */
function nextEntry(map: Entry[], index: number): Entry | undefined {
  let j = index + 1;
  while (j < map.length && map[j].line <= map[index].line) j++;
  return map[j];
}

/** Source line (fractional) shown at the top of the viewport. */
function lineAtTop(): number {
  const map = getLineMap();
  if (map.length === 0) return 0;
  const y = viewTop();
  let lo = 0;
  let hi = map.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (topOf(map[mid].el) <= y) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (idx < 0) return map[0].line;
  const cur = map[idx];
  const curTop = topOf(cur.el);
  const next = nextEntry(map, idx);
  if (next) {
    const nextTop = topOf(next.el);
    if (nextTop > curTop) return cur.line + clamp01((y - curTop) / (nextTop - curTop)) * (next.line - cur.line);
    return cur.line;
  }
  const end = cur.end ?? cur.line;
  const height = Math.max(1, cur.el.getBoundingClientRect().height);
  return cur.line + clamp01((y - curTop) / height) * (end - cur.line + 1);
}

/** Document y coordinate where a source line is shown. */
function yForLine(line: number): number {
  const map = getLineMap();
  if (map.length === 0) return 0;
  let lo = 0;
  let hi = map.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (map[mid].line <= line) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (idx < 0) return 0;
  const cur = map[idx];
  const curTop = topOf(cur.el);
  const next = nextEntry(map, idx);
  if (next) {
    const nextTop = topOf(next.el);
    return curTop + ((line - cur.line) / (next.line - cur.line)) * Math.max(0, nextTop - curTop);
  }
  const end = cur.end ?? cur.line;
  const height = cur.el.getBoundingClientRect().height;
  return curTop + clamp01((line - cur.line) / Math.max(1, end - cur.line + 1)) * height;
}

/** Source line of an element (for double-click and task boxes). */
function lineForElement(node: Element, clientY?: number): number | null {
  let el: Element | null = node;
  const embedContent = node.closest('.embed-content');
  if (embedContent) el = embedContent.closest('.embed-note') ?? embedContent;
  while (el && el !== page) {
    const h = el as HTMLElement;
    if (h.parentElement === page && h.dataset.line !== undefined) {
      const base = Number(h.dataset.line);
      const end = Number(h.dataset.end);
      if (clientY !== undefined && Number.isFinite(end) && end > base) {
        // Inside a long block, estimate the line from the click position.
        const inner = getLineMap().filter((e) => h.contains(e.el) && e.el !== h);
        if (inner.length === 0) {
          const rect = h.getBoundingClientRect();
          return base + Math.floor(clamp01((clientY - rect.top) / Math.max(1, rect.height)) * (end - base + 1));
        }
      }
      return base;
    }
    if (h.dataset.l !== undefined) {
      const block = h.closest<HTMLElement>('[data-block]');
      const base = Number(block?.dataset.line);
      const offset = Number(h.dataset.l);
      if (Number.isFinite(base) && Number.isFinite(offset)) {
        let line = base + offset;
        if (clientY !== undefined) {
          const map = getLineMap();
          const idx = map.findIndex((e) => e.el === h);
          const next = idx >= 0 ? nextEntry(map, idx) : undefined;
          const blockEnd = Number(block?.dataset.end);
          const span = (next ? next.line : Number.isFinite(blockEnd) ? blockEnd + 1 : line + 1) - line;
          if (span > 1) {
            const rect = h.getBoundingClientRect();
            line += Math.floor(clamp01((clientY - rect.top) / Math.max(1, rect.height)) * span);
          }
        }
        return line;
      }
    }
    el = el.parentElement;
  }
  return null;
}

/* ------------------------------------------------------------------------------------------ */
/* Scrolling                                                                                   */
/* ------------------------------------------------------------------------------------------ */

let ignoreScrollUntil = 0;

function scrollToY(y: number): void {
  ignoreScrollUntil = Date.now() + 150;
  window.scrollTo(0, Math.max(0, y));
  lastTopLine = lineAtTop();
  persist();
}

function scrollToLine(line: number): void {
  scrollToY(yForLine(line) - toolbarHeight() - 2);
}

function flash(el: Element): void {
  el.classList.remove('flash');
  void (el as HTMLElement).offsetWidth;
  el.classList.add('flash');
  window.setTimeout(() => el.classList.remove('flash'), 1700);
}

function revealElement(el: Element, doFlash = true): void {
  const rect = el.getBoundingClientRect();
  const free = window.innerHeight - toolbarHeight();
  const y = window.scrollY + rect.top - toolbarHeight() - Math.max(8, (free - rect.height) / 3);
  scrollToY(y);
  if (doFlash) flash(el);
}

function scrollToTarget(target: ScrollTarget): void {
  if (target.top) {
    scrollToY(0);
    return;
  }
  if (target.blockId) {
    const el = page.querySelector(`[data-block-id="${CSS.escape(target.blockId)}"]`);
    if (el) {
      revealElement(el);
      return;
    }
  }
  if (target.line !== undefined) {
    scrollToLine(target.line);
    const map = getLineMap();
    const hit = map.find((e) => e.line === target.line);
    if (hit && target.line > 0) flash(hit.el);
  }
}

let scrollScheduled = false;
window.addEventListener(
  'scroll',
  () => {
    if (scrollScheduled) return;
    scrollScheduled = true;
    requestAnimationFrame(() => {
      scrollScheduled = false;
      hidePopup();
      lastTopLine = lineAtTop();
      persist();
      if (Date.now() < ignoreScrollUntil || !state.view.syncScroll) return;
      post({ type: 'scroll', line: lastTopLine });
    });
  },
  { passive: true }
);

window.addEventListener('resize', invalidateLineMap);
document.addEventListener('toggle', invalidateLineMap, true);

/* ------------------------------------------------------------------------------------------ */
/* Block patching                                                                              */
/* ------------------------------------------------------------------------------------------ */

let blocks = new Map<string, HTMLElement>();

function indexBlocks(): void {
  blocks = new Map();
  for (const child of Array.from(page.children)) {
    const el = child as HTMLElement;
    if (el.dataset.block) blocks.set(el.dataset.block, el);
  }
}

function createBlock(b: BlockPayload): HTMLElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = b.html ?? '';
  let el: HTMLElement;
  const only = tpl.content.childNodes.length === 1 ? tpl.content.firstChild : null;
  if (only && only.nodeType === Node.ELEMENT_NODE) el = only as HTMLElement;
  else {
    el = document.createElement('div');
    el.append(tpl.content);
  }
  el.dataset.block = b.id;
  return el;
}

interface Anchor {
  el: HTMLElement;
  offset: number;
  line: number;
}

function captureAnchor(): Anchor | null {
  const top = toolbarHeight();
  for (const child of Array.from(page.children)) {
    const rect = child.getBoundingClientRect();
    if (rect.bottom > top) return { el: child as HTMLElement, offset: rect.top, line: lineAtTop() };
  }
  return null;
}

function restoreAnchor(anchor: Anchor): void {
  if (anchor.el.isConnected) {
    const delta = anchor.el.getBoundingClientRect().top - anchor.offset;
    if (Math.abs(delta) > 0.5) scrollToY(window.scrollY + delta);
  } else scrollToLine(anchor.line);
}

function applyRender(msg: Extract<HostMessage, { type: 'render' }>): void {
  const anchor = msg.reset || msg.scroll ? null : captureAnchor();
  if (msg.reset) {
    page.textContent = '';
    blocks.clear();
  }
  const wanted: HTMLElement[] = [];
  const missing: string[] = [];
  for (const b of msg.blocks) {
    let el = blocks.get(b.id);
    if (!el) {
      if (b.html === undefined) {
        missing.push(b.id);
        continue;
      }
      el = createBlock(b);
    }
    el.dataset.line = String(b.line);
    el.dataset.end = String(b.endLine);
    wanted.push(el);
  }
  const keep = new Set(wanted);
  for (const child of Array.from(page.children)) if (!keep.has(child as HTMLElement)) child.remove();
  let cursor = page.firstElementChild;
  for (const el of wanted) {
    if (el === cursor) {
      cursor = cursor.nextElementSibling;
      continue;
    }
    page.insertBefore(el, cursor);
  }
  indexBlocks();
  invalidateLineMap();

  const uriChanged = state.uri !== msg.uri;
  state.uri = msg.uri;
  state.title = msg.title;
  state.toc = msg.toc;
  state.canGoBack = msg.canGoBack;
  state.canGoForward = msg.canGoForward;
  updateToolbar(msg.notice);
  if (!tocPanel.hidden) renderToc();
  if (uriChanged) persist();

  if (msg.scroll) scrollToTarget(msg.scroll);
  else if (anchor) restoreAnchor(anchor);
  if (page.children.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-doc';
    empty.textContent = 'Documento vazio.';
    page.append(empty);
  }
  if (missing.length > 0) post({ type: 'ready', ids: [...blocks.keys()] });
  observePlaceholders();
}

/* ------------------------------------------------------------------------------------------ */
/* Toolbar, table of contents, settings                                                        */
/* ------------------------------------------------------------------------------------------ */

function updateToolbar(message?: string): void {
  (toolbar.querySelector('[data-action="back"]') as HTMLButtonElement).disabled = !state.canGoBack;
  (toolbar.querySelector('[data-action="forward"]') as HTMLButtonElement).disabled = !state.canGoForward;
  (toolbar.querySelector('.doc-title') as HTMLElement).textContent = state.title;
  document.title = state.title;
  (toolbar.querySelector('.font-size') as HTMLElement).textContent = String(state.view.fontSize);
  const themeButton = toolbar.querySelector('[data-action="theme"]') as HTMLElement;
  themeButton.title = `Tema: ${THEME_LABELS[state.view.theme]} (clique para trocar)`;
  const widthButton = toolbar.querySelector('[data-action="width"]') as HTMLElement;
  widthButton.title = `Largura: ${PAGE_WIDTH_LABELS[state.view.pageWidth]} (clique para trocar)`;
  if (message !== undefined) {
    notice.textContent = message;
    notice.hidden = !message;
  }
}

const OUR_CLASS = /^(theme-|width-|para-|thmstyle-|interactive-tasks$|hyph-auto$)/;

function applyView(view: ViewSettings): void {
  state.view = view;
  const keep = Array.from(document.body.classList).filter((c) => !OUR_CLASS.test(c));
  document.body.className = [...keep, ...bodyClasses(view)].join(' ');
  document.body.setAttribute('style', bodyStyle(view));
  updateToolbar();
  invalidateLineMap();
}

function renderToc(): void {
  tocPanel.textContent = '';
  if (state.toc.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'toc-empty';
    empty.textContent = 'Este documento não tem títulos.';
    tocPanel.append(empty);
    return;
  }
  const minLevel = Math.min(...state.toc.map((t) => t.level));
  for (const entry of state.toc) {
    const a = document.createElement('a');
    a.href = '#';
    a.style.paddingLeft = `${14 + (entry.level - minLevel) * 14}px`;
    if (entry.number) {
      const num = document.createElement('span');
      num.className = 'toc-num';
      num.textContent = entry.number;
      a.append(num);
    }
    a.append(document.createTextNode(entry.text));
    a.title = entry.text;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      setTocOpen(false);
      scrollToTarget({ line: entry.line });
    });
    tocPanel.append(a);
  }
}

function setTocOpen(open: boolean): void {
  tocPanel.hidden = !open;
  document.body.classList.toggle('toc-open', open);
  toolbar.querySelector('[data-action="toc"]')?.setAttribute('aria-expanded', String(open));
  if (open) {
    renderToc();
    (tocPanel.querySelector('a') as HTMLElement | null)?.focus();
  }
}

toolbar.addEventListener('click', (e) => {
  const button = (e.target as Element).closest<HTMLButtonElement>('button[data-action]');
  if (!button || button.disabled) return;
  switch (button.dataset.action) {
    case 'back':
      post({ type: 'navigate', direction: 'back' });
      break;
    case 'forward':
      post({ type: 'navigate', direction: 'forward' });
      break;
    case 'toc':
      setTocOpen(tocPanel.hidden !== false);
      break;
    case 'font-dec':
    case 'font-inc': {
      const size = clampFontSize(state.view.fontSize + (button.dataset.action === 'font-inc' ? 1 : -1));
      if (size === state.view.fontSize) break;
      const line = lineAtTop();
      applyView({ ...state.view, fontSize: size });
      scrollToLine(line);
      post({ type: 'setFontSize', size });
      break;
    }
    case 'width': {
      const next = PAGE_WIDTHS[(PAGE_WIDTHS.indexOf(state.view.pageWidth) + 1) % PAGE_WIDTHS.length];
      const line = lineAtTop();
      applyView({ ...state.view, pageWidth: next });
      scrollToLine(line);
      post({ type: 'setPageWidth', width: next });
      break;
    }
    case 'theme': {
      const next = THEMES[(THEMES.indexOf(state.view.theme) + 1) % THEMES.length];
      applyView({ ...state.view, theme: next });
      post({ type: 'setTheme', theme: next });
      break;
    }
    case 'edit':
      post({ type: 'edit' });
      break;
  }
});

document.addEventListener('mousedown', (e) => {
  if (!tocPanel.hidden && !(e.target as Element).closest('.toc-panel, [data-action="toc"]')) setTocOpen(false);
});

/** Asks the host to toggle the task of a box (it edits the source line, nothing else). */
function toggleTask(box: Element): void {
  const line = lineForElement(box.closest('li') ?? box);
  if (line !== null) post({ type: 'toggleTask', line });
}

document.addEventListener('keydown', (e) => {
  const box = (e.target as Element | null)?.closest?.('.task-box');
  if (box && state.view.interactiveTasks && (e.key === ' ' || e.key === 'Enter')) {
    e.preventDefault();
    toggleTask(box);
    return;
  }
  if (e.key === 'Escape') {
    if (!tocPanel.hidden) setTocOpen(false);
    hidePopup();
  } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    const direction = e.key === 'ArrowLeft' ? 'back' : 'forward';
    if (direction === 'back' ? state.canGoBack : state.canGoForward) {
      e.preventDefault();
      post({ type: 'navigate', direction });
    }
  }
});

/* ------------------------------------------------------------------------------------------ */
/* References: balloon, click                                                                  */
/* ------------------------------------------------------------------------------------------ */

function hashTarget(a: Element): HTMLElement | null {
  const href = a.getAttribute('href') ?? '';
  if (!href.startsWith('#') || href.length < 2) return null;
  let id = href.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    /* keep raw */
  }
  const el = document.getElementById(id);
  return el && page.contains(el) ? el : null;
}

let popupFor: Element | null = null;

function hidePopup(): void {
  if (popup.hidden) return;
  popup.hidden = true;
  popup.textContent = '';
  popupFor = null;
}

function showPopup(target: HTMLElement, link: Element): void {
  if (popupFor === link) return;
  popupFor = link;
  const clone = target.cloneNode(true) as HTMLElement;
  clone.removeAttribute('id');
  clone.classList.remove('flash');
  clone.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  popup.textContent = '';
  popup.append(clone);
  popup.hidden = false;
  const rect = link.getBoundingClientRect();
  const box = popup.getBoundingClientRect();
  let left = Math.min(rect.left, window.innerWidth - box.width - 12);
  left = Math.max(12, left);
  let top = rect.bottom + 6;
  if (top + box.height > window.innerHeight - 8) top = Math.max(toolbarHeight() + 4, rect.top - box.height - 6);
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
}

page.addEventListener('mouseover', (e) => {
  const link = (e.target as Element).closest('a.ref');
  if (!link) return;
  const target = hashTarget(link);
  if (target) showPopup(target, link);
});

page.addEventListener('mouseout', (e) => {
  const link = (e.target as Element).closest('a.ref');
  if (link && !(e.relatedTarget instanceof Node && link.contains(e.relatedTarget))) hidePopup();
});

/* ------------------------------------------------------------------------------------------ */
/* Clicks                                                                                      */
/* ------------------------------------------------------------------------------------------ */

page.addEventListener('click', (e) => {
  const target = e.target as Element;

  const load = target.closest<HTMLElement>('.section-load');
  if (load) {
    e.preventDefault();
    requestSection(Number(load.dataset.section));
    return;
  }

  const box = target.closest('.task-box');
  if (box && state.view.interactiveTasks) {
    e.preventDefault();
    toggleTask(box);
    return;
  }

  const a = target.closest('a');
  if (!a) return;
  const inEditor = e.ctrlKey || e.metaKey;

  if (a.classList.contains('wikilink')) {
    e.preventDefault();
    post({
      type: 'openWikilink',
      target: a.dataset.target ?? '',
      anchor: a.dataset.anchor ?? '',
      inEditor,
      unresolved: a.classList.contains('is-unresolved')
    });
    return;
  }
  if (a.classList.contains('embed-pdf')) {
    e.preventDefault();
    if (a.dataset.path) post({ type: 'openFile', path: a.dataset.path, inEditor });
    return;
  }
  const href = a.getAttribute('href') ?? '';
  if (href.startsWith('#')) {
    e.preventDefault();
    const el = hashTarget(a);
    if (el) {
      hidePopup();
      revealElement(el);
    }
    return;
  }
  if (/^(https?:|mailto:)/i.test(href)) {
    e.preventDefault();
    post({ type: 'openExternal', href });
    return;
  }
  e.preventDefault();
});

page.addEventListener('dblclick', (e) => {
  const target = e.target as Element;
  if (target.closest('a, button, summary')) return;
  const line = lineForElement(target, e.clientY);
  if (line !== null) post({ type: 'revealLine', line });
});

/* ------------------------------------------------------------------------------------------ */
/* Large files: sections rendered on demand                                                    */
/* ------------------------------------------------------------------------------------------ */

const requestedSections = new Set<number>();

function requestSection(index: number): void {
  if (!Number.isFinite(index) || requestedSections.has(index)) return;
  requestedSections.add(index);
  post({ type: 'loadSection', index });
}

const placeholderObserver = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) requestSection(Number((entry.target as HTMLElement).dataset.section));
    }
  },
  { rootMargin: '200px 0px' }
);

function observePlaceholders(): void {
  placeholderObserver.disconnect();
  page.querySelectorAll('.section-placeholder').forEach((el) => placeholderObserver.observe(el));
}

/* ------------------------------------------------------------------------------------------ */
/* Copy: formulas go to the clipboard as LaTeX                                                 */
/* ------------------------------------------------------------------------------------------ */

function mathAncestor(node: Node | null): HTMLElement | null {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  return (el?.closest('[data-tex]') as HTMLElement | null) ?? null;
}

function texOf(el: HTMLElement): string {
  const tex = el.dataset.tex ?? '';
  if (el.classList.contains('math-error') || el.classList.contains('math-raw')) return el.textContent ?? tex;
  if (el.classList.contains('math-display')) {
    return el.classList.contains('math-inline-display') ? `$$${tex}$$` : `\n$$\n${tex}\n$$\n`;
  }
  return `$${tex}$`;
}

document.addEventListener('copy', (e) => {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed || !e.clipboardData) return;
  const range = selection.getRangeAt(0).cloneRange();
  const startMath = mathAncestor(range.startContainer);
  const endMath = mathAncestor(range.endContainer);
  if (startMath) range.setStartBefore(startMath);
  if (endMath) range.setEndAfter(endMath);
  const fragment = range.cloneContents();
  fragment.querySelectorAll<HTMLElement>('[data-tex]').forEach((m) => m.replaceWith(document.createTextNode(texOf(m))));
  fragment.querySelectorAll('.qed, .callout-icon, .math-defs').forEach((n) => n.remove());
  const holder = document.createElement('div');
  holder.className = 'page';
  holder.style.cssText = 'position:fixed;left:-100000px;top:0;width:40em;';
  holder.append(fragment);
  document.body.append(holder);
  const text = holder.innerText.replace(/­/g, '').replace(/\n{3,}/g, '\n\n');
  holder.remove();
  e.clipboardData.setData('text/plain', text);
  e.preventDefault();
});

/* ------------------------------------------------------------------------------------------ */
/* Messages from the host                                                                      */
/* ------------------------------------------------------------------------------------------ */

window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
  const msg = event.data;
  try {
    switch (msg.type) {
      case 'render':
        applyRender(msg);
        break;
      case 'scrollToLine':
        scrollToLine(msg.line);
        break;
      case 'scrollTo':
        scrollToTarget(msg.target);
        break;
      case 'view': {
        const line = lineAtTop();
        applyView(msg.view);
        scrollToLine(line);
        break;
      }
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err) });
  }
});

window.addEventListener('error', (e) => post({ type: 'error', message: `${e.message} (${e.filename}:${e.lineno})` }));

/* ------------------------------------------------------------------------------------------ */
/* Start                                                                                       */
/* ------------------------------------------------------------------------------------------ */

/** Does this Chromium hyphenate Portuguese by itself (hyphens: auto with lang=pt-BR)? */
function probeHyphenation(): boolean {
  const probe = document.createElement('div');
  probe.lang = 'pt-BR';
  probe.style.cssText =
    'position:absolute;visibility:hidden;left:-10000px;top:0;width:4em;font:16px serif;line-height:1;hyphens:manual;-webkit-hyphens:manual;';
  probe.textContent = 'inconstitucionalissimamente extraordinariamente';
  document.body.append(probe);
  const manual = probe.getBoundingClientRect().height;
  probe.style.hyphens = 'auto';
  probe.style.setProperty('-webkit-hyphens', 'auto');
  const auto = probe.getBoundingClientRect().height;
  probe.remove();
  return auto > manual;
}

indexBlocks();
updateToolbar(init.notice ?? '');
observePlaceholders();
const saved = vscode.getState() as PersistedState | undefined;
document.fonts.ready.then(() => {
  invalidateLineMap();
  if (init.scroll) scrollToTarget(init.scroll);
  else if (saved && saved.uri === state.uri && saved.scrollLine) scrollToLine(saved.scrollLine);
  lastTopLine = lineAtTop();
  persist();
  const fonts = Array.from(document.fonts)
    .filter((f) => f.status === 'loaded')
    .map((f) => `${f.family} ${f.style} ${f.weight}`);
  post({ type: 'probe', hyphensAuto: probeHyphenation(), fonts });
});
post({ type: 'ready', ids: [...blocks.keys()] });
