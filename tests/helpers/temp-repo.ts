import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface TempRepo {
  dir: string;
  git: (...args: string[]) => string;
  writeFile: (relPath: string, content: string | Buffer) => string;
  commit: (options: {
    message: string;
    authorName?: string;
    authorEmail?: string;
    committerName?: string;
    committerEmail?: string;
    date?: string;
    addAll?: boolean;
  }) => string;
  cleanup: () => void;
}

const AI_ENV_PREFIXES = [
  'CLAUDE',
  'CURSOR',
  'ANTIGRAVITY',
  'AGY',
  'AIDER',
  'CODEX',
  'COPILOT',
  'GITHUB_COPILOT',
  'WINDSURF',
  'CODEIUM',
  'AI_BLAME_',
];

export function cleanTestEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (AI_ENV_PREFIXES.some((prefix) => k.toUpperCase().startsWith(prefix))) {
      continue;
    }
    env[k] = v;
  }
  return {
    ...env,
    LC_ALL: 'C',
    LANG: 'C',
    GIT_TERMINAL_PROMPT: '0',
    ...extra,
  };
}

export function createTempDir(prefix = 'ai-blame-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeDirSafe(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

export function createTempRepo(initRepo = true): TempRepo {
  const dir = createTempDir();

  const git = (...args: string[]): string => {
    return execFileSync('git', args, {
      cwd: dir,
      env: cleanTestEnv(),
      encoding: 'utf8',
      windowsHide: true,
    });
  };

  if (initRepo) {
    git('init', '-b', 'main');
    git('config', 'user.name', 'Test Human');
    git('config', 'user.email', 'human@example.com');
    git('config', 'core.autocrlf', 'false');
    git('config', 'commit.gpgsign', 'false');
  }

  const writeFile = (relPath: string, content: string | Buffer): string => {
    const abs = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
    return abs;
  };

  const commit = (options: {
    message: string;
    authorName?: string;
    authorEmail?: string;
    committerName?: string;
    committerEmail?: string;
    date?: string;
    addAll?: boolean;
  }): string => {
    if (options.addAll !== false) {
      git('add', '-A');
    }
    const env = cleanTestEnv({
      GIT_AUTHOR_NAME: options.authorName ?? 'Test Human',
      GIT_AUTHOR_EMAIL: options.authorEmail ?? 'human@example.com',
      GIT_COMMITTER_NAME: options.committerName ?? options.authorName ?? 'Test Human',
      GIT_COMMITTER_EMAIL: options.committerEmail ?? options.authorEmail ?? 'human@example.com',
      GIT_AUTHOR_DATE: options.date ?? '2026-01-15T12:00:00Z',
      GIT_COMMITTER_DATE: options.date ?? '2026-01-15T12:00:00Z',
    });
    execFileSync('git', ['commit', '--allow-empty', '-m', options.message], {
      cwd: dir,
      env,
      encoding: 'utf8',
      windowsHide: true,
    });
    return git('rev-parse', 'HEAD').trim();
  };

  return {
    dir,
    git,
    writeFile,
    commit,
    cleanup: () => removeDirSafe(dir),
  };
}
