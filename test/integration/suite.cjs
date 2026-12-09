// Runs inside the VS Code extension host (see runTest.mjs). Plain Node assertions, no framework.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what, predicate, timeout = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await predicate()) return;
    await sleep(100);
  }
  throw new Error(`Tempo esgotado esperando: ${what}`);
}

async function step(name, fn) {
  const started = Date.now();
  await fn();
  console.log(`  ✓ ${name} (${Date.now() - started} ms)`);
}

exports.run = async function run() {
  const workspace = process.env.OLP_WORKSPACE;
  const showcase = path.join(workspace, 'showcase.md');
  const original = fs.readFileSync(showcase, 'utf8');
  // Compare URIs, not paths: VS Code writes the drive letter in lower case.
  const isShowcase = (uri) => uri.toString() === vscode.Uri.file(showcase).toString();
  const ext = vscode.extensions.getExtension('gustavofsousa7.obsidian-live-preview');
  assert.ok(ext, 'extensão não encontrada');
  const api = await ext.activate();
  const { manager } = api;

  await step('registra os comandos e as configurações', async () => {
    const commands = await vscode.commands.getCommands(true);
    for (const c of ext.packageJSON.contributes.commands) assert.ok(commands.includes(c.command), c.command);
    const config = vscode.workspace.getConfiguration('obsidianLive');
    assert.equal(config.get('view.theme'), 'paper');
    assert.equal(config.get('math.numbering'), 'labeled');
    assert.equal(config.get('view.openByDefault'), false);
  });

  const doc = await vscode.workspace.openTextDocument(showcase);
  const editor = await vscode.window.showTextDocument(doc, { preview: false });

  await step('alterna para a visualização na mesma aba (Ctrl+Alt+V)', async () => {
    await vscode.commands.executeCommand('obsidianLive.toggle');
    await waitFor('painel', () => manager.allPanels.length === 1 && manager.allPanels[0].renderCount > 0);
    const panel = manager.allPanels[0];
    assert.equal(panel.mode, 'replace');
    assert.equal(panel.viewColumn, editor.viewColumn);
    assert.ok(panel.lastBlockCount > 50, `blocos: ${panel.lastBlockCount}`);
    assert.deepEqual(panel.lastErrors, []);
    assert.equal(panel.panel.title, 'Visualização: showcase.md');
    const textTabs = vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .filter((t) => t.input instanceof vscode.TabInputText && isShowcase(t.input.uri));
    assert.equal(textTabs.length, 0, 'a aba de texto deveria ter sido substituída');
  });

  await step('carrega as fontes Latin Modern no painel (Fase 0)', async () => {
    const panel = manager.allPanels[0];
    await waitFor('relatório do painel', () => panel.lastProbe !== undefined);
    const { hyphensAuto, fonts } = panel.lastProbe;
    console.log(`    hifenização nativa pt-BR: ${hyphensAuto ? 'disponível' : 'indisponível'}; fontes: ${fonts.join(', ')}`);
    assert.ok(fonts.some((f) => /LMRoman10/i.test(f)), fonts.join(', '));
  });

  await step('segue um wikilink em modo de visualização e volta', async () => {
    const panel = manager.allPanels[0];
    const before = panel.renderCount;
    manager.onPanelMessage(panel, { type: 'openWikilink', target: 'Pitágoras', anchor: '', inEditor: false, unresolved: false });
    await waitFor('nota ligada', () => panel.uri.fsPath.endsWith('Pitágoras.md') && panel.renderCount > before);
    assert.deepEqual(panel.lastErrors, []);
    await panel.goBack();
    await waitFor('volta à nota anterior', () => isShowcase(panel.uri));
  });

  await step('não grava a tarefa com as tarefas interativas desligadas', async () => {
    const panel = manager.allPanels[0];
    const line = doc.getText().split('\n').findIndex((l) => l.startsWith('- [ ] '));
    assert.ok(line > 0);
    manager.onPanelMessage(panel, { type: 'toggleTask', line });
    await sleep(400);
    assert.ok(doc.lineAt(line).text.startsWith('- [ ] '));
    assert.equal(doc.isDirty, false);
  });

  await step('volta à edição', async () => {
    await vscode.commands.executeCommand('obsidianLive.toggle');
    await waitFor('editor', () => manager.allPanels.length === 0 && vscode.window.activeTextEditor && isShowcase(vscode.window.activeTextEditor.document.uri));
  });

  await step('abre ao lado e acompanha edições não salvas', async () => {
    await vscode.commands.executeCommand('obsidianLive.openBeside');
    await waitFor('painel ao lado', () => manager.allPanels.length === 1 && manager.allPanels[0].renderCount > 0);
    const panel = manager.allPanels[0];
    assert.equal(panel.mode, 'beside');
    const before = panel.renderCount;
    const active = vscode.window.visibleTextEditors.find((e) => isShowcase(e.document.uri));
    assert.ok(active, 'editor visível');
    await active.edit((b) => b.insert(new vscode.Position(active.document.lineCount, 0), '\n\nParágrafo novo com $e^{i\\pi} + 1 = 0$.\n'));
    await waitFor('atualização', () => panel.renderCount > before);
    assert.deepEqual(panel.lastErrors, []);
    assert.ok(active.document.isDirty, 'a edição continua não salva');
    assert.equal(fs.readFileSync(showcase, 'utf8'), original, 'a extensão não pode gravar o arquivo');
  });

  await step('leva o editor à linha do duplo clique', async () => {
    const panel = manager.allPanels[0];
    manager.onPanelMessage(panel, { type: 'revealLine', line: 120 });
    await waitFor('editor na linha 121', () => {
      const e = vscode.window.activeTextEditor;
      return e && isShowcase(e.document.uri) && e.selection.active.line === 120;
    });
  });

  await step('oferece rótulos e notas no autocompletar', async () => {
    const active = vscode.window.visibleTextEditors.find((e) => isShowcase(e.document.uri));
    const end = active.document.lineCount;
    await active.edit((b) => b.insert(new vscode.Position(end, 0), '\nVer \\eqref{'));
    const pos = new vscode.Position(active.document.lineCount - 1, 'Ver \\eqref{'.length);
    const labels = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', active.document.uri, pos, '{');
    const names = labels.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
    assert.ok(names.includes('eq:limite-fundamental'), names.join(', '));
    await active.edit((b) => b.insert(new vscode.Position(active.document.lineCount - 1, 'Ver \\eqref{'.length), '}\n[['));
    const pos2 = new vscode.Position(active.document.lineCount - 1, 2);
    const notes = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', active.document.uri, pos2, '[');
    const noteNames = notes.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
    assert.ok(noteNames.includes('Pitágoras'), noteNames.slice(0, 20).join(', '));
  });

  await step('torna os wikilinks clicáveis no editor', async () => {
    const links = await vscode.commands.executeCommand('vscode.executeLinkProvider', doc.uri);
    const targets = links.map((l) => l.target && l.target.fsPath).filter(Boolean);
    assert.ok(targets.some((t) => t.endsWith('Pitágoras.md')), targets.join(', '));
  });

  await step('fecha sem gravar nada', async () => {
    for (const panel of manager.allPanels) panel.dispose();
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    assert.equal(fs.readFileSync(showcase, 'utf8'), original);
  });
};
