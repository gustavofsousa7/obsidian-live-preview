/** Synthetic 2,000-line note with 100 formulas (50 display, 50 inline), for the performance tests. */
export function bigNote(totalLines = 2000, totalFormulas = 100): string {
  const lines: string[] = ['---', 'title: Nota longa', 'author: Teste', '---', ''];
  let formulas = 0;
  let section = 0;
  let step = 0;
  while (lines.length < totalLines) {
    step++;
    if (step % 30 === 1) {
      section++;
      lines.push(`## Seção ${section}`, '');
      continue;
    }
    if (formulas < totalFormulas && step % 4 === 0) {
      formulas++;
      if (formulas % 2 === 0) {
        lines.push(
          '$$',
          `\\int_0^{${formulas}} x^{${formulas}}\\,dx = \\frac{${formulas}^{${formulas + 1}}}{${formulas + 1}} \\label{eq:${formulas}}`,
          '$$',
          ''
        );
      } else {
        lines.push(`Pela equação, temos $a_{${formulas}} = \\sqrt{${formulas}} + \\alpha^{${formulas}}$ para todo índice.`, '');
      }
      continue;
    }
    if (step % 37 === 0) {
      lines.push('- primeiro item da lista', '- segundo item com **negrito**', '  - item aninhado', '');
      continue;
    }
    lines.push(
      'Este é um parágrafo comum de uma nota de aula, com texto corrido suficiente para ocupar uma linha inteira da coluna, ' +
        'algumas palavras longas como paralelepípedo e inconstitucionalidade, e uma referência [[Pitágoras]].',
      ''
    );
  }
  return lines.slice(0, totalLines).join('\n');
}
