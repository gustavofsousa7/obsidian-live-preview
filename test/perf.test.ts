/**
 * Performance targets: a 2,000-line note with 100 formulas renders in under 1 s on first open
 * (MathJax start-up included) and re-renders in under 200 ms after a one-paragraph change.
 * The measured times are printed. Shared CI runners are slower and noisier than a desktop, so
 * there the limits are doubled (the targets themselves refer to a desktop PC).
 */
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderDocument } from '../src/render/pipeline';
import { DEFAULT_OPTIONS } from '../src/render/types';
import { folderHost } from './helpers/host';
import { bigNote } from './dev/bigNote';

const vault = path.join(__dirname, 'fixtures', 'vault');
const slack = process.env.CI ? 2 : 1;

describe('performance', () => {
  const text = bigNote();
  const host = folderHost(vault, path.join(vault, 'Longa.md'));

  it('uses a note of the expected size', () => {
    expect(text.split('\n').length).toBe(2000);
  });

  it('renders 2,000 lines with 100 formulas in under 1 s, cold', () => {
    const started = performance.now();
    const r = renderDocument(text, DEFAULT_OPTIONS, host);
    const ms = performance.now() - started;
    console.log(`primeira renderização: ${ms.toFixed(0)} ms, ${r.stats.blocks} blocos, ${r.stats.formulas} fórmulas`);
    expect(r.stats.formulas).toBe(100);
    expect(ms).toBeLessThan(1000 * slack);
  });

  it('re-renders after a one-paragraph change in under 200 ms', () => {
    renderDocument(text, DEFAULT_OPTIONS, host);
    const times: number[] = [];
    for (let i = 0; i < 6; i++) {
      const changed = text.replace('Este é um parágrafo comum', `Este é um parágrafo alterado ${i}`);
      const started = performance.now();
      const r = renderDocument(changed, DEFAULT_OPTIONS, host);
      times.push(performance.now() - started);
      expect(r.stats.formulasCached).toBe(100);
    }
    const sorted = [...times].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    console.log(`atualizações: ${times.map((t) => t.toFixed(0)).join(' / ')} ms (mediana ${median.toFixed(0)} ms)`);
    expect(median).toBeLessThan(200 * slack);
  });
});
