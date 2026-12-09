/**
 * Obsidian Live Preview: a read-only view of Markdown notes with LaTeX document typography.
 * The native editor is never replaced or decorated; the view only reads the document text and
 * changes files solely through explicit user actions (task checkbox, "Criar nota", export).
 */
import * as vscode from 'vscode';
import { EditorFeatures } from './editor/providers';
import { exportHtml } from './exportHtml';
import { NoteIndex } from './links/index';
import { isMarkdownDocument, PreviewManager } from './view/manager';
import { isMarkdownUri } from './view/panel';
import { Renderer } from './view/renderer';

/** Returned by `activate`, used by the integration test. */
export interface ObsidianLiveApi {
  manager: PreviewManager;
  index: NoteIndex;
}

function targetUri(arg: unknown): vscode.Uri | undefined {
  if (arg instanceof vscode.Uri) return arg;
  return undefined;
}

export function activate(context: vscode.ExtensionContext): ObsidianLiveApi {
  const log = vscode.window.createOutputChannel('Obsidian Live', { log: true });
  const started = Date.now();
  const index = new NoteIndex((m) => log.info(m));
  const renderer = new Renderer(index, log);
  const manager = new PreviewManager(context, renderer, index, log);
  const features = new EditorFeatures(index, () => manager.settings(), log);

  const mdWatcher = vscode.workspace.createFileSystemWatcher('**/*.{md,markdown,tex,png,jpg,jpeg,gif,svg,webp,pdf}', true, false, false);
  mdWatcher.onDidChange((uri) => manager.fileChangedOnDisk(uri));
  mdWatcher.onDidDelete((uri) => manager.fileChangedOnDisk(uri));

  const run = (fn: () => unknown) => async () => {
    try {
      await fn();
    } catch (err) {
      log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
      void vscode.window.showErrorMessage(`Obsidian Live: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  context.subscriptions.push(
    log,
    index,
    manager,
    features,
    mdWatcher,
    PreviewManager.register(manager),
    vscode.commands.registerCommand('obsidianLive.toggle', (arg?: unknown) => run(() => manager.toggle(targetUri(arg)))()),
    vscode.commands.registerCommand('obsidianLive.openBeside', (arg?: unknown) => run(() => manager.openBeside(targetUri(arg)))()),
    vscode.commands.registerCommand(
      'obsidianLive.edit',
      run(async () => {
        const panel = manager.activePanel();
        if (panel) await manager.edit(panel);
      })
    ),
    vscode.commands.registerCommand(
      'obsidianLive.back',
      run(async () => manager.activePanel()?.goBack())
    ),
    vscode.commands.registerCommand(
      'obsidianLive.forward',
      run(async () => manager.activePanel()?.goForward())
    ),
    vscode.commands.registerCommand('obsidianLive.exportHtml', (arg?: unknown) =>
      run(async () => {
        let uri = targetUri(arg);
        if (!uri) {
          const panel = manager.activePanel();
          const editor = vscode.window.activeTextEditor;
          uri = panel?.uri ?? (editor && isMarkdownDocument(editor.document) ? editor.document.uri : undefined);
        }
        if (!uri || !(isMarkdownUri(uri) || vscode.workspace.textDocuments.some((d) => d.uri.toString() === uri!.toString()))) {
          void vscode.window.showInformationMessage('Obsidian Live: abra um arquivo Markdown para exportar.');
          return;
        }
        await exportHtml(context.extensionUri, renderer, manager.settings(), uri, log);
      })()
    ),
    vscode.commands.registerCommand('obsidianLive.copyLatex', (arg?: unknown) =>
      run(async () => {
        const tex = arg && typeof arg === 'object' && typeof (arg as { tex?: unknown }).tex === 'string' ? (arg as { tex: string }).tex : '';
        if (!tex) return;
        await vscode.env.clipboard.writeText(tex);
        vscode.window.setStatusBarMessage('$(check) LaTeX copiado', 2000);
      })()
    ),
    vscode.commands.registerCommand('obsidianLive.showOutput', () => log.show(true)),
    vscode.commands.registerCommand(
      'obsidianLive.refresh',
      run(async () => {
        await index.rebuild();
        manager.refreshAll();
        features.refresh();
      })
    ),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('obsidianLive')) features.refresh();
    })
  );

  manager.checkActiveEditor();
  // MathJax start-up (~100 ms) happens off the path of the first view, unless it is already open.
  const warm = setTimeout(() => {
    if (manager.allPanels.length === 0) renderer.warmUp(manager.settings().pipeline);
  }, 1500);
  context.subscriptions.push({ dispose: () => clearTimeout(warm) });
  log.info(`Obsidian Live Preview ativado em ${Date.now() - started} ms (VS Code ${vscode.version}).`);
  return { manager, index };
}

export function deactivate(): void {
  // Everything is disposed through context.subscriptions.
}
