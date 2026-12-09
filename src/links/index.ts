/**
 * Index of the notes and attachments of the workspace, kept up to date by a file watcher.
 * Wikilinks resolve against the files of the root (workspace folder) of the linking note; a note
 * outside any workspace folder uses its own folder (scanned on demand) as root.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ResolvedTarget } from '../render/types';
import { resolveWikiTarget } from './resolve';

export const INDEXED_EXTENSIONS = [
  'md', 'markdown', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp', 'avif', 'pdf',
  'mp3', 'wav', 'ogg', 'm4a', 'mp4', 'webm', 'mov'
];
const INDEX_GLOB = `**/*.{${INDEXED_EXTENSIONS.join(',')}}`;
const EXCLUDE_GLOB = '**/{node_modules,.git,.obsidian,.trash,.vscode-test,dist,out}/**';
const MAX_FILES = 60000;
const LOOSE_SCAN_LIMIT = 4000;
const LOOSE_TTL_MS = 10000;

export function isNotePath(p: string): boolean {
  return /\.(md|markdown)$/i.test(p);
}

export function targetKind(p: string): ResolvedTarget['kind'] {
  const ext = path.extname(p).toLowerCase();
  if (ext === '.md' || ext === '.markdown') return 'note';
  if (/^\.(png|jpe?g|gif|svg|webp|bmp|avif|ico)$/.test(ext)) return 'image';
  if (ext === '.pdf') return 'pdf';
  return 'other';
}

/** Normalized key for comparing file-system paths (case-insensitive on Windows and macOS). */
export function pathKey(p: string): string {
  const n = path.normalize(p);
  return process.platform === 'linux' ? n : n.toLowerCase();
}

function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

interface RootFiles {
  root: string;
  files: string[];
  /** Lowercased file set, for fast membership tests. */
  set: Set<string>;
}

export class NoteIndex implements vscode.Disposable {
  private roots = new Map<string, RootFiles>();
  private loose = new Map<string, { files: RootFiles; at: number }>();
  private watcher: vscode.FileSystemWatcher | undefined;
  private disposables: vscode.Disposable[] = [];
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  /** Fires (debounced) when files are created or deleted. */
  readonly onDidChange = this.changeEmitter.event;
  private changeTimer: ReturnType<typeof setTimeout> | undefined;
  readonly ready: Promise<void>;

  constructor(private readonly log: (message: string) => void) {
    this.ready = this.rebuild();
    this.watcher = vscode.workspace.createFileSystemWatcher(INDEX_GLOB, false, true, false);
    this.disposables.push(
      this.watcher,
      this.watcher.onDidCreate((uri) => this.add(uri.fsPath)),
      this.watcher.onDidDelete((uri) => this.remove(uri.fsPath)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.rebuild())
    );
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.changeEmitter.dispose();
    if (this.changeTimer) clearTimeout(this.changeTimer);
  }

  private fireChange(): void {
    if (this.changeTimer) clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => this.changeEmitter.fire(), 300);
  }

  async rebuild(): Promise<void> {
    const started = Date.now();
    const roots = new Map<string, RootFiles>();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (folder.uri.scheme !== 'file') continue;
      roots.set(pathKey(folder.uri.fsPath), { root: folder.uri.fsPath, files: [], set: new Set() });
    }
    try {
      const uris = await vscode.workspace.findFiles(INDEX_GLOB, EXCLUDE_GLOB, MAX_FILES);
      for (const uri of uris) {
        const r = this.rootEntry(uri.fsPath, roots);
        if (!r) continue;
        const rel = toPosix(path.relative(r.root, uri.fsPath));
        r.files.push(rel);
        r.set.add(rel.toLowerCase());
      }
    } catch (err) {
      this.log(`Índice de notas: falha ao listar arquivos: ${String(err)}`);
    }
    this.roots = roots;
    let total = 0;
    roots.forEach((r) => (total += r.files.length));
    this.log(`Índice de notas: ${total} arquivos em ${roots.size} pasta(s), ${Date.now() - started} ms.`);
    this.fireChange();
  }

  private rootEntry(fsPath: string, roots = this.roots): RootFiles | undefined {
    const key = pathKey(fsPath);
    let best: RootFiles | undefined;
    for (const [rootKey, entry] of roots) {
      if ((key === rootKey || key.startsWith(rootKey.endsWith(path.sep) ? rootKey : rootKey + path.sep)) && (!best || rootKey.length > pathKey(best.root).length)) {
        best = entry;
      }
    }
    return best;
  }

  private add(fsPath: string): void {
    const r = this.rootEntry(fsPath);
    if (!r) return;
    const rel = toPosix(path.relative(r.root, fsPath));
    if (r.set.has(rel.toLowerCase())) return;
    r.files.push(rel);
    r.set.add(rel.toLowerCase());
    this.fireChange();
  }

  private remove(fsPath: string): void {
    const r = this.rootEntry(fsPath);
    if (!r) return;
    const rel = toPosix(path.relative(r.root, fsPath)).toLowerCase();
    // A deleted folder: drop everything below it too.
    const before = r.files.length;
    r.files = r.files.filter((f) => {
      const lf = f.toLowerCase();
      return lf !== rel && !lf.startsWith(rel + '/');
    });
    if (r.files.length !== before) {
      r.set = new Set(r.files.map((f) => f.toLowerCase()));
      this.fireChange();
    }
  }

  /** Files of the folder of a note outside the workspace (small recursive scan, cached). */
  private looseRoot(dir: string): RootFiles {
    const key = pathKey(dir);
    const cached = this.loose.get(key);
    if (cached && Date.now() - cached.at < LOOSE_TTL_MS) return cached.files;
    const files: string[] = [];
    const exts = new Set(INDEXED_EXTENSIONS.map((e) => '.' + e));
    const walk = (d: string, depth: number) => {
      if (files.length >= LOOSE_SCAN_LIMIT || depth > 6) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (files.length >= LOOSE_SCAN_LIMIT) return;
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) walk(full, depth + 1);
        else if (exts.has(path.extname(e.name).toLowerCase())) files.push(toPosix(path.relative(dir, full)));
      }
    };
    walk(dir, 0);
    const entry = { root: dir, files, set: new Set(files.map((f) => f.toLowerCase())) };
    this.loose.set(key, { files: entry, at: Date.now() });
    return entry;
  }

  /** Root and files that a note's links resolve against. */
  scopeFor(fromPath?: string): RootFiles | undefined {
    if (!fromPath) {
      const first = this.roots.values().next();
      return first.done ? undefined : first.value;
    }
    return this.rootEntry(fromPath) ?? this.looseRoot(path.dirname(fromPath));
  }

  /** Resolves `[[target]]` (without anchor) from a note. */
  resolve(target: string, fromPath?: string): ResolvedTarget | null {
    const scope = this.scopeFor(fromPath);
    if (!scope) return null;
    const from = fromPath ? toPosix(path.relative(scope.root, fromPath)) : undefined;
    const rel = resolveWikiTarget(target, scope.files, from);
    if (!rel) return null;
    const full = path.join(scope.root, rel);
    return { path: full, kind: targetKind(full) };
  }

  /** Notes and attachments available for `[[` completion. */
  entries(fromPath?: string): { root: string; files: readonly string[] } | undefined {
    const scope = this.scopeFor(fromPath);
    return scope ? { root: scope.root, files: scope.files } : undefined;
  }

  /** Folders the view may load resources from (webview `localResourceRoots`). */
  rootFolders(): string[] {
    return [...this.roots.values()].map((r) => r.root);
  }

  /** Folder used as the root of a note (workspace folder or the note's own folder). */
  rootOf(fsPath: string): string {
    return this.rootEntry(fsPath)?.root ?? path.dirname(fsPath);
  }
}
