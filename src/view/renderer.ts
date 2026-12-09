/** Runs the pipeline for VS Code documents: host services, macros, timings and logging. */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { configureMath, renderDocumentSafe } from '../render/pipeline';
import { parseMacrosFile } from '../render/equations';
import type { MacroMap } from '../render/math';
import type { PipelineOptions, RenderHost, RenderResult } from '../render/types';
import type { NoteIndex } from '../links/index';
import { pathKey } from '../links/index';

export interface RenderRequest {
  text: string;
  /** File-system path of the document (undefined for untitled documents). */
  docPath?: string;
  options: PipelineOptions;
  resourceUri: (fsPath: string) => string | null;
  loadedSections?: Set<number>;
  /** Label used in the log. */
  label: string;
  /** Live updates log at debug level (visible with "Developer: Set Log Level"). */
  quiet?: boolean;
}

/** Current text of a note: the open (possibly unsaved) buffer first, the disk otherwise. */
export function readNoteText(fsPath: string): string | null {
  const key = pathKey(fsPath);
  const open = vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && pathKey(d.uri.fsPath) === key);
  if (open) return open.getText();
  try {
    return fs.readFileSync(fsPath, 'utf8');
  } catch {
    return null;
  }
}

export class Renderer {
  private macrosSignature = '';

  constructor(
    private readonly index: NoteIndex,
    private readonly log: vscode.LogOutputChannel
  ) {}

  /** Global macros: settings plus the macros file; returns true when they changed. */
  configureMacros(settingsMacros: MacroMap, macrosFile: string): boolean {
    let fileMacros: MacroMap = {};
    let environments: Record<string, unknown> = {};
    const file = this.findMacrosFile(macrosFile);
    if (file) {
      try {
        const parsed = parseMacrosFile(fs.readFileSync(file, 'utf8'));
        fileMacros = parsed.macros;
        environments = parsed.environments;
      } catch (err) {
        this.log.warn(`Não foi possível ler ${file}: ${String(err)}`);
      }
    }
    const macros = { ...fileMacros, ...settingsMacros };
    const signature = JSON.stringify([macros, environments]);
    if (signature === this.macrosSignature) return false;
    this.macrosSignature = signature;
    configureMath(macros, environments);
    const names = Object.keys(macros);
    this.log.info(
      `Macros: ${names.length} (${Object.keys(settingsMacros).length} das configurações` +
        (file ? `, ${Object.keys(fileMacros).length} de ${file}` : '') +
        `)${Object.keys(environments).length ? `, ${Object.keys(environments).length} ambiente(s)` : ''}.`
    );
    return true;
  }

  /** Absolute path of the macros file (first workspace folder that has it), if any. */
  findMacrosFile(setting: string): string | undefined {
    const name = setting.trim();
    if (!name) return undefined;
    if (path.isAbsolute(name)) return fs.existsSync(name) ? name : undefined;
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (folder.uri.scheme !== 'file') continue;
      const candidate = path.join(folder.uri.fsPath, name);
      if (fs.existsSync(candidate)) return candidate;
    }
    return undefined;
  }

  host(docPath: string | undefined, resourceUri: (fsPath: string) => string | null): RenderHost {
    const index = this.index;
    return {
      docPath,
      resolveLink: (target, fromPath) => index.resolve(target, fromPath ?? docPath),
      resolveRelative: (target, fromPath) => {
        const base = fromPath ?? docPath;
        if (!base || /^[a-z][a-z0-9+.-]*:/i.test(target)) return null;
        const full = path.resolve(path.dirname(base), target.replace(/[?#].*$/, ''));
        return fs.existsSync(full) ? full : null;
      },
      readNote: (p) => readNoteText(p),
      resourceUri
    };
  }

  /** Starts MathJax and warms the parser up, so that the first view opens faster. */
  warmUp(options: PipelineOptions): void {
    const started = Date.now();
    const sample = ['# T', '', 'Texto $x^2$ e [[nota]].', '', '$$', '\\int_0^1 f(x)\\,dx', '$$', '', '- a', '', '> [!note]', '> b'].join('\n');
    try {
      renderDocumentSafe(sample, options, this.host(undefined, () => null));
      this.log.debug(`Aquecimento do MathJax e do analisador: ${Date.now() - started} ms.`);
    } catch (err) {
      this.log.warn(`Aquecimento do MathJax falhou: ${String(err)}`);
    }
  }

  render(req: RenderRequest): RenderResult {
    const host = this.host(req.docPath, req.resourceUri);
    const options: PipelineOptions = { ...req.options, loadedSections: req.loadedSections };
    const result = renderDocumentSafe(req.text, options, host);
    const s = result.stats;
    (req.quiet ? this.log.debug : this.log.info).call(this.log,
      `${req.label}: ${s.lines} linhas, ${s.blocks} blocos, ${s.formulas} fórmulas ` +
        `(${s.formulasCached} do cache) em ${s.totalMs.toFixed(0)} ms (análise ${s.parseMs.toFixed(0)} ms, MathJax ${s.mathMs.toFixed(0)} ms)` +
        (result.partial ? ', renderização por seção' : '')
    );
    for (const e of result.errors) this.log.error(`${req.label}: ${e}`);
    return result;
  }
}
