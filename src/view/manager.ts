/**
 * Owns the view panels: toggling between edit and view, opening beside, following links,
 * live updates, settings, status bar and panel restoration.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { readSettings, type Settings, type ViewOverrides } from '../config';
import { pathKey, type NoteIndex } from '../links/index';
import { isMarkdownUri, PreviewPanel, VIEW_TYPE, documentFor, type PanelHost } from './panel';
import type { PersistedState, PreviewMode, ScrollTarget, ViewMessage } from './protocol';
import type { Renderer } from './renderer';
import { readNoteText } from './renderer';
import { revealInEditor, ScrollSync } from './sync';

const OVERRIDES_KEY = 'obsidianLive.viewOverrides';
const TASK_RE = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/;

export function isMarkdownDocument(doc: vscode.TextDocument): boolean {
  return doc.languageId === 'markdown' || isMarkdownUri(doc.uri);
}

export class PreviewManager implements PanelHost, vscode.WebviewPanelSerializer, vscode.Disposable {
  private panels = new Set<PreviewPanel>();
  private cachedSettings: Settings | undefined;
  private disposables: vscode.Disposable[] = [];
  private readonly sync: ScrollSync;
  private readonly status: vscode.StatusBarItem;
  /** Documents already handled by `openByDefault` (so returning to edit is respected). */
  private autoHandled = new Set<string>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly renderer: Renderer,
    private readonly index: NoteIndex,
    readonly log: vscode.LogOutputChannel
  ) {
    this.sync = new ScrollSync(
      (uri) => this.panelsFor(uri),
      () => this.settings().view.syncScroll
    );
    this.status = vscode.window.createStatusBarItem('obsidianLive.mode', vscode.StatusBarAlignment.Right, 100);
    this.status.name = 'Obsidian Live';
    this.status.command = 'obsidianLive.toggle';
    this.disposables.push(
      this.status,
      vscode.workspace.onDidChangeTextDocument((e) => this.documentChanged(e.document.uri)),
      vscode.workspace.onDidSaveTextDocument((d) => this.documentChanged(d.uri)),
      vscode.window.onDidChangeTextEditorVisibleRanges((e) => this.sync.editorScrolled(e.textEditor)),
      vscode.window.onDidChangeActiveTextEditor((e) => {
        this.updateStatus();
        if (e) void this.maybeOpenByDefault(e);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('obsidianLive')) this.configurationChanged(e);
      }),
      index.onDidChange(() => this.refreshAll()),
      vscode.window.tabGroups.onDidChangeTabs((e) => {
        for (const tab of e.closed) if (tab.input instanceof vscode.TabInputText) this.forgetIfClosed(tab.input.uri);
      })
    );
    this.applyMacros();
    this.updateStatus();
  }

  dispose(): void {
    for (const panel of [...this.panels]) panel.dispose();
    this.disposables.forEach((d) => d.dispose());
  }

  /* -- PanelHost --------------------------------------------------------------------------- */

  get extensionUri(): vscode.Uri {
    return this.context.extensionUri;
  }

  settings(): Settings {
    if (!this.cachedSettings) this.cachedSettings = readSettings(this.overrides());
    return this.cachedSettings;
  }

  resourceRoots(docUri: vscode.Uri): vscode.Uri[] {
    const roots = [vscode.Uri.joinPath(this.extensionUri, 'media'), vscode.Uri.joinPath(this.extensionUri, 'dist')];
    for (const folder of vscode.workspace.workspaceFolders ?? []) roots.push(folder.uri);
    if (docUri.scheme === 'file') {
      const dir = path.dirname(docUri.fsPath);
      if (!roots.some((r) => r.scheme === 'file' && (pathKey(dir) + path.sep).startsWith(pathKey(r.fsPath) + path.sep))) {
        roots.push(vscode.Uri.file(this.index.rootOf(docUri.fsPath)));
      }
    }
    return roots;
  }

  onPanelDisposed(panel: PreviewPanel): void {
    this.panels.delete(panel);
    this.forgetIfClosed(panel.uri);
    this.updateStatus();
  }

  /** Once a note has no editor tab and no view left, `openByDefault` applies to it again. */
  private forgetIfClosed(uri: vscode.Uri): void {
    const key = uri.toString();
    if (this.panelsFor(uri).length > 0) return;
    const open = vscode.window.tabGroups.all.some((g) =>
      g.tabs.some((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === key)
    );
    if (!open) this.autoHandled.delete(key);
  }

  onPanelViewState(): void {
    this.updateStatus();
  }

  onPanelMessage(panel: PreviewPanel, message: ViewMessage): void {
    switch (message.type) {
      case 'scroll':
        this.sync.previewScrolled(panel, message.line);
        break;
      case 'revealLine':
        void this.revealLine(panel, message.line);
        break;
      case 'edit':
        void this.edit(panel);
        break;
      case 'openExternal':
        if (/^(https?:|mailto:)/i.test(message.href)) void vscode.env.openExternal(vscode.Uri.parse(message.href));
        break;
      case 'openWikilink':
        void this.followLink(panel, message.target, message.anchor, message.inEditor);
        break;
      case 'openFile':
        void this.openFile(message.path, message.inEditor);
        break;
      case 'toggleTask':
        void this.toggleTask(panel, message.line);
        break;
      case 'setTheme':
        void this.setOverride({ theme: message.theme });
        break;
      case 'setFontSize':
        void this.setOverride({ fontSize: message.size });
        break;
      case 'setPageWidth':
        void this.setOverride({ pageWidth: message.width });
        break;
    }
  }

  /* -- panels ------------------------------------------------------------------------------ */

  panelsFor(uri: vscode.Uri): PreviewPanel[] {
    const key = uri.toString();
    return [...this.panels].filter((p) => p.uri.toString() === key);
  }

  get allPanels(): PreviewPanel[] {
    return [...this.panels];
  }

  activePanel(): PreviewPanel | undefined {
    const panels = [...this.panels];
    const focused = panels.find((p) => p.panel.active);
    if (focused) return focused;
    // Without keyboard focus (window in the background, focus in a side panel), the view shown
    // as the active tab of the active group still counts.
    const group = vscode.window.tabGroups.activeTabGroup;
    const input = group.activeTab?.input;
    if (input instanceof vscode.TabInputWebview && input.viewType.endsWith(VIEW_TYPE)) {
      return panels.find((p) => p.viewColumn === group.viewColumn && p.panel.visible);
    }
    return undefined;
  }

  private track(panel: PreviewPanel): PreviewPanel {
    this.panels.add(panel);
    this.updateStatus();
    return panel;
  }

  /** Ctrl+Alt+V: editor -> view in the same tab group; view -> editor. */
  async toggle(uri?: vscode.Uri): Promise<void> {
    const active = this.activePanel();
    if (active && (!uri || uri.toString() === active.uri.toString())) {
      await this.edit(active);
      return;
    }
    const editor = await this.editorFor(uri);
    if (!editor) {
      void vscode.window.showInformationMessage('Obsidian Live: abra um arquivo Markdown para alternar para a visualização.');
      return;
    }
    await this.openPreview(editor, 'replace');
  }

  async openBeside(uri?: vscode.Uri): Promise<void> {
    const active = this.activePanel();
    if (active && !uri) {
      // From a view: open its editor beside it instead.
      const doc = await vscode.workspace.openTextDocument(active.uri);
      const column = active.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
      const editor = await vscode.window.showTextDocument(doc, { viewColumn: column, preview: false });
      revealInEditor(editor, Math.floor(active.topLine), true);
      active.mode = 'beside';
      return;
    }
    const editor = await this.editorFor(uri);
    if (!editor) {
      void vscode.window.showInformationMessage('Obsidian Live: abra um arquivo Markdown para visualizar ao lado.');
      return;
    }
    await this.openPreview(editor, 'beside');
  }

  private async editorFor(uri?: vscode.Uri): Promise<vscode.TextEditor | undefined> {
    const active = vscode.window.activeTextEditor;
    if (!uri) return active && isMarkdownDocument(active.document) ? active : undefined;
    if (active && active.document.uri.toString() === uri.toString()) return active;
    const visible = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === uri.toString());
    if (visible) return visible;
    if (!isMarkdownUri(uri)) return undefined;
    const doc = await vscode.workspace.openTextDocument(uri);
    return vscode.window.showTextDocument(doc, { preview: false });
  }

  async openPreview(editor: vscode.TextEditor, mode: PreviewMode): Promise<PreviewPanel> {
    const doc = editor.document;
    this.autoHandled.add(doc.uri.toString());
    const line = editor.visibleRanges[0]?.start.line ?? 0;
    const scroll: ScrollTarget = line > 0 ? { line } : { top: true };
    let panel: PreviewPanel;
    if (mode === 'replace') {
      const column = editor.viewColumn ?? vscode.ViewColumn.Active;
      const existing = this.panelsFor(doc.uri).find((p) => p.viewColumn === column);
      if (existing) {
        existing.mode = 'replace';
        existing.panel.reveal(column, false);
        existing.scrollToLine(line);
        panel = existing;
      } else {
        panel = this.track(await PreviewPanel.create(this, doc.uri, 'replace', column, false, scroll));
      }
      if (this.settings().replaceEditorTab && !doc.isDirty && !doc.isUntitled) await this.closeTextTabs(doc.uri, column);
    } else {
      const existing = this.panelsFor(doc.uri).find((p) => p.viewColumn !== editor.viewColumn);
      if (existing) {
        existing.mode = 'beside';
        existing.panel.reveal(existing.viewColumn, true);
        existing.scrollToLine(line);
        panel = existing;
      } else {
        panel = this.track(await PreviewPanel.create(this, doc.uri, 'beside', vscode.ViewColumn.Beside, true, scroll));
      }
    }
    this.updateStatus();
    return panel;
  }

  private async closeTextTabs(uri: vscode.Uri, column: vscode.ViewColumn): Promise<void> {
    const key = uri.toString();
    for (const group of vscode.window.tabGroups.all) {
      if (group.viewColumn !== column) continue;
      const tabs = group.tabs.filter((t) => t.input instanceof vscode.TabInputText && t.input.uri.toString() === key);
      if (tabs.length > 0) await vscode.window.tabGroups.close(tabs, true);
    }
  }

  /** Back to the editor, at the line shown at the top of the view. */
  async edit(panel: PreviewPanel, line?: number): Promise<void> {
    const target = Math.floor(line ?? panel.topLine);
    this.autoHandled.add(panel.uri.toString());
    if (panel.mode === 'beside') {
      const visible = vscode.window.visibleTextEditors.find(
        (e) => e.document.uri.toString() === panel.uri.toString() && e.viewColumn !== panel.viewColumn
      );
      if (visible) {
        const editor = await vscode.window.showTextDocument(visible.document, { viewColumn: visible.viewColumn, preserveFocus: false });
        if (line !== undefined) revealInEditor(editor, target);
        return;
      }
      const doc = await vscode.workspace.openTextDocument(panel.uri);
      const column = panel.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
      const editor = await vscode.window.showTextDocument(doc, { viewColumn: column, preview: false });
      revealInEditor(editor, target, line === undefined);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(panel.uri);
    const editor = await vscode.window.showTextDocument(doc, { viewColumn: panel.viewColumn ?? vscode.ViewColumn.Active, preview: false });
    revealInEditor(editor, target, line === undefined);
    panel.dispose();
  }

  /** Double-click in the view: show that line in the editor. */
  private async revealLine(panel: PreviewPanel, line: number): Promise<void> {
    const visible = vscode.window.visibleTextEditors.find(
      (e) => e.document.uri.toString() === panel.uri.toString() && e.viewColumn !== panel.viewColumn
    );
    if (visible) {
      const editor = await vscode.window.showTextDocument(visible.document, { viewColumn: visible.viewColumn, preserveFocus: false });
      revealInEditor(editor, line);
      return;
    }
    await this.edit(panel, line);
  }

  /* -- links ------------------------------------------------------------------------------- */

  private async followLink(panel: PreviewPanel, target: string, anchor: string, inEditor: boolean): Promise<void> {
    if (!target) {
      // Link to a section of the same note.
      const scroll = PreviewPanel.anchorTarget(panel.docPath ? readNoteText(panel.docPath) : documentFor(panel.uri)?.getText() ?? null, anchor);
      if (inEditor) await this.edit(panel, scroll.line ?? 0);
      else if (scroll.line !== undefined || scroll.blockId) panel.post({ type: 'scrollTo', target: scroll });
      return;
    }
    const resolved = this.index.resolve(target, panel.docPath);
    if (!resolved) {
      await this.offerCreate(panel, target);
      return;
    }
    if (resolved.kind !== 'note') {
      await this.openFile(resolved.path, inEditor);
      return;
    }
    const uri = vscode.Uri.file(resolved.path);
    const scroll = PreviewPanel.anchorTarget(readNoteText(resolved.path), anchor);
    if (inEditor) {
      const doc = await vscode.workspace.openTextDocument(uri);
      this.autoHandled.add(uri.toString());
      const editor = await vscode.window.showTextDocument(doc, {
        viewColumn: panel.mode === 'replace' ? panel.viewColumn : vscode.ViewColumn.Beside,
        preview: false
      });
      if (scroll.line !== undefined) revealInEditor(editor, scroll.line, true);
      return;
    }
    await panel.navigate(uri, scroll);
  }

  private async offerCreate(panel: PreviewPanel, target: string): Promise<void> {
    const choice = await vscode.window.showInformationMessage(`A nota "${target}" não existe.`, 'Criar nota');
    if (choice !== 'Criar nota') return;
    const base = panel.docPath ? path.dirname(panel.docPath) : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!base) {
      void vscode.window.showWarningMessage('Obsidian Live: salve a nota atual antes de criar notas ligadas a ela.');
      return;
    }
    const rel = target.replace(/\\/g, '/').replace(/^\/+/, '');
    const file = path.resolve(base, /\.(md|markdown)$/i.test(rel) ? rel : `${rel}.md`);
    if (fs.existsSync(file)) {
      await panel.navigate(vscode.Uri.file(file), { top: true });
      return;
    }
    const uri = vscode.Uri.file(file);
    const name = path.basename(file).replace(/\.(md|markdown)$/i, '');
    const edit = new vscode.WorkspaceEdit();
    edit.createFile(uri, { ignoreIfExists: true, contents: new TextEncoder().encode(`# ${name}\n\n`) });
    if (!(await vscode.workspace.applyEdit(edit))) {
      void vscode.window.showErrorMessage(`Obsidian Live: não foi possível criar ${file}.`);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(uri);
    await doc.save();
    this.autoHandled.add(uri.toString());
    const editor = await vscode.window.showTextDocument(doc, { viewColumn: panel.viewColumn, preview: false });
    revealInEditor(editor, doc.lineCount - 1);
    panel.refresh();
  }

  async openFile(fsPath: string, inEditor: boolean): Promise<void> {
    const uri = vscode.Uri.file(fsPath);
    if (!fs.existsSync(fsPath)) {
      void vscode.window.showWarningMessage(`Obsidian Live: arquivo não encontrado: ${fsPath}`);
      return;
    }
    if (inEditor || !/\.pdf$/i.test(fsPath)) await vscode.commands.executeCommand('vscode.open', uri);
    else await vscode.env.openExternal(uri);
  }

  /* -- tasks ------------------------------------------------------------------------------- */

  private async toggleTask(panel: PreviewPanel, line: number): Promise<void> {
    if (!this.settings().view.interactiveTasks) return;
    const doc = await vscode.workspace.openTextDocument(panel.uri);
    if (line < 0 || line >= doc.lineCount) return;
    const m = TASK_RE.exec(doc.lineAt(line).text);
    if (!m) {
      this.log.warn(`Tarefa não encontrada na linha ${line + 1} de ${path.posix.basename(panel.uri.path)}.`);
      return;
    }
    const wasDirty = doc.isDirty;
    const col = m[1].length;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(line, col, line, col + 1), m[2] === ' ' ? 'x' : ' ');
    if ((await vscode.workspace.applyEdit(edit)) && !wasDirty && !doc.isUntitled) await doc.save();
  }

  /* -- updates ----------------------------------------------------------------------------- */

  private documentChanged(uri: vscode.Uri): void {
    const key = uri.toString();
    const fsKey = uri.scheme === 'file' ? pathKey(uri.fsPath) : undefined;
    for (const panel of this.panels) {
      if (panel.uri.toString() === key || (fsKey && panel.dependencies.has(fsKey))) panel.schedule();
    }
    if (fsKey && this.isMacrosFile(uri)) this.applyMacros(true);
  }

  /** A note or file changed on disk (watcher): refresh the views that embed it. */
  fileChangedOnDisk(uri: vscode.Uri): void {
    if (uri.scheme !== 'file') return;
    if (this.isMacrosFile(uri)) {
      this.applyMacros(true);
      return;
    }
    const fsKey = pathKey(uri.fsPath);
    for (const panel of this.panels) if (panel.dependencies.has(fsKey)) panel.schedule();
  }

  private isMacrosFile(uri: vscode.Uri): boolean {
    const file = this.renderer.findMacrosFile(this.settings().macrosFile);
    return !!file && pathKey(file) === pathKey(uri.fsPath);
  }

  private applyMacros(refresh = false): void {
    const s = this.settings();
    const changed = this.renderer.configureMacros(s.settingsMacros, s.macrosFile);
    if (changed && refresh) this.refreshAll();
  }

  refreshAll(): void {
    for (const panel of this.panels) panel.refresh();
  }

  private overrides(): ViewOverrides {
    return this.context.globalState.get<ViewOverrides>(OVERRIDES_KEY) ?? {};
  }

  private async setOverride(change: ViewOverrides): Promise<void> {
    await this.context.globalState.update(OVERRIDES_KEY, { ...this.overrides(), ...change });
    this.cachedSettings = undefined;
    const view = this.settings().view;
    for (const panel of this.panels) panel.sendView(view);
  }

  private configurationChanged(e: vscode.ConfigurationChangeEvent): void {
    // Editing the setting itself wins over the toolbar choice.
    const o = { ...this.overrides() };
    if (e.affectsConfiguration('obsidianLive.view.theme')) delete o.theme;
    if (e.affectsConfiguration('obsidianLive.view.fontSize')) delete o.fontSize;
    if (e.affectsConfiguration('obsidianLive.view.pageWidth')) delete o.pageWidth;
    void this.context.globalState.update(OVERRIDES_KEY, o);
    this.cachedSettings = readSettings(o);
    if (e.affectsConfiguration('obsidianLive.math.macros') || e.affectsConfiguration('obsidianLive.math.macrosFile')) this.applyMacros();
    const view = this.settings().view;
    for (const panel of this.panels) {
      panel.sendView(view);
      panel.refresh();
    }
  }

  /* -- open by default, status bar, restore ------------------------------------------------ */

  private async maybeOpenByDefault(editor: vscode.TextEditor): Promise<void> {
    const doc = editor.document;
    if (!isMarkdownDocument(doc) || doc.uri.scheme !== 'file') return;
    const key = doc.uri.toString();
    if (this.autoHandled.has(key)) return;
    const s = this.settings();
    const match = s.openByDefault || s.openByDefaultGlobs.some((glob) => vscode.languages.match({ pattern: glob }, doc) > 0);
    if (!match) return;
    this.autoHandled.add(key);
    if (this.panelsFor(doc.uri).length > 0) return;
    await this.openPreview(editor, 'replace');
  }

  /** At activation: the editor already open when the extension starts. */
  checkActiveEditor(): void {
    const editor = vscode.window.activeTextEditor;
    if (editor) void this.maybeOpenByDefault(editor);
  }

  updateStatus(): void {
    const panel = this.activePanel();
    const editor = vscode.window.activeTextEditor;
    if (panel) {
      this.status.text = '$(book) Visualização';
      this.status.tooltip = 'Obsidian Live: modo de visualização. Clique ou Ctrl+Alt+V para editar.';
      this.status.show();
    } else if (editor && isMarkdownDocument(editor.document)) {
      this.status.text = '$(edit) Edição';
      this.status.tooltip = 'Obsidian Live: modo de edição. Clique ou Ctrl+Alt+V para visualizar.';
      this.status.show();
    } else this.status.hide();
  }

  async deserializeWebviewPanel(webviewPanel: vscode.WebviewPanel, state: unknown): Promise<void> {
    const s = (state ?? {}) as Partial<PersistedState>;
    if (!s.uri) {
      webviewPanel.dispose();
      return;
    }
    const uri = vscode.Uri.parse(s.uri);
    if (uri.scheme === 'file' && !fs.existsSync(uri.fsPath)) {
      webviewPanel.dispose();
      return;
    }
    this.autoHandled.add(uri.toString());
    const panel = await PreviewPanel.revive(this, webviewPanel, uri, s.mode === 'beside' ? 'beside' : 'replace', s.scrollLine ?? 0);
    this.track(panel);
  }

  static register(manager: PreviewManager): vscode.Disposable {
    return vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, manager);
  }
}
