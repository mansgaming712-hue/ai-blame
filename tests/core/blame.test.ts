import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { blameFile, createAttributionResolver } from '../../src/core/blame.js';
import { getCachePath } from '../../src/core/cache.js';
import { isAiBlameError } from '../../src/core/errors.js';
import { getRepoContext } from '../../src/core/git.js';
import {
  cleanTestEnv,
  createTempDir,
  createTempRepo,
  removeDirSafe,
  type TempRepo,
} from '../helpers/temp-repo.js';

describe('blameFile edge cases', () => {
  const repos: TempRepo[] = [];
  const extraDirs: string[] = [];

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.cleanup();
    }
    while (extraDirs.length > 0) {
      const d = extraDirs.pop();
      if (d) removeDirSafe(d);
    }
  });

  it('throws NOT_A_GIT_REPO with exitCode 1 outside a git repo', async () => {
    const dir = createTempDir('ai-blame-nogit-');
    extraDirs.push(dir);
    try {
      await getRepoContext(dir);
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(isAiBlameError(err)).toBe(true);
      if (isAiBlameError(err)) {
        expect(err.code).toBe('NOT_A_GIT_REPO');
        expect(err.exitCode).toBe(1);
      }
    }
  });

  it('handles empty repo with no commits', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    repo.writeFile('draft.ts', 'const x = 1;\n');
    const ctx = await getRepoContext(repo.dir);
    expect(ctx.hasCommits).toBe(false);

    const resolver = createAttributionResolver(ctx);
    const result = await blameFile(ctx, 'draft.ts', resolver, { cwd: repo.dir });
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]?.kind).toBe('unknown');
    expect(result.summary.unknown).toBe(1);
  });

  it('attributes human, ai, and mixed lines accurately and caches commits', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    repo.writeFile('app.ts', 'const a = 1;\n');
    repo.commit({ message: 'human init' });

    repo.writeFile('app.ts', 'const a = 1;\nconst b = 2;\n');
    repo.commit({
      message: 'ai addition\n\nCo-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>\n',
    });

    repo.writeFile('app.ts', 'const a = 1;\nconst b = 2;\nconst c = 3;\n');
    repo.commit({
      message: 'mixed work\n\nAI-Tool: cursor/sonnet-4 (mixed)\n',
    });

    const ctx = await getRepoContext(repo.dir);
    const resolver = createAttributionResolver(ctx);
    const result = await blameFile(ctx, 'app.ts', resolver, { cwd: repo.dir });
    resolver.persist();

    expect(result.lines).toHaveLength(3);
    expect(result.lines[0]?.kind).toBe('human');
    expect(result.lines[1]?.kind).toBe('ai');
    expect(result.lines[1]?.tool).toBe('claude-code');
    expect(result.lines[1]?.model).toBe('opus-4.6');
    expect(result.lines[2]?.kind).toBe('mixed');
    expect(result.lines[2]?.tool).toBe('cursor');
    expect(fs.existsSync(getCachePath(ctx.gitDir))).toBe(true);

    // Second run loads from cache without errors.
    const resolver2 = createAttributionResolver(ctx);
    expect(resolver2.getCachedCount()).toBe(3);
  });

  it('handles shallow clones cleanly', async () => {
    const upstream = createTempRepo();
    repos.push(upstream);

    upstream.writeFile('file.ts', 'line1\n');
    upstream.commit({ message: 'c1' });
    upstream.writeFile('file.ts', 'line1\nline2\n');
    upstream.commit({
      message: 'c2\n\nAI-Tool: codex\n',
    });

    const cloneParent = createTempDir('ai-blame-shallow-');
    extraDirs.push(cloneParent);
    const shallowDir = path.join(cloneParent, 'repo');

    execFileSync(
      'git',
      ['clone', '--depth', '1', pathToFileURL(upstream.dir).toString(), shallowDir],
      {
        env: cleanTestEnv(),
        encoding: 'utf8',
        windowsHide: true,
      },
    );

    const ctx = await getRepoContext(shallowDir);
    expect(ctx.isShallow).toBe(true);
    const resolver = createAttributionResolver(ctx);
    const res = await blameFile(ctx, 'file.ts', resolver, { cwd: shallowDir });
    expect(res.isShallow).toBe(true);
    expect(res.lines).toHaveLength(2);
    expect(res.lines[0]?.kind).toBe('ai');
    expect(res.lines[0]?.tool).toBe('codex');
  });

  it('preserves attribution across git mv renames', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    repo.writeFile('old.ts', 'export const k = 1;\n');
    repo.commit({ message: 'add via ai\n\nAI-Tool: antigravity/gemini-4\n' });

    repo.git('mv', 'old.ts', 'new.ts');
    repo.commit({ message: 'rename file' });

    const ctx = await getRepoContext(repo.dir);
    const resolver = createAttributionResolver(ctx);
    const res = await blameFile(ctx, 'new.ts', resolver, { cwd: repo.dir });
    expect(res.lines).toHaveLength(1);
    expect(res.lines[0]?.kind).toBe('ai');
    expect(res.lines[0]?.tool).toBe('antigravity');
  });

  it('detects binary files without blaming raw binary content', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x0d]);
    repo.writeFile('image.png', buf);
    repo.commit({ message: 'add binary' });

    const ctx = await getRepoContext(repo.dir);
    const resolver = createAttributionResolver(ctx);
    const res = await blameFile(ctx, 'image.png', resolver, { cwd: repo.dir });
    expect(res.isBinary).toBe(true);
    expect(res.lines).toEqual([]);
  });

  it('handles CRLF files without trailing carriage return artifacts', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    repo.writeFile('win.txt', 'alpha\r\nbeta\r\n');
    repo.commit({ message: 'crlf commit\n\nAI-Tool: copilot\n' });

    const ctx = await getRepoContext(repo.dir);
    const resolver = createAttributionResolver(ctx);
    const res = await blameFile(ctx, 'win.txt', resolver, { cwd: repo.dir });
    expect(res.lines.map((l) => l.content)).toEqual(['alpha', 'beta']);
    expect(res.lines[0]?.tool).toBe('copilot');
  });

  it('handles unicode paths, spaces in paths, and Windows backslash input paths', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    const rel = 'src/café folder/hello world.ts';
    repo.writeFile(rel, 'export const hi = "你好";\n');
    repo.commit({ message: 'unicode & spaces\n\nAI-Tool: windsurf\n' });

    const ctx = await getRepoContext(repo.dir);
    const resolver = createAttributionResolver(ctx);
    const winInput = rel.replace(/\//g, '\\');
    const res = await blameFile(ctx, winInput, resolver, { cwd: repo.dir });
    expect(res.filePath).toBe(rel);
    expect(res.lines[0]?.content).toBe('export const hi = "你好";');
    expect(res.lines[0]?.tool).toBe('windsurf');
  });

  it('streams very large files (15,000 lines) cleanly', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    const lineCount = 15_000;
    const big =
      Array.from({ length: lineCount }, (_, i) => `export const n${i} = ${i};`).join('\n') + '\n';
    repo.writeFile('big.ts', big);
    repo.commit({ message: 'big ai file\n\nAI-Tool: claude-code\n' });

    const ctx = await getRepoContext(repo.dir);
    const resolver = createAttributionResolver(ctx);
    const res = await blameFile(ctx, 'big.ts', resolver, { cwd: repo.dir });
    expect(res.lines).toHaveLength(lineCount);
    expect(res.lines[0]?.lineNumber).toBe(1);
    expect(res.lines[lineCount - 1]?.lineNumber).toBe(lineCount);
    expect(res.summary.ai).toBe(lineCount);
  });

  it('handles merge commits and detached HEAD', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    repo.writeFile('m.ts', 'base\n');
    repo.commit({ message: 'base' });

    repo.git('checkout', '-b', 'feature');
    repo.writeFile('m.ts', 'base\nfrom-ai\n');
    repo.commit({ message: 'ai branch\n\nAI-Tool: aider/gpt-4o\n' });

    repo.git('checkout', 'main');
    repo.writeFile('other.ts', 'other\n');
    repo.commit({ message: 'main edit' });

    repo.git('merge', '--no-ff', 'feature', '-m', 'merge feature');
    const mergeHash = repo.git('rev-parse', 'HEAD').trim();

    // Detach HEAD onto the merge commit.
    repo.git('checkout', mergeHash);

    const ctx = await getRepoContext(repo.dir);
    expect(ctx.branch).toBeNull();
    const resolver = createAttributionResolver(ctx);
    const res = await blameFile(ctx, 'm.ts', resolver, { cwd: repo.dir });
    expect(res.lines).toHaveLength(2);
    expect(res.lines[0]?.kind).toBe('human');
    expect(res.lines[1]?.kind).toBe('ai');
    expect(res.lines[1]?.tool).toBe('aider');
    expect(res.lines[1]?.model).toBe('gpt-4o');
  });

  it('rejects path traversal outside repo root', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    repo.writeFile('a.txt', 'ok\n');
    repo.commit({ message: 'init' });

    const ctx = await getRepoContext(repo.dir);
    const resolver = createAttributionResolver(ctx);
    await expect(
      blameFile(ctx, '../outside.txt', resolver, { cwd: repo.dir }),
    ).rejects.toMatchObject({
      code: 'PATH_OUTSIDE_REPO',
    });
  });

  it('handles 0-byte empty tracked files cleanly', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    repo.writeFile('empty.txt', '');
    repo.commit({ message: 'add empty file' });

    const ctx = await getRepoContext(repo.dir);
    const resolver = createAttributionResolver(ctx);
    const res = await blameFile(ctx, 'empty.txt', resolver, { cwd: repo.dir });
    expect(res.isBinary).toBe(false);
    expect(res.lines).toEqual([]);
    expect(res.summary.total).toBe(0);
  });
});
