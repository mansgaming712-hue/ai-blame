import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function assertOk(label, status, stderr) {
  if (status !== 0) {
    throw new Error(`${label} failed (exit ${status}): ${stderr}`);
  }
}

function runNpm(args, cwd) {
  if (process.platform === 'win32') {
    return execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm', ...args], {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
    });
  }
  return execFileSync('npm', args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
}

function main() {
  const repoRoot = process.cwd();
  const packOutput = runNpm(['pack', '--silent'], repoRoot).trim();
  const packLines = packOutput
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.endsWith('.tgz'));
  const filename = packLines[packLines.length - 1] ?? null;
  if (!filename) {
    throw new Error(`Unexpected npm pack output: ${packOutput}`);
  }
  const absTgzPath = path.resolve(repoRoot, filename);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-blame-pack-'));

  try {
    const installDir = path.join(tmpRoot, 'install');
    const sampleRepo = path.join(tmpRoot, 'sample-repo');
    fs.mkdirSync(installDir, { recursive: true });
    fs.mkdirSync(sampleRepo, { recursive: true });

    // Install packed tarball into an isolated directory outside this repo.
    runNpm(['install', '--no-save', '--ignore-scripts', absTgzPath], installDir);

    const packedCliJs = path.join(installDir, 'node_modules', 'ai-blame', 'dist', 'cli.js');
    if (!fs.existsSync(packedCliJs)) {
      throw new Error(`Packed CLI entry missing at ${packedCliJs}`);
    }

    const binPath = path.join(
      installDir,
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'ai-blame.cmd' : 'ai-blame',
    );
    if (!fs.existsSync(binPath)) {
      throw new Error(`Packed bin shim missing at ${binPath}`);
    }

    // Create a minimal sample git repo with 1 human commit + 1 AI commit.
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: sampleRepo,
        encoding: 'utf8',
        windowsHide: true,
      });

    git('init', '-b', 'main');
    git('config', 'user.name', 'Pack Tester');
    git('config', 'user.email', 'tester@example.com');
    git('config', 'core.autocrlf', 'false');
    git('config', 'commit.gpgsign', 'false');

    fs.writeFileSync(path.join(sampleRepo, 'hello.ts'), 'export const human = 1;\n', 'utf8');
    git('add', 'hello.ts');
    git('commit', '-m', 'human commit');

    fs.writeFileSync(
      path.join(sampleRepo, 'hello.ts'),
      'export const human = 1;\nexport const ai = 2;\n',
      'utf8',
    );
    git('add', 'hello.ts');
    git('commit', '-m', 'ai commit\n\nAI-Tool: claude-code/opus-4.6');

    const runCli = (args, label) => {
      const res = spawnSync(process.execPath, [packedCliJs, ...args], {
        cwd: sampleRepo,
        encoding: 'utf8',
        windowsHide: true,
      });
      assertOk(label, res.status ?? 1, res.stderr ?? '');
      return res.stdout ?? '';
    };

    const ver = runCli(['--version'], '--version').trim();
    if (!/^\d+\.\d+\.\d+$/.test(ver)) {
      throw new Error(`Unexpected --version output: ${ver}`);
    }
    const help = runCli(['--help'], '--help');
    if (!help.includes('Examples:')) {
      throw new Error('Missing Examples in --help output');
    }

    const blameOut = runCli(['hello.ts', '--no-color'], 'blame default');
    if (!blameOut.includes('claude-code/opus-4.6')) {
      throw new Error(`Unexpected blame output: ${blameOut}`);
    }
    runCli(['blame', 'hello.ts', '--no-color'], 'blame explicit');

    const statsOut = runCli(['stats', '--no-color'], 'stats');
    if (!statsOut.includes('50.0%')) {
      throw new Error(`Unexpected stats output: ${statsOut}`);
    }

    const htmlPath = path.join(tmpRoot, 'report.html');
    runCli(['report', '--html', htmlPath], 'report --html');
    if (!fs.readFileSync(htmlPath, 'utf8').includes('<svg')) {
      throw new Error('HTML report missing inline SVG');
    }

    const jsonOut = runCli(['report', '--json'], 'report --json');
    const jsonParsed = JSON.parse(jsonOut);
    if (jsonParsed.summary?.aiPercent !== 50) {
      throw new Error(`Unexpected report --json summary: ${JSON.stringify(jsonParsed.summary)}`);
    }

    const badgePath = path.join(tmpRoot, 'badge.svg');
    runCli(['badge', '--out', badgePath], 'badge --out');
    if (!fs.readFileSync(badgePath, 'utf8').includes('50%')) {
      throw new Error('Badge SVG missing 50%');
    }

    const diffOut = runCli(['diff', '--markdown'], 'diff --markdown');
    if (!diffOut.includes('<!-- ai-blame-sticky-comment -->')) {
      throw new Error('Diff markdown missing sticky comment marker');
    }

    runCli(['install-hook'], 'install-hook');
    if (!fs.existsSync(path.join(sampleRepo, '.git', 'hooks', 'prepare-commit-msg'))) {
      throw new Error('Hook was not installed');
    }
    runCli(['uninstall-hook'], 'uninstall-hook');
    if (fs.existsSync(path.join(sampleRepo, '.git', 'hooks', 'prepare-commit-msg'))) {
      throw new Error('Hook was not removed');
    }

    // Also test the installed bin shim directly.
    const shimRes =
      process.platform === 'win32'
        ? spawnSync('cmd.exe', ['/d', '/s', '/c', binPath, '--version'], {
            cwd: sampleRepo,
            encoding: 'utf8',
            windowsHide: true,
          })
        : spawnSync(binPath, ['--version'], {
            cwd: sampleRepo,
            encoding: 'utf8',
            windowsHide: true,
          });
    assertOk('bin shim --version', shimRes.status ?? 1, shimRes.stderr ?? '');

    console.log(`verify-pack OK: all commands verified from ${filename} (v${ver})`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    fs.rmSync(absTgzPath, { force: true });
  }
}

main();
