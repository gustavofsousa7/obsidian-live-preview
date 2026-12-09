/** Development helper: times the pipeline on the synthetic big note (run via scripts/profile.mjs). */
import * as path from 'node:path';
import { renderDocument } from '../../src/render/pipeline';
import { DEFAULT_OPTIONS } from '../../src/render/types';
import { folderHost } from '../helpers/host';
import { bigNote } from './bigNote';

const vault = path.resolve('test/fixtures/vault');
const host = folderHost(vault, path.join(vault, 'Longa.md'));
const text = bigNote();
const runs = Number(process.argv[2] ?? 5);
for (let i = 0; i < runs; i++) {
  const t = i % 2 ? text.replace('Este é um parágrafo comum', 'Este é um parágrafo ALTERADO') : text;
  const started = performance.now();
  const r = renderDocument(t, DEFAULT_OPTIONS, host);
  const s = r.stats;
  console.log(
    `run ${i}: total ${(performance.now() - started).toFixed(0)} ms (stats ${s.totalMs.toFixed(0)}, parse ${s.parseMs.toFixed(0)}, math ${s.mathMs.toFixed(0)}), ${s.blocks} blocks, ${s.formulas} formulas (${s.formulasCached} cached)`
  );
}
