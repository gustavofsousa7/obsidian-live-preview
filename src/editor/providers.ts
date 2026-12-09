/**
 * Editor features for the raw Markdown (no decorations): diagnostics for labels and references,
 * completion of `[[` and `\eqref{`, document links and go-to-definition for wikilinks and labels.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { analyzeMarkdown } from '../render/pipeline';
import type { LabelInfo } from '../render/types';
import type { Settings } from '../config';
import { isNotePath, type NoteIndex } from '../links/index';
import { extractHeadings, findAnchorLine } from '../links/resolve';
import { completionContext, findBlockIds, findLabelCommands, findWikiLinks } from '../links/scan';
import { readNoteText } from '../view/renderer';

const SELECTOR: vscode.DocumentSelector = [
  { language: 'markdown', scheme: 'file' },
  { language: 'markdown', scheme: 'untitled' }
];

interface CachedAnalysis {
  version: number;
  labels: LabelInfo[];
  diagnostics: ReturnType<typeof analyzeMarkdown>['numbering']['diagnostics'];
}

export class EditorFeatures implements vscode.Disposable {
  private cache = new Map<string, CachedAnalysis>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly diagnostics = vscode.languages.createDiagnosticCollection('obsidianLive');
  private disposables: vscode.Disposable[] = [this.diagnostics];

  constructor(
    private readonly index: NoteIndex,
    private readonly settings: () => Settings,
    private readonly log: vscode.LogOutputChannel
  ) {
    this.disposables.push(
      vscode.languages.registerCompletionItemProvider(SELECTOR, { provideCompletionItems: (d, p) => this.complete(d, p) }, '[', '{', '#', '^'),
      vscode.languages.registerDocumentLinkProvider(SELECTOR, { provideDocumentLinks: (d) => this.links(d) }),
      vscode.languages.registerDefinitionProvider(SELECTOR, { provideDefinition: (d, p) => this.definition(d, p) }),
      vscode.workspace.onDidOpenTextDocument((d) => this.scheduleDiagnostics(d, 0)),
      vscode.workspace.onDidChangeTextDocument((e) => this.scheduleDiagnostics(e.document)),
      vscode.workspace.onDidCloseTextDocument((d) => {
        const key = d.uri.toString();
        this.cache.delete(key);
        this.diagnostics.delete(d.uri);
      })
    );
    for (const doc of vscode.workspace.textDocuments) this.scheduleDiagnostics(doc, 0);
  }

  dispose(): void {
    this.timers.forEach((t) => clearTimeout(t));
    this.disposables.forEach((d) => d.dispose());
  }

  /** Settings changed: recompute everything. */
  refresh(): void {
    this.cache.clear();
    this.diagnostics.clear();
    for (const doc of vscode.workspace.textDocuments) this.scheduleDiagnostics(doc, 0);
  }

  private isMarkdown(doc: vscode.TextDocument): boolean {
    return doc.languageId === 'markdown' && (doc.uri.scheme === 'file' || doc.uri.scheme === 'untitled');
  }

  private analysis(doc: vscode.TextDocument): CachedAnalysis {
    const key = doc.uri.toString();
    const hit = this.cache.get(key);
    if (hit && hit.version === doc.version) return hit;
    let result: CachedAnalysis;
    try {
      const a = analyzeMarkdown(doc.getText(), this.settings().pipeline);
      result = { version: doc.version, labels: [...a.numbering.labels.values()], diagnostics: a.numbering.diagnostics };
    } catch (err) {
      this.log.error(`Análise de ${path.posix.basename(doc.uri.path)}: ${err instanceof Error ? err.message : String(err)}`);
      result = { version: doc.version, labels: [], diagnostics: [] };
    }
    this.cache.set(key, result);
    return result;
  }

  /* -- diagnostics ------------------------------------------------------------------------- */

  private scheduleDiagnostics(doc: vscode.TextDocument, delay = 400): void {
    if (!this.isMarkdown(doc)) return;
    const key = doc.uri.toString();
    const pending = this.timers.get(key);
    if (pending) clearTimeout(pending);
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        if (doc.isClosed) return;
        this.updateDiagnostics(doc);
      }, delay)
    );
  }

  private updateDiagnostics(doc: vscode.TextDocument): void {
    if (!this.settings().editor.diagnostics) {
      this.diagnostics.delete(doc.uri);
      return;
    }
    const items = this.analysis(doc).diagnostics.map((d) => {
      const line = Math.min(d.line, doc.lineCount - 1);
      const text = doc.lineAt(line).text;
      const start = Math.min(d.column, text.length);
      const end = Math.max(start + 1, Math.min(d.endColumn, text.length));
      const severity =
        d.severity === 'error'
          ? vscode.DiagnosticSeverity.Error
          : d.severity === 'info'
            ? vscode.DiagnosticSeverity.Information
            : vscode.DiagnosticSeverity.Warning;
      const diagnostic = new vscode.Diagnostic(new vscode.Range(line, start, line, end), d.message, severity);
      diagnostic.source = 'Obsidian Live';
      return diagnostic;
    });
    this.diagnostics.set(doc.uri, items);
  }

  /* -- completion -------------------------------------------------------------------------- */

  private complete(doc: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
    if (!this.settings().editor.completion) return undefined;
    const linePrefix = doc.lineAt(position.line).text.slice(0, position.character);
    const ctx = completionContext(linePrefix);
    if (!ctx) return undefined;
    const lineText = doc.lineAt(position.line).text;
    const range = new vscode.Range(position.line, ctx.start, position.line, position.character);
    const docPath = doc.uri.scheme === 'file' ? doc.uri.fsPath : undefined;

    if (ctx.kind === 'label') {
      const closes = lineText[position.character] === '}';
      return this.analysis(doc).labels.map((l, i) => {
        const item = new vscode.CompletionItem(l.label, vscode.CompletionItemKind.Reference);
        const shown = l.kind === 'equation' ? `(${l.number})` : l.number;
        item.detail = l.kind === 'equation' ? `Equação ${shown}` : l.kind === 'theorem' ? l.excerpt : `Seção ${shown}`;
        item.documentation = new vscode.MarkdownString().appendCodeblock(l.excerpt, l.kind === 'equation' ? 'latex' : 'markdown');
        item.range = range;
        item.insertText = closes ? l.label : `${l.label}}`;
        item.sortText = String(i).padStart(5, '0');
        return item;
      });
    }

    if (!this.settings().pipeline.features.wikilinks) return undefined;
    const closes = lineText.slice(position.character).startsWith(']]');

    if (ctx.kind === 'note') {
      const scope = this.index.entries(docPath);
      if (!scope) return undefined;
      const notes = scope.files.filter((f) => isNotePath(f));
      const assets = scope.files.filter((f) => !isNotePath(f));
      const nameCount = new Map<string, number>();
      for (const f of notes) {
        const name = path.posix.basename(f).replace(/\.(md|markdown)$/i, '').toLowerCase();
        nameCount.set(name, (nameCount.get(name) ?? 0) + 1);
      }
      const items: vscode.CompletionItem[] = [];
      for (const f of notes) {
        const name = path.posix.basename(f).replace(/\.(md|markdown)$/i, '');
        // Ambiguous names get the path, as in Obsidian.
        const insert = (nameCount.get(name.toLowerCase()) ?? 0) > 1 ? f.replace(/\.(md|markdown)$/i, '') : name;
        const item = new vscode.CompletionItem({ label: insert, description: f }, vscode.CompletionItemKind.File);
        item.range = range;
        item.insertText = closes ? insert : `${insert}]]`;
        item.filterText = `${name} ${f}`;
        item.sortText = `0${insert.toLowerCase()}`;
        items.push(item);
      }
      for (const f of assets) {
        const name = path.posix.basename(f);
        const item = new vscode.CompletionItem({ label: name, description: f }, vscode.CompletionItemKind.File);
        item.range = range;
        item.insertText = closes ? name : `${name}]]`;
        item.filterText = `${name} ${f}`;
        item.sortText = `${ctx.embed ? '0' : '1'}${name.toLowerCase()}`;
        items.push(item);
      }
      return items;
    }

    // Headings or block ids of the target note ([[nota#...]] or [[#...]] for this note).
    let text: string | null;
    if (ctx.target) {
      const resolved = this.index.resolve(ctx.target, docPath);
      if (!resolved || resolved.kind !== 'note') return undefined;
      text = readNoteText(resolved.path);
    } else text = doc.getText();
    if (text === null) return undefined;
    if (ctx.kind === 'heading') {
      return extractHeadings(text).map((h, i) => {
        const item = new vscode.CompletionItem(h.text, vscode.CompletionItemKind.Reference);
        item.detail = `${'#'.repeat(h.level)} linha ${h.line + 1}`;
        item.range = range;
        item.insertText = closes ? h.text : `${h.text}]]`;
        item.sortText = String(i).padStart(5, '0');
        return item;
      });
    }
    return findBlockIds(text).map((b, i) => {
      const item = new vscode.CompletionItem(b.id, vscode.CompletionItemKind.Reference);
      item.detail = b.preview;
      item.range = range;
      item.insertText = closes ? b.id : `${b.id}]]`;
      item.sortText = String(i).padStart(5, '0');
      return item;
    });
  }

  /* -- links and definitions --------------------------------------------------------------- */

  private targetUri(target: string, anchor: string, docPath: string | undefined, doc: vscode.TextDocument): vscode.Uri | undefined {
    if (!target) {
      const line = findAnchorLine(doc.getText(), anchor);
      return line >= 0 ? doc.uri.with({ fragment: `L${line + 1}` }) : undefined;
    }
    const resolved = this.index.resolve(target, docPath);
    if (!resolved) return undefined;
    const uri = vscode.Uri.file(resolved.path);
    if (anchor && resolved.kind === 'note') {
      const text = readNoteText(resolved.path);
      const line = text ? findAnchorLine(text, anchor) : -1;
      if (line >= 0) return uri.with({ fragment: `L${line + 1}` });
    }
    return uri;
  }

  private links(doc: vscode.TextDocument): vscode.DocumentLink[] {
    const s = this.settings();
    if (!s.editor.links || !s.pipeline.features.wikilinks) return [];
    const docPath = doc.uri.scheme === 'file' ? doc.uri.fsPath : undefined;
    const out: vscode.DocumentLink[] = [];
    for (const m of findWikiLinks(doc.getText())) {
      const uri = this.targetUri(m.target, m.anchor, docPath, doc);
      if (!uri) continue;
      const link = new vscode.DocumentLink(new vscode.Range(m.line, m.start, m.line, m.end), uri);
      link.tooltip = m.target ? `Abrir ${m.target}${m.anchor ? ' › ' + m.anchor : ''}` : `Ir para ${m.anchor}`;
      out.push(link);
    }
    return out;
  }

  private definition(doc: vscode.TextDocument, position: vscode.Position): vscode.Location | undefined {
    const docPath = doc.uri.scheme === 'file' ? doc.uri.fsPath : undefined;
    const text = doc.getText();
    for (const m of findWikiLinks(text)) {
      if (m.line !== position.line || position.character < m.start || position.character > m.end) continue;
      const uri = this.targetUri(m.target, m.anchor, docPath, doc);
      if (!uri) return undefined;
      const line = /^L(\d+)$/.exec(uri.fragment);
      return new vscode.Location(uri.with({ fragment: '' }), new vscode.Position(line ? Number(line[1]) - 1 : 0, 0));
    }
    for (const r of findLabelCommands(text)) {
      if (r.line !== position.line || position.character < r.start || position.character > r.end || r.command === 'label') continue;
      const label = this.analysis(doc).labels.find((l) => l.label === r.label);
      if (!label) return undefined;
      const def = findLabelCommands(text).find((x) => x.command === 'label' && x.label === r.label);
      const pos = def ? new vscode.Position(def.line, def.start) : new vscode.Position(label.line, 0);
      return new vscode.Location(doc.uri, pos);
    }
    return undefined;
  }
}
