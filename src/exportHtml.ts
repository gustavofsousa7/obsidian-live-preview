/** "Obsidian Live: Exportar HTML": one self-contained .html file next to the note. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Settings } from './config';
import { buildExportHtml, fileDataUri, inlineCssAssets } from './view/document';
import type { Renderer } from './view/renderer';

const GENERATOR = 'Obsidian Live Preview';

export async function exportHtml(
  extensionUri: vscode.Uri,
  renderer: Renderer,
  settings: Settings,
  uri: vscode.Uri,
  log: vscode.LogOutputChannel
): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(uri);
  const docPath = uri.scheme === 'file' ? uri.fsPath : undefined;

  let target: vscode.Uri | undefined;
  if (docPath) {
    target = vscode.Uri.file(docPath.replace(/\.(md|markdown)$/i, '') + '.html');
    if (fs.existsSync(target.fsPath)) {
      // Overwrite our own previous export silently; ask before replacing any other file.
      const head = fs.readFileSync(target.fsPath, 'utf8').slice(0, 2000);
      if (!head.includes(`content="${GENERATOR}`)) {
        const choice = await vscode.window.showWarningMessage(
          `${path.basename(target.fsPath)} já existe e não foi gerado por esta extensão. Substituir?`,
          { modal: true },
          'Substituir'
        );
        if (choice !== 'Substituir') return;
      }
    }
  } else {
    target = await vscode.window.showSaveDialog({ filters: { HTML: ['html'] }, saveLabel: 'Exportar' });
    if (!target) return;
  }

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Obsidian Live: exportando HTML…' },
    async () => {
      const result = renderer.render({
        text: doc.getText(),
        docPath,
        options: { ...settings.pipeline, interactiveTasks: false },
        resourceUri: (p) => fileDataUri(p),
        label: `exportar ${path.posix.basename(uri.path)}`
      });
      const mediaDir = vscode.Uri.joinPath(extensionUri, 'media').fsPath;
      const css = inlineCssAssets(fs.readFileSync(path.join(mediaDir, 'view.css'), 'utf8'), mediaDir);
      const html = buildExportHtml({
        title: result.title ?? path.posix.basename(uri.path),
        blocks: result.blocks,
        view: settings.view,
        css,
        generator: `${GENERATOR} ${vscode.extensions.getExtension('gustavofsousa7.obsidian-live-preview')?.packageJSON?.version ?? ''}`.trim()
      });
      await vscode.workspace.fs.writeFile(target!, new TextEncoder().encode(html));
      log.info(`Exportado: ${target!.fsPath} (${(html.length / 1024).toFixed(0)} KB).`);
    }
  );
  const open = await vscode.env.openExternal(target);
  if (!open) void vscode.window.showInformationMessage(`HTML exportado em ${target.fsPath}`);
}
