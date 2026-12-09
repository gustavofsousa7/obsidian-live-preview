/**
 * Scroll synchronization between a text editor and a view opened beside it, in both directions,
 * without feedback loops; and the double-click "go to source line" behavior.
 */
import * as vscode from 'vscode';
import type { PreviewPanel } from './panel';

/** How long the echo of a programmatic scroll is ignored. */
const ECHO_MS = 300;

export class ScrollSync {
  private editorEchoUntil = new Map<string, number>();

  constructor(
    private readonly panelsFor: (uri: vscode.Uri) => PreviewPanel[],
    private readonly enabled: () => boolean
  ) {}

  /** The editor scrolled: move the views beside it. */
  editorScrolled(editor: vscode.TextEditor): void {
    if (!this.enabled()) return;
    const key = editor.document.uri.toString();
    if (Date.now() < (this.editorEchoUntil.get(key) ?? 0)) return;
    const range = editor.visibleRanges[0];
    if (!range) return;
    for (const panel of this.panelsFor(editor.document.uri)) {
      if (panel.mode === 'beside' && panel.panel.visible && panel.viewColumn !== editor.viewColumn) {
        panel.topLine = range.start.line;
        panel.scrollToLine(range.start.line);
      }
    }
  }

  /** The view scrolled: move the visible editors of the same document. */
  previewScrolled(panel: PreviewPanel, line: number): void {
    if (!this.enabled() || panel.mode !== 'beside') return;
    const key = panel.uri.toString();
    const target = Math.max(0, Math.floor(line));
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document.uri.toString() !== key || editor.viewColumn === panel.viewColumn) continue;
      this.editorEchoUntil.set(key, Date.now() + ECHO_MS);
      const pos = new vscode.Position(Math.min(target, editor.document.lineCount - 1), 0);
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.AtTop);
    }
  }
}

/** Moves the cursor of an editor to a line and shows it. */
export function revealInEditor(editor: vscode.TextEditor, line: number, atTop = false): void {
  const target = Math.max(0, Math.min(line, editor.document.lineCount - 1));
  const pos = new vscode.Position(target, 0);
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(
    new vscode.Range(pos, pos),
    atTop ? vscode.TextEditorRevealType.AtTop : vscode.TextEditorRevealType.InCenterIfOutsideViewport
  );
}
