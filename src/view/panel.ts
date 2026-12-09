/**
 * One view panel (WebviewPanel): shell HTML with CSP, live rendering with debounce, block diffs,
 * navigation history and the messages coming from the view script.
 */
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { RenderResult } from '../render/types';
import { findAnchorLine } from '../links/resolve';
import { pathKey } from '../links/index';
import type { Settings } from '../config';
import { buildShellHtml } from './document';
import type { BlockPayload, HostMessage, InitData, PreviewMode, ScrollTarget, TocEntry, ViewMessage } from './protocol';
import type { Renderer } from './renderer';
import type { ViewSettings } from './viewSettings';

export const VIEW_TYPE = 'obsidianLive.preview';

/** Services the panel needs from the manager (keeps this module free of a manager import). */
export interface PanelHost {
  readonly extensionUri: vscode.Uri;
  readonly renderer: Renderer;
  readonly log: vscode.LogOutputChannel;
  settings(): Settings;
  resourceRoots(docUri: vscode.Uri): vscode.Uri[];
  onPanelMessage(panel: PreviewPanel, message: ViewMessage): void;
  onPanelDisposed(panel: PreviewPanel): void;
  onPanelViewState(panel: PreviewPanel): void;
}

interface HistoryEntry {
  uri: string;
  line: number;
}

export function isMarkdownUri(uri: vscode.Uri): boolean {
  return /\.(md|markdown)$/i.test(uri.path);
}

export function documentFor(uri: vscode.Uri): vscode.TextDocument | undefined {
  const key = uri.toString();
  return vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
}

function title(uri: vscode.Uri): string {
  return `Visualização: ${path.posix.basename(uri.path)}`;
}

function tocOf(result: RenderResult): TocEntry[] {
  return result.toc.map((h) => ({ level: h.level, text: h.text, line: h.line, number: h.number }));
}

export class PreviewPanel {
  uri: vscode.Uri;
  /** Source line at the top of the view (reported by the view script). */
  topLine = 0;
  /** Paths (pathKey) of the notes and files this rendering depends on. */
  dependencies = new Set<string>();
  /** Renders done and the size of the last one (read by the integration test and the log). */
  renderCount = 0;
  lastBlockCount = 0;
  lastErrors: string[] = [];
  /** What the view reported about the webview (native hyphenation, fonts loaded). */
  lastProbe: { hyphensAuto: boolean; fonts: string[] } | undefined;
  private back: HistoryEntry[] = [];
  private forward: HistoryEntry[] = [];
  private sentIds = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private busy = false;
  private again = false;
  private loadedSections: Set<number> | undefined;
  private lastRenderMs = 0;
  private roots: string[] = [];
  private fileWatcher: vscode.FileSystemWatcher | undefined;
  private disposables: vscode.Disposable[] = [];
  private disposed = false;
  private probeLogged = false;
  private title = '';
  private notice = '';
  /** Text of the last rendering, to skip work when the view reloads without changes. */
  private lastText: string | undefined;

  private constructor(
    private readonly host: PanelHost,
    readonly panel: vscode.WebviewPanel,
    uri: vscode.Uri,
    public mode: PreviewMode
  ) {
    this.uri = uri;
    panel.iconPath = {
      light: vscode.Uri.joinPath(host.extensionUri, 'media', 'preview-light.svg'),
      dark: vscode.Uri.joinPath(host.extensionUri, 'media', 'preview-dark.svg')
    };
    this.disposables.push(
      panel.webview.onDidReceiveMessage((m: ViewMessage) => this.onMessage(m)),
      panel.onDidDispose(() => this.dispose()),
      panel.onDidChangeViewState(() => host.onPanelViewState(this))
    );
    this.watchFile();
  }

  /** Opens a new panel for `uri`. */
  static async create(
    host: PanelHost,
    uri: vscode.Uri,
    mode: PreviewMode,
    column: vscode.ViewColumn,
    preserveFocus: boolean,
    scroll: ScrollTarget
  ): Promise<PreviewPanel> {
    const panel = vscode.window.createWebviewPanel(
      VIEW_TYPE,
      title(uri),
      { viewColumn: column, preserveFocus },
      PreviewPanel.options(host, uri)
    );
    const preview = new PreviewPanel(host, panel, uri, mode);
    await preview.loadShell(scroll);
    return preview;
  }

  /** Restores a panel after VS Code restarts (WebviewPanelSerializer). */
  static async revive(host: PanelHost, panel: vscode.WebviewPanel, uri: vscode.Uri, mode: PreviewMode, line: number): Promise<PreviewPanel> {
    panel.webview.options = PreviewPanel.options(host, uri);
    panel.title = title(uri);
    const preview = new PreviewPanel(host, panel, uri, mode);
    preview.topLine = line;
    await preview.loadShell(line > 0 ? { line } : { top: true });
    return preview;
  }

  private static options(host: PanelHost, uri: vscode.Uri): vscode.WebviewPanelOptions & vscode.WebviewOptions {
    return {
      enableScripts: true,
      enableFindWidget: true,
      retainContextWhenHidden: true,
      enableCommandUris: false,
      localResourceRoots: host.resourceRoots(uri)
    };
  }

  get viewColumn(): vscode.ViewColumn | undefined {
    return this.panel.viewColumn;
  }

  get canGoBack(): boolean {
    return this.back.length > 0;
  }

  get canGoForward(): boolean {
    return this.forward.length > 0;
  }

  get docPath(): string | undefined {
    return this.uri.scheme === 'file' ? this.uri.fsPath : undefined;
  }

  /* -- source text ----------------------------------------------------------------------- */

  private async sourceText(): Promise<string | null> {
    const doc = documentFor(this.uri);
    if (doc) return doc.getText();
    try {
      const bytes = await vscode.workspace.fs.readFile(this.uri);
      return new TextDecoder('utf-8').decode(bytes);
    } catch {
      return null;
    }
  }

  /** Watches the file on disk, for changes made outside VS Code while no editor holds it. */
  private watchFile(): void {
    this.fileWatcher?.dispose();
    this.fileWatcher = undefined;
    if (this.uri.scheme !== 'file') return;
    const pattern = new vscode.RelativePattern(vscode.Uri.file(path.dirname(this.uri.fsPath)), path.basename(this.uri.fsPath));
    this.fileWatcher = vscode.workspace.createFileSystemWatcher(pattern, true, false, false);
    // Also when a (cached) document exists: the extra pass is cheap and covers edits made on disk
    // by other tools before VS Code reloads the document.
    this.fileWatcher.onDidChange(() => this.schedule());
    this.fileWatcher.onDidDelete(() => this.schedule());
  }

  /* -- rendering ------------------------------------------------------------------------- */

  private resourceUri(fsPath: string): string | null {
    const key = pathKey(fsPath);
    if (!this.roots.some((r) => key === r || key.startsWith(r.endsWith(path.sep) ? r : r + path.sep))) return null;
    return this.panel.webview.asWebviewUri(vscode.Uri.file(fsPath)).toString();
  }

  private updateRoots(): boolean {
    const roots = this.host
      .resourceRoots(this.uri)
      .filter((u) => u.scheme === 'file')
      .map((u) => pathKey(u.fsPath));
    const changed = roots.length !== this.roots.length || roots.some((r, i) => r !== this.roots[i]);
    this.roots = roots;
    return changed;
  }

  private renderResult(text: string, quiet: boolean): RenderResult {
    this.lastText = text;
    const settings = this.host.settings();
    const lines = text.length === 0 ? 1 : text.split('\n').length;
    if (lines > settings.maxLines && !this.loadedSections) this.loadedSections = new Set([0, 1]);
    if (lines <= settings.maxLines) this.loadedSections = undefined;
    this.notice = this.loadedSections ? `Arquivo grande (${lines} linhas): seções compostas sob demanda` : '';
    const started = Date.now();
    const result = this.host.renderer.render({
      text,
      docPath: this.docPath,
      options: settings.pipeline,
      resourceUri: (p) => this.resourceUri(p),
      loadedSections: this.loadedSections,
      label: path.posix.basename(this.uri.path),
      quiet
    });
    this.lastRenderMs = Date.now() - started;
    this.renderCount++;
    this.lastBlockCount = result.blocks.length;
    this.lastErrors = result.errors;
    this.dependencies = new Set(result.dependencies.map(pathKey));
    this.title = result.title ?? path.posix.basename(this.uri.path);
    if (result.errors.length > 0) this.notice = 'Alguns trechos não puderam ser compostos (veja Saída › Obsidian Live)';
    return result;
  }

  private initData(result: RenderResult, scroll?: ScrollTarget): InitData {
    return {
      uri: this.uri.toString(),
      title: this.title,
      mode: this.mode,
      view: this.host.settings().view,
      toc: tocOf(result),
      canGoBack: this.canGoBack,
      canGoForward: this.canGoForward,
      notice: this.notice,
      scroll
    };
  }

  /** Writes the full page (first open, restore, navigation to a folder outside the roots). */
  private async loadShell(scroll: ScrollTarget): Promise<void> {
    this.updateRoots();
    const text = (await this.sourceText()) ?? '';
    if (this.disposed) return;
    const result = this.renderResult(text, false);
    const nonce = crypto.randomBytes(16).toString('base64');
    const webview = this.panel.webview;
    this.sentIds = new Set(result.blocks.map((b) => b.id));
    webview.html = buildShellHtml({
      cspSource: webview.cspSource,
      nonce,
      cssUri: webview.asWebviewUri(vscode.Uri.joinPath(this.host.extensionUri, 'media', 'view.css')).toString(),
      scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(this.host.extensionUri, 'dist', 'webview.js')).toString(),
      title: this.title,
      view: this.host.settings().view,
      blocks: result.blocks,
      init: this.initData(result, scroll)
    });
    this.panel.title = title(this.uri);
  }

  /** Debounced update (typing, file changes, embeds). */
  schedule(delay?: number): void {
    if (this.disposed) return;
    if (this.timer) clearTimeout(this.timer);
    const base = delay ?? this.host.settings().updateDelay;
    // Slow documents get a longer pause so typing is never blocked by back-to-back renders.
    const wait = delay === 0 ? 0 : Math.max(base, Math.min(1000, this.lastRenderMs * 1.5));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.update();
    }, wait);
  }

  async update(options: { reset?: boolean; scroll?: ScrollTarget } = {}): Promise<void> {
    if (this.disposed) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    this.busy = true;
    try {
      const text = await this.sourceText();
      if (this.disposed) return;
      if (text === null) {
        this.post({
          type: 'render',
          uri: this.uri.toString(),
          title: path.posix.basename(this.uri.path),
          blocks: [],
          toc: [],
          reset: true,
          canGoBack: this.canGoBack,
          canGoForward: this.canGoForward,
          notice: 'Arquivo não encontrado ou ilegível.'
        });
        this.sentIds.clear();
        return;
      }
      const result = this.renderResult(text, !options.reset);
      const reset = !!options.reset;
      const blocks: BlockPayload[] = result.blocks.map((b) => ({
        id: b.id,
        line: b.line,
        endLine: b.endLine,
        html: !reset && this.sentIds.has(b.id) ? undefined : b.html
      }));
      this.sentIds = new Set(result.blocks.map((b) => b.id));
      this.panel.title = title(this.uri);
      this.post({
        type: 'render',
        uri: this.uri.toString(),
        title: this.title,
        blocks,
        toc: tocOf(result),
        reset,
        canGoBack: this.canGoBack,
        canGoForward: this.canGoForward,
        notice: this.notice,
        scroll: options.scroll
      });
    } catch (err) {
      this.host.log.error(`Falha ao atualizar a visualização: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    } finally {
      this.busy = false;
      if (this.again && !this.disposed) {
        this.again = false;
        this.schedule(0);
      }
    }
  }

  /** The view (re)started with these blocks: send only what differs from the current text. */
  private async resync(ids: string[]): Promise<void> {
    const same = ids.length === this.sentIds.size && ids.every((id) => this.sentIds.has(id));
    this.sentIds = new Set(ids);
    if (same && this.lastText !== undefined && (await this.sourceText()) === this.lastText) return;
    this.schedule(0);
  }

  /** Re-renders everything (settings, macros or the index changed). */
  refresh(): void {
    this.schedule(0);
  }

  post(message: HostMessage): void {
    if (!this.disposed) void this.panel.webview.postMessage(message);
  }

  scrollToLine(line: number): void {
    this.post({ type: 'scrollToLine', line });
  }

  sendView(view: ViewSettings): void {
    this.post({ type: 'view', view });
  }

  /* -- navigation ------------------------------------------------------------------------ */

  /** Shows another document in this panel (wikilink click, back, forward). */
  async navigate(uri: vscode.Uri, scroll: ScrollTarget, push = true): Promise<void> {
    if (push) {
      this.back.push({ uri: this.uri.toString(), line: Math.floor(this.topLine) });
      this.forward = [];
    }
    await this.show(uri, scroll);
  }

  private async show(uri: vscode.Uri, scroll: ScrollTarget): Promise<void> {
    this.uri = uri;
    this.loadedSections = undefined;
    this.topLine = scroll.line ?? 0;
    this.watchFile();
    const previous = this.roots;
    this.updateRoots();
    const rootsChanged = previous.length !== this.roots.length || previous.some((r, i) => r !== this.roots[i]);
    if (rootsChanged) {
      // New folder outside the allowed roots: the page must be reloaded with new options.
      this.panel.webview.options = PreviewPanel.options(this.host, uri);
      await this.loadShell(scroll);
    } else {
      await this.update({ reset: true, scroll });
    }
    this.host.onPanelViewState(this);
  }

  async goBack(): Promise<void> {
    const entry = this.back.pop();
    if (!entry) return;
    this.forward.push({ uri: this.uri.toString(), line: Math.floor(this.topLine) });
    await this.show(vscode.Uri.parse(entry.uri), { line: entry.line });
  }

  async goForward(): Promise<void> {
    const entry = this.forward.pop();
    if (!entry) return;
    this.back.push({ uri: this.uri.toString(), line: Math.floor(this.topLine) });
    await this.show(vscode.Uri.parse(entry.uri), { line: entry.line });
  }

  /** Scroll target for an anchor (`Seção` or `^bloco`) of a note's text. */
  static anchorTarget(text: string | null, anchor: string): ScrollTarget {
    if (!anchor) return { top: true };
    const line = text ? findAnchorLine(text, anchor) : -1;
    const target: ScrollTarget = line >= 0 ? { line } : { top: true };
    if (anchor.startsWith('^')) target.blockId = anchor.slice(1);
    return target;
  }

  /* -- messages -------------------------------------------------------------------------- */

  private onMessage(message: ViewMessage): void {
    switch (message.type) {
      case 'ready':
        void this.resync(message.ids);
        return;
      case 'scroll':
        this.topLine = message.line;
        break;
      case 'navigate':
        void (message.direction === 'back' ? this.goBack() : this.goForward());
        return;
      case 'loadSection':
        if (this.loadedSections) {
          this.loadedSections.add(message.index);
          this.schedule(0);
        }
        return;
      case 'probe':
        this.lastProbe = { hyphensAuto: message.hyphensAuto, fonts: message.fonts };
        if (!this.probeLogged) {
          this.probeLogged = true;
          this.host.log.info(
            `Painel: hifenização nativa (hyphens: auto, pt-BR) ${message.hyphensAuto ? 'disponível' : 'indisponível'}; ` +
              `fontes carregadas: ${message.fonts.length > 0 ? message.fonts.join(', ') : 'nenhuma'}.`
          );
        }
        return;
      case 'error':
        this.host.log.error(`Script da visualização: ${message.message}`);
        return;
    }
    this.host.onPanelMessage(this, message);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.fileWatcher?.dispose();
    this.disposables.forEach((d) => d.dispose());
    this.host.onPanelDisposed(this);
    this.panel.dispose();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }
}
