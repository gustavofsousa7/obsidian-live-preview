// Checks, packages and installs the extension in the VS Code of this computer.
// Usage: npm run install:local            (type check, unit tests, package, install, verify)
//        npm run install:local -- --skip-tests
// Afterwards run "Developer: Reload Window" in VS Code.
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const id = `${pkg.publisher}.${pkg.name}`;
const vsix = path.join(root, `${pkg.name}-${pkg.version}.vsix`);
const skipTests = process.argv.includes('--skip-tests');

/** Quotes an argument for the shell (paths with spaces). */
function quote(arg) {
  return /[\s&|<>^()]/.test(arg) ? `"${arg}"` : arg;
}

/** Runs a command through the shell (needed for .cmd files on Windows); stops on failure. */
function run(command, args, capture = false) {
  const line = [quote(command), ...args.map(quote)].join(' ');
  console.log(`\n> ${line}`);
  const result = spawnSync(line, {
    cwd: root,
    shell: true,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8'
  });
  if (result.status !== 0) {
    console.error(`\nFalhou (código ${result.status ?? result.signal}): ${line}`);
    process.exit(1);
  }
  return result.stdout ?? '';
}

/** Does `command --version` work? */
function works(command) {
  const result = spawnSync(`${quote(command)} --version`, { shell: true, stdio: 'ignore' });
  return result.status === 0;
}

/** The `code` command line launcher: on the PATH or in the usual install folders. */
function findCode() {
  if (works('code')) return 'code';
  const env = process.env;
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd'),
          path.join(env.ProgramFiles ?? 'C:/Program Files', 'Microsoft VS Code', 'bin', 'code.cmd'),
          path.join(env['ProgramFiles(x86)'] ?? 'C:/Program Files (x86)', 'Microsoft VS Code', 'bin', 'code.cmd')
        ]
      : process.platform === 'darwin'
        ? ['/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code', path.join(env.HOME ?? '', 'Applications/Visual Studio Code.app/Contents/Resources/app/bin/code')]
        : ['/usr/share/code/bin/code', '/usr/bin/code', '/snap/bin/code'];
  return candidates.find((c) => fs.existsSync(c) && works(c));
}

if (!skipTests) {
  run('npx', ['tsc', '--noEmit', '-p', '.']);
  run('npx', ['vitest', 'run']);
}

// `vsce package` runs the production build (vscode:prepublish) before packaging.
run('npx', ['@vscode/vsce', 'package', '--no-dependencies', '--allow-missing-repository', '--out', vsix]);

const code = findCode();
if (!code) {
  console.error(
    '\nO comando "code" não foi encontrado. Instale manualmente: no VS Code, paleta de comandos › ' +
      `"Extensions: Install from VSIX..." e escolha:\n  ${vsix}`
  );
  process.exit(1);
}

run(code, ['--install-extension', vsix, '--force']);
const list = run(code, ['--list-extensions', '--show-versions'], true);
const installed = list.split(/\r?\n/).find((l) => l.toLowerCase().startsWith(`${id.toLowerCase()}@`));
if (!installed) {
  console.error(`\nA extensão ${id} não aparece em "code --list-extensions".`);
  process.exit(1);
}
console.log(`\nInstalada: ${installed}`);
console.log('No VS Code, execute "Developer: Reload Window", abra test/fixtures/showcase.md e pressione Ctrl+Alt+V.');
