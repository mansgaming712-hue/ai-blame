import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AiBlameError } from './errors.js';
import type { RepoContext } from './types.js';

export interface GitRunResult {
  stdout: Buffer;
  stderr: string;
  exitCode: number;
}

export interface GitRunOptions {
  cwd: string;
  input?: string | Buffer;
  allowNonZero?: boolean;
  maxBuffer?: number;
}

const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;

function buildGitEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    LC_ALL: 'C',
    LANG: 'C',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
  };
}

export function runGit(args: readonly string[], options: GitRunOptions): Promise<GitRunResult> {
  const fullArgs = ['-c', 'core.quotepath=false', ...args];
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      fullArgs,
      {
        cwd: options.cwd,
        env: buildGitEnv(),
        encoding: 'buffer',
        maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER,
        shell: false,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const stderrText = stderr.toString('utf8');
        if (error) {
          const rawCode: unknown = error.code;
          const codeValue = typeof rawCode === 'number' ? rawCode : 1;
          if (rawCode === 'ENOENT') {
            reject(
              new AiBlameError(
                'GIT_ERROR',
                'git executable not found. Please install Git and ensure it is in your PATH.',
              ),
            );
            return;
          }
          if (options.allowNonZero) {
            resolve({ stdout, stderr: stderrText, exitCode: codeValue });
            return;
          }
          reject(
            new AiBlameError(
              'GIT_ERROR',
              `git ${args.slice(0, 3).join(' ')} failed: ${stderrText.trim() || error.message}`,
            ),
          );
          return;
        }
        resolve({ stdout, stderr: stderrText, exitCode: 0 });
      },
    );

    if (options.input !== undefined && child.stdin) {
      child.stdin.on('error', () => {
        // Ignore EPIPE when git exits early without consuming all stdin.
      });
      child.stdin.end(options.input);
    }
  });
}

export function spawnGitStream(args: readonly string[], cwd: string) {
  const fullArgs = ['-c', 'core.quotepath=false', ...args];
  return spawn('git', fullArgs, {
    cwd,
    env: buildGitEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    windowsHide: true,
  });
}

export function safeRealpath(targetPath: string): string {
  try {
    return fs.realpathSync.native(targetPath);
  } catch {
    const resolved = path.resolve(targetPath);
    const parent = path.dirname(resolved);
    if (parent === resolved) {
      return resolved;
    }
    try {
      const realParent = safeRealpath(parent);
      return path.join(realParent, path.basename(resolved));
    } catch {
      return resolved;
    }
  }
}

export function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function normalizeForComparison(filePath: string): string {
  const normalized = path.normalize(filePath);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function resolveRepoRelativePath(
  repoRoot: string,
  inputPath: string,
  cwd: string = process.cwd(),
): { absolutePath: string; relPosixPath: string } {
  const realRoot = safeRealpath(repoRoot);
  // Normalize Windows-style backslashes in relative inputs even on POSIX systems.
  const normalizedInput =
    process.platform === 'win32' ? inputPath : inputPath.replace(/\\/g, path.sep);
  const candidate = path.isAbsolute(normalizedInput)
    ? normalizedInput
    : path.resolve(cwd, normalizedInput);
  const realCandidate = safeRealpath(candidate);

  const cmpRoot = normalizeForComparison(realRoot);
  const cmpCandidate = normalizeForComparison(realCandidate);

  const relCmp = path.relative(cmpRoot, cmpCandidate);
  if (relCmp.startsWith('..') || path.isAbsolute(relCmp)) {
    throw new AiBlameError(
      'PATH_OUTSIDE_REPO',
      `Path "${inputPath}" is outside the git repository (${realRoot}).`,
    );
  }

  const relActual = path.relative(realRoot, realCandidate);
  return {
    absolutePath: realCandidate,
    relPosixPath: toPosixPath(relActual),
  };
}

export async function getRepoContext(cwd: string = process.cwd()): Promise<RepoContext> {
  const targetCwd = safeRealpath(cwd);
  const topRes = await runGit(['rev-parse', '--show-toplevel'], {
    cwd: targetCwd,
    allowNonZero: true,
  });

  if (topRes.exitCode !== 0) {
    throw new AiBlameError(
      'NOT_A_GIT_REPO',
      `Not a git repository (or any parent directory): ${targetCwd}. Run ai-blame inside a git repository.`,
    );
  }

  const repoRootRaw = topRes.stdout.toString('utf8').trim();
  const repoRoot = safeRealpath(repoRootRaw);

  const gitDirRes = await runGit(['rev-parse', '--git-dir'], { cwd: repoRoot });
  const gitDirRaw = gitDirRes.stdout.toString('utf8').trim();
  const gitDir = safeRealpath(
    path.isAbsolute(gitDirRaw) ? gitDirRaw : path.resolve(repoRoot, gitDirRaw),
  );

  const hooksPathRes = await runGit(['config', '--get', 'core.hooksPath'], {
    cwd: repoRoot,
    allowNonZero: true,
  });
  let hooksDir = path.join(gitDir, 'hooks');
  if (hooksPathRes.exitCode === 0) {
    const customHooksPath = hooksPathRes.stdout.toString('utf8').trim();
    if (customHooksPath.length > 0) {
      hooksDir = path.isAbsolute(customHooksPath)
        ? customHooksPath
        : path.resolve(repoRoot, customHooksPath);
    }
  }

  const shallowRes = await runGit(['rev-parse', '--is-shallow-repository'], {
    cwd: repoRoot,
    allowNonZero: true,
  });
  const isShallow =
    shallowRes.exitCode === 0 && shallowRes.stdout.toString('utf8').trim() === 'true';

  const headRes = await runGit(['rev-parse', '--verify', 'HEAD'], {
    cwd: repoRoot,
    allowNonZero: true,
  });
  const hasCommits = headRes.exitCode === 0;

  let branch: string | null = null;
  const branchRes = await runGit(['symbolic-ref', '--quiet', '--short', 'HEAD'], {
    cwd: repoRoot,
    allowNonZero: true,
  });
  if (branchRes.exitCode === 0) {
    const name = branchRes.stdout.toString('utf8').trim();
    branch = name.length > 0 ? name : null;
  }

  return {
    repoRoot,
    gitDir,
    hooksDir,
    isShallow,
    branch,
    hasCommits,
  };
}

export async function listTrackedFiles(
  repoRoot: string,
  scopeRelPosix?: string,
): Promise<string[]> {
  const args = ['ls-files', '-z'];
  if (scopeRelPosix && scopeRelPosix.length > 0) {
    args.push('--', scopeRelPosix);
  }
  const res = await runGit(args, { cwd: repoRoot });
  const raw = res.stdout.toString('utf8');
  if (raw.length === 0) {
    return [];
  }
  const parts = raw.split('\0').filter((p) => p.length > 0);
  // Deduplicate entries that git ls-files may emit multiple times during merge conflicts.
  return Array.from(new Set(parts.map(toPosixPath)));
}

export function isBinaryFile(absolutePath: string): boolean {
  const SAMPLE_BYTES = 8192;
  let fd: number | null = null;
  try {
    fd = fs.openSync(absolutePath, 'r');
    const buf = Buffer.alloc(SAMPLE_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, SAMPLE_BYTES, 0);
    for (let i = 0; i < bytesRead; i++) {
      if (buf[i] === 0) {
        return true;
      }
    }
    return false;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw err;
  } finally {
    if (fd !== null) {
      fs.closeSync(fd);
    }
  }
}

export async function isFileTracked(repoRoot: string, relPosixPath: string): Promise<boolean> {
  const res = await runGit(['ls-files', '--error-unmatch', '--', relPosixPath], {
    cwd: repoRoot,
    allowNonZero: true,
  });
  return res.exitCode === 0;
}
