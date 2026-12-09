// Minimal integration test: starts VS Code with the extension under development and runs
// test/integration/suite.cjs inside it. Uses the installed VS Code when found (no download);
// set VSCODE_EXECUTABLE to choose another one.
import { runTests } from '@vscode/test-electron';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function installedCode() {
  if (process.env.VSCODE_EXECUTABLE) return process.env.VSCODE_EXECUTABLE;
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe'),
          path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Microsoft VS Code', 'Code.exe')
        ]
      : process.platform === 'darwin'
        ? ['/Applications/Visual Studio Code.app/Contents/MacOS/Electron']
        : ['/usr/share/code/code', '/usr/bin/code'];
  return candidates.find((c) => fs.existsSync(c));
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'olp-it-'));
const workspace = path.join(work, 'vault');
fs.cpSync(path.join(root, 'test', 'fixtures'), workspace, { recursive: true });

try {
  await runTests({
    vscodeExecutablePath: installedCode(),
    extensionDevelopmentPath: root,
    extensionTestsPath: path.join(root, 'test', 'integration', 'suite.cjs'),
    launchArgs: [
      workspace,
      '--disable-extensions',
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      `--user-data-dir=${path.join(work, 'user-data')}`,
      `--extensions-dir=${path.join(work, 'extensions')}`
    ],
    extensionTestsEnv: { OLP_WORKSPACE: workspace }
  });
  console.log('Teste de integração: OK');
} catch (err) {
  console.error('Teste de integração falhou:', err);
  process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
