/** Reads the `obsidianLive.*` settings into the options of the pipeline and of the view. */
import * as vscode from 'vscode';
import { normalizeMacroMap, type MacroMap } from './render/math';
import type {
  FeatureFlags,
  FrontmatterMode,
  NumberingMode,
  ParagraphStyle,
  PipelineOptions,
  TheoremNumbering,
  TheoremStyle
} from './render/types';
import { clampFontSize, DEFAULT_VIEW, THEMES, type ThemeName, type ViewSettings, PAGE_WIDTHS, type PageWidth } from './view/viewSettings';

export const SECTION = 'obsidianLive';

export interface Settings {
  pipeline: PipelineOptions;
  view: ViewSettings;
  maxLines: number;
  updateDelay: number;
  openByDefault: boolean;
  openByDefaultGlobs: string[];
  replaceEditorTab: boolean;
  macrosFile: string;
  settingsMacros: MacroMap;
  editor: { diagnostics: boolean; completion: boolean; links: boolean };
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Overrides chosen in the view toolbar (theme, size); cleared when the setting itself changes. */
export interface ViewOverrides {
  theme?: ThemeName;
  pageWidth?: PageWidth;
  fontSize?: number;
}

export function readSettings(overrides: ViewOverrides = {}, scope?: vscode.Uri): Settings {
  const c = vscode.workspace.getConfiguration(SECTION, scope);
  const enabled = (key: string, fallback = true) => bool(c.get(`${key}.enabled`), fallback);
  const features: FeatureFlags = {
    math: enabled('math'),
    callouts: enabled('callouts'),
    theorems: enabled('theorems'),
    wikilinks: enabled('wikilinks'),
    embeds: enabled('embeds'),
    highlight: enabled('highlight'),
    tags: enabled('tags'),
    comments: enabled('comments'),
    codeHighlight: enabled('codeHighlight'),
    hyphenation: enabled('hyphenation'),
    footnotes: bool(c.get('footnotes.endOfSection'), true)
  };
  const settingsMacros = normalizeMacroMap(c.get('math.macros'));
  const maxLines = Math.max(500, Number(c.get('maxLines')) || 20000);
  const pipeline: PipelineOptions = {
    numbering: pick<NumberingMode>(c.get('math.numbering'), ['labeled', 'all', 'off'], 'labeled'),
    numberBySection: bool(c.get('math.numberBySection'), false),
    numberSections: bool(c.get('view.numberSections'), false),
    theoremNumbering: pick<TheoremNumbering>(c.get('view.theoremNumbering'), ['shared', 'separate', 'bySection'], 'shared'),
    strictLineBreaks: bool(c.get('view.strictLineBreaks'), false),
    frontmatter: pick<FrontmatterMode>(c.get('view.frontmatter'), ['card', 'hidden'], 'card'),
    interactiveTasks: bool(c.get('view.interactiveTasks'), false),
    features,
    macros: settingsMacros,
    maxLines
  };
  const colors = c.get('callouts.colors');
  const view: ViewSettings = {
    theme: overrides.theme ?? pick<ThemeName>(c.get('view.theme'), THEMES, DEFAULT_VIEW.theme),
    pageWidth: overrides.pageWidth ?? pick<PageWidth>(c.get('view.pageWidth'), PAGE_WIDTHS, DEFAULT_VIEW.pageWidth),
    fontSize: clampFontSize(overrides.fontSize ?? (Number(c.get('view.fontSize')) || DEFAULT_VIEW.fontSize)),
    paragraphStyle: pick<ParagraphStyle>(c.get('view.paragraphStyle'), ['indent', 'spaced'], 'indent'),
    theoremStyle: pick<TheoremStyle>(c.get('view.theoremStyle'), ['plain', 'rule', 'box'], 'rule'),
    calloutColors: colors && typeof colors === 'object' && !Array.isArray(colors) ? (colors as Record<string, string>) : {},
    interactiveTasks: pipeline.interactiveTasks,
    syncScroll: bool(c.get('view.syncScroll'), true),
    hostHyphenation: features.hyphenation
  };
  const globs = c.get('view.openByDefaultGlobs');
  return {
    pipeline,
    view,
    maxLines,
    updateDelay: Math.min(2000, Math.max(0, Number(c.get('view.updateDelay') ?? 150))),
    openByDefault: bool(c.get('view.openByDefault'), false),
    openByDefaultGlobs: Array.isArray(globs) ? globs.filter((g): g is string => typeof g === 'string' && g.trim() !== '') : [],
    replaceEditorTab: bool(c.get('view.replaceEditorTab'), true),
    macrosFile: typeof c.get('math.macrosFile') === 'string' ? (c.get('math.macrosFile') as string) : 'macros.tex',
    settingsMacros,
    editor: {
      diagnostics: bool(c.get('editor.diagnostics'), true),
      completion: bool(c.get('editor.completion'), true),
      links: bool(c.get('editor.links'), true)
    }
  };
}
