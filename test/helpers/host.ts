import * as fs from 'node:fs';
import * as path from 'node:path';
import type { RenderHost, ResolvedTarget } from '../../src/render/types';
import { resolveWikiTarget } from '../../src/links/resolve';

/** RenderHost backed by a folder on disk, used by the unit tests and the dev scripts. */
export function folderHost(root: string, docPath?: string): RenderHost {
  const all: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else all.push(path.relative(root, full).split(path.sep).join('/'));
    }
  };
  if (fs.existsSync(root)) walk(root);
  return {
    docPath,
    resolveLink(target, fromPath): ResolvedTarget | null {
      const from = fromPath ? path.relative(root, fromPath).split(path.sep).join('/') : undefined;
      const rel = resolveWikiTarget(target, all, from);
      if (!rel) return null;
      const full = path.join(root, rel);
      const ext = path.extname(rel).toLowerCase();
      const kind = ext === '.md' || ext === '.markdown' ? 'note' : /\.(png|jpe?g|gif|svg|webp|bmp|avif)$/.test(ext) ? 'image' : ext === '.pdf' ? 'pdf' : 'other';
      return { path: full, kind };
    },
    resolveRelative(target, fromPath) {
      const base = fromPath ? path.dirname(fromPath) : root;
      const full = path.resolve(base, target);
      return fs.existsSync(full) ? full : null;
    },
    readNote(p) {
      try {
        return fs.readFileSync(p, 'utf8');
      } catch {
        return null;
      }
    },
    resourceUri(p) {
      return 'https://resource.test/' + encodeURI(path.relative(root, p).split(path.sep).join('/'));
    }
  };
}
