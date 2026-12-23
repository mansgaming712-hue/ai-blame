import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCounts } from '../../src/core/blame.js';
import { parseNulCommitLog } from '../../src/core/commits.js';
import { defaultConfig } from '../../src/core/config.js';
import { buildDetectorList, classifyCommit } from '../../src/core/detectors.js';
import { computeDiffStats, parseUnifiedZeroDiff } from '../../src/core/diff.js';
import { getRepoContext } from '../../src/core/git.js';
import { computeRepoStats } from '../../src/core/stats.js';
import type { CommitInfo, DiffStats, RepoStats } from '../../src/core/types.js';
import { formatDiffMarkdown, formatStatsOutput } from '../../src/render/format.js';
import { cleanTestEnv, createTempRepo, type TempRepo } from '../helpers/temp-repo.js';

const CLI_PATH = path.resolve(process.cwd(), 'dist/cli.js');

describe('Phase 5 bug-hunt regression tests', () => {
  const repos: TempRepo[] = [];

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.cleanup();
    }
  });

  it('detects Windsurf and Cascade Co-Authored-By trailer values without key prefix', () => {
    const detectors = buildDetectorList();
    const base: CommitInfo = {
      hash: 'a'.repeat(40),
      shortHash: 'aaaaaaa',
      authorName: 'Jane',
      authorEmail: 'jane@example.com',
      committerName: 'Jane',
      committerEmail: 'jane@example.com',
      date: '2026-06-01T00:00:00Z',
      parents: [],
      isMerge: false,
      body: '',
    };

    const windsurfAttr = classifyCommit(
      { ...base, body: 'feat: x\n\nCo-Authored-By: Windsurf <bot@example.com>\n' },
      detectors,
    );
    expect(windsurfAttr.kind).toBe('ai');
    expect(windsurfAttr.tool).toBe('windsurf');

    const cascadeAttr = classifyCommit(
      { ...base, body: 'feat: y\n\nCo-Authored-By: Cascade <noreply@codeium.com>\n' },
      detectors,
    );
    expect(cascadeAttr.kind).toBe('ai');
    expect(cascadeAttr.tool).toBe('windsurf');
  });

  it('rejects diff --base / --head refs starting with "-"', async () => {
    const repo = createTempRepo();
    repos.push(repo);
    repo.writeFile('a.txt', 'hello\n');
    repo.commit({ message: 'init' });
    const ctx = await getRepoContext(repo.dir);

    await expect(
      computeDiffStats(ctx, defaultConfig(), { base: '--output=pwn' }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });

    await expect(
      computeDiffStats(ctx, defaultConfig(), { head: '--no-index' }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGS' });
  });

  it('returns empty DiffStats for a repository with zero commits', async () => {
    const repo = createTempRepo();
    repos.push(repo);
    const ctx = await getRepoContext(repo.dir);
    expect(ctx.hasCommits).toBe(false);

    const diff = await computeDiffStats(ctx, defaultConfig());
    expect(diff.summary.total).toBe(0);
    expect(diff.files).toEqual([]);
    expect(diff.byTool).toEqual([]);
  });

  it('handles quoted diff paths with spaces and escaped quotes without losing spaces', () => {
    const diff = [
      'diff --git "a/dir/my \\"file\\" .txt" "b/dir/my \\"file\\" .txt"',
      '--- /dev/null',
      '+++ "b/dir/my \\"file\\" .txt"\t',
      '@@ -0,0 +1,2 @@',
      '+line 1',
      '+line 2',
    ].join('\n');
    const parsed = parseUnifiedZeroDiff(diff);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.filePath).toBe('dir/my "file" .txt');
    expect(Array.from(parsed[0]?.lineNumbers ?? [])).toEqual([1, 2]);
  });

  it('resynchronizes parseNulCommitLog when a stray NUL precedes a valid commit', () => {
    const validHash = 'b'.repeat(40);
    const raw = [
      'stray-garbage-field',
      validHash,
      'Alice',
      'alice@example.com',
      'Alice',
      'alice@example.com',
      '2026-06-01T12:00:00Z',
      '',
      'feat: recovered commit\n',
      '',
    ].join('\0');

    const commits = parseNulCommitLog(raw);
    expect(commits).toHaveLength(1);
    expect(commits[0]?.hash).toBe(validHash);
    expect(commits[0]?.authorName).toBe('Alice');
  });

  it('shows Mixed % column in stats bucket tables when mixed lines exist', () => {
    const fakeStats: RepoStats = {
      schemaVersion: '1.0.0',
      generatedAt: '2026-12-23T00:00:00Z',
      repoRoot: '/repo',
      branch: 'main',
      isShallow: false,
      scope: '.',
      totalFiles: 1,
      skippedBinaryFiles: 0,
      skippedIgnoredFiles: 0,
      summary: createCounts(0, 0, 10, 0),
      byTool: [
        { tool: 'claude-code', model: null, lines: 10, percentOfAi: 100, percentOfTotal: 100 },
      ],
      byFolder: [{ name: 'agent-approval-check', counts: createCounts(0, 0, 10, 0) }],
      byFile: [{ path: 'agent-approval-check/check.py', counts: createCounts(0, 0, 10, 0) }],
      byAuthor: [{ name: 'Alice', counts: createCounts(0, 0, 10, 0) }],
      byMonth: [{ name: '2026-12', counts: createCounts(0, 0, 10, 0) }],
    };

    const output = formatStatsOutput(fakeStats, false);
    expect(output).toContain('By Tool (AI + Mixed)');
    expect(output).toContain('Mixed 100.0%');
  });

  it('escapes pipes and backticks in diff markdown table cells', () => {
    const diff: DiffStats = {
      schemaVersion: '1.0.0',
      base: 'main',
      head: 'HEAD',
      summary: createCounts(2, 0, 0, 0),
      byTool: [
        { tool: 'my|tool`x', model: 'v1|a`b', lines: 2, percentOfAi: 100, percentOfTotal: 100 },
      ],
      files: [
        {
          path: 'src/a|b`c.ts',
          addedLines: [],
          counts: createCounts(2, 0, 0, 0),
        },
      ],
    };

    const md = formatDiffMarkdown(diff);
    expect(md).toContain("`my\\|tool'x`");
    expect(md).toContain("`v1\\|a'b`");
    expect(md).toContain("`src/a\\|b'c.ts`");
  });

  it('safely skips tracked symlinks and missing working-tree files in computeRepoStats', async () => {
    const repo = createTempRepo();
    repos.push(repo);
    repo.writeFile('real.ts', 'export const ok = 1;\n');
    repo.writeFile('removed.ts', 'export const gone = 1;\n');
    repo.commit({ message: 'init' });

    // Remove tracked file from working tree without staging deletion.
    fs.unlinkSync(path.join(repo.dir, 'removed.ts'));

    // Try adding a symlink if the OS/user allows it.
    let createdSymlink = false;
    try {
      fs.symlinkSync(path.join(repo.dir, 'real.ts'), path.join(repo.dir, 'link.ts'));
      repo.git('add', 'link.ts');
      repo.commit({ message: 'add symlink' });
      createdSymlink = true;
    } catch {
      // Unprivileged Windows environments disallow file symlinks without Developer Mode.
    }

    const ctx = await getRepoContext(repo.dir);
    const stats = await computeRepoStats(ctx, defaultConfig(), { cwd: repo.dir });
    expect(stats.totalFiles).toBe(1);
    expect(stats.byFile.map((f) => f.path)).toEqual(['real.ts']);
    if (createdSymlink) {
      expect(stats.byFile.map((f) => f.path)).not.toContain('link.ts');
    }
  });

  it('exits cleanly without unhandled EPIPE/EOF stderr when downstream pipe closes early', async () => {
    const repo = createTempRepo();
    repos.push(repo);
    const content =
      Array.from({ length: 500 }, (_, i) => `export const line_${i} = ${i};`).join('\n') + '\n';
    repo.writeFile('many.ts', content);
    repo.commit({ message: 'add many lines\n\nAI-Tool: claude-code\n' });

    const result = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [CLI_PATH, 'many.ts', '--no-color'], {
        cwd: repo.dir,
        env: cleanTestEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let stderr = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.stdout.once('data', () => {
        // Immediately destroy stdout pipe to simulate `| head -n 5` / `| Select-Object -First 5`.
        child.stdout.destroy();
      });
      child.on('close', (code) => {
        resolve({ code, stderr });
      });
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
  });
});
