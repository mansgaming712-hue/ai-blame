import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOOK_BACKUP_NAME, HOOK_NAME } from '../../src/core/hooks.js';
import { STICKY_COMMENT_MARKER } from '../../src/render/format.js';
import {
  cleanTestEnv,
  createTempDir,
  createTempRepo,
  removeDirSafe,
  type TempRepo,
} from '../helpers/temp-repo.js';

const CLI_PATH = path.resolve(process.cwd(), 'dist/cli.js');

function runCli(
  args: readonly string[],
  cwd: string,
  extraEnv: NodeJS.ProcessEnv = {},
): { stdout: string; stderr: string; status: number } {
  const res = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    env: cleanTestEnv(extraEnv),
    encoding: 'utf8',
    windowsHide: true,
  });
  return {
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    status: res.status ?? 1,
  };
}

describe('CLI subprocess integration', () => {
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

  function setupSampleRepo(): TempRepo {
    const repo = createTempRepo();
    repos.push(repo);

    repo.writeFile('src/main.ts', 'const human1 = 1;\nconst human2 = 2;\n');
    repo.commit({
      message: 'feat: human scaffold',
      authorName: "Alice & Bob's Team",
      authorEmail: 'alice@example.com',
      date: '2026-01-10T10:00:00Z',
    });

    repo.writeFile(
      'src/main.ts',
      'const human1 = 1;\nconst human2 = 2;\nconst ai1 = 3;\nconst ai2 = 4;\n',
    );
    repo.commit({
      message: 'feat: add ai helper\n\nCo-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>\n',
      authorName: "Alice & Bob's Team",
      authorEmail: 'alice@example.com',
      date: '2026-02-15T10:00:00Z',
    });

    repo.writeFile('docs/note.md', '# Notes\n');
    repo.commit({
      message: 'docs: add notes\n\nAI-Tool: antigravity/gemini-4\n',
      authorName: 'Bob',
      authorEmail: 'bob@example.com',
      date: '2026-02-20T10:00:00Z',
    });

    return repo;
  }

  it('supports --version and --help with examples for every command', () => {
    const dir = createTempDir('ai-blame-help-');
    extraDirs.push(dir);

    const ver = runCli(['--version'], dir);
    expect(ver.status).toBe(0);
    expect(ver.stdout.trim()).toBe('0.1.0');

    for (const sub of [
      [],
      ['blame'],
      ['stats'],
      ['report'],
      ['badge'],
      ['install-hook'],
      ['uninstall-hook'],
      ['diff'],
    ]) {
      const help = runCli([...sub, '--help'], dir);
      expect(help.status, `help for ${sub.join(' ')}`).toBe(0);
      expect(help.stdout, `examples for ${sub.join(' ')}`).toContain('Examples:');
    }
  });

  it('exits with code 1 and clear message outside a git repo', () => {
    const dir = createTempDir('ai-blame-outside-');
    extraDirs.push(dir);

    const res = runCli(['stats'], dir);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Not a git repository');
  });

  it('blames a file with non-TTY auto color disable and respects FORCE_COLOR', () => {
    const repo = setupSampleRepo();

    // Piped stdout is non-TTY so ANSI escapes must be absent automatically.
    const plain = runCli(['src/main.ts'], repo.dir);
    expect(plain.status).toBe(0);
    expect(plain.stdout).toContain('claude-code/opus-4.6');
    expect(plain.stdout).toContain('AI 50.0%');
    expect(plain.stdout).toContain('Human 50.0%');
    expect(plain.stdout).not.toContain('\x1b[');

    // Explicit --no-color overrides FORCE_COLOR.
    const noColor = runCli(['src/main.ts', '--no-color'], repo.dir, { FORCE_COLOR: '1' });
    expect(noColor.status).toBe(0);
    expect(noColor.stdout).not.toContain('\x1b[');

    // FORCE_COLOR=1 produces ANSI escapes when --no-color is not passed.
    const colored = runCli(['blame', 'src/main.ts'], repo.dir, { FORCE_COLOR: '1' });
    expect(colored.status).toBe(0);
    expect(colored.stdout).toContain('\x1b[');
  });

  it('prints error and exits 1 for binary files', () => {
    const repo = setupSampleRepo();
    repo.writeFile('blob.bin', Buffer.from([1, 2, 0, 3, 4]));
    repo.commit({ message: 'add bin' });

    const res = runCli(['blob.bin'], repo.dir);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('binary');
  });

  it('runs stats and report --json with valid schema', () => {
    const repo = setupSampleRepo();

    const stats = runCli(['stats'], repo.dir);
    expect(stats.status).toBe(0);
    expect(stats.stdout).toContain('By Tool');
    expect(stats.stdout).toContain('By Folder');
    expect(stats.stdout).toContain('By File');
    expect(stats.stdout).toContain('By Author');
    expect(stats.stdout).toContain('By Month');
    expect(stats.stdout).toContain('claude-code/opus-4.6');
    expect(stats.stdout).toContain('antigravity/gemini-4');

    const jsonRes = runCli(['report', '--json'], repo.dir);
    expect(jsonRes.status).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout) as {
      schemaVersion: string;
      summary: { total: number; ai: number; human: number; aiPercent: number };
      byTool: Array<{ tool: string }>;
      byFolder: Array<{ name: string }>;
      byFile: Array<{ path: string }>;
      byAuthor: Array<{ name: string }>;
      byMonth: Array<{ name: string }>;
    };
    expect(parsed.schemaVersion).toBe('1.0.0');
    expect(parsed.summary.total).toBe(5);
    expect(parsed.summary.ai).toBe(3);
    expect(parsed.summary.human).toBe(2);
    expect(parsed.summary.aiPercent).toBe(60);
    expect(parsed.byTool.map((t) => t.tool)).toEqual(
      expect.arrayContaining(['claude-code', 'antigravity']),
    );
  });

  it('generates offline self-contained HTML report with escaped dynamic text', () => {
    const repo = setupSampleRepo();
    const outPath = path.join(repo.dir, 'out', 'report.html');

    const res = runCli(['report', '--html', outPath], repo.dir);
    expect(res.status).toBe(0);
    expect(fs.existsSync(outPath)).toBe(true);

    const html = fs.readFileSync(outPath, 'utf8');
    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<svg');
    // Author special chars must be HTML-escaped (no raw & or ' inside text nodes).
    expect(html).not.toContain("Alice & Bob's Team");
    expect(html).toContain('Alice &amp; Bob&#39;s Team');
    // Must not depend on external CDNs/stylesheets/scripts (only W3C SVG xmlns if present).
    expect(html).not.toMatch(/<(script|link|img)[^>]+src=|href="https?:/i);
  });

  it('generates valid SVG badge', () => {
    const repo = setupSampleRepo();
    const badgePath = path.join(repo.dir, 'badge.svg');

    const res = runCli(['badge', '--out', badgePath], repo.dir);
    expect(res.status).toBe(0);
    const svg = fs.readFileSync(badgePath, 'utf8');
    expect(svg).toContain('<svg');
    expect(svg).toContain('<title>AI-written: 60%</title>');
    expect(svg).toContain('60%');
  });

  it('respects .aiblame.toml ignore and custom detectors, and fails cleanly on bad config', () => {
    const repo = setupSampleRepo();
    repo.writeFile('.aiblame.toml', 'ignore = ["docs/**"]\n');
    const filtered = runCli(['report', '--json'], repo.dir);
    expect(filtered.status).toBe(0);
    const data = JSON.parse(filtered.stdout) as { summary: { total: number; ai: number } };
    expect(data.summary.total).toBe(4);
    expect(data.summary.ai).toBe(2);

    repo.writeFile('.aiblame.toml', 'unknown_key = true\n');
    const bad = runCli(['stats'], repo.dir);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('Unknown key');
  });

  it('installs, chains, and cleanly restores an existing prepare-commit-msg hook byte-for-byte', () => {
    const repo = setupSampleRepo();
    const hooksDir = path.join(repo.dir, '.git', 'hooks');
    const hookPath = path.join(hooksDir, HOOK_NAME);
    const backupPath = path.join(hooksDir, HOOK_BACKUP_NAME);

    fs.mkdirSync(hooksDir, { recursive: true });
    const origContent = Buffer.from('#!/bin/sh\necho "original-hook-ran" >> "$1"\n', 'utf8');
    fs.writeFileSync(hookPath, origContent);
    try {
      fs.chmodSync(hookPath, 0o755);
    } catch {
      // Windows fallback
    }

    const install1 = runCli(['install-hook'], repo.dir);
    expect(install1.status).toBe(0);
    expect(install1.stdout).toContain('preserved');
    expect(fs.existsSync(backupPath)).toBe(true);
    expect(fs.readFileSync(backupPath).equals(origContent)).toBe(true);

    // Idempotent second install must keep the original backup intact.
    const install2 = runCli(['install-hook'], repo.dir);
    expect(install2.status).toBe(0);
    expect(install2.stdout).toContain('already installed');
    expect(fs.readFileSync(backupPath).equals(origContent)).toBe(true);

    // Verify chaining works when making a commit with an AI session env var.
    repo.writeFile('hooked.txt', 'hello\n');
    repo.git('add', 'hooked.txt');
    const envWithAi = cleanTestEnv({
      AI_BLAME_TOOL: 'antigravity',
      AI_BLAME_MODEL: 'gemini-4',
    });
    execFileSync('git', ['commit', '-m', 'test chained hook'], {
      cwd: repo.dir,
      env: envWithAi,
      encoding: 'utf8',
      windowsHide: true,
    });
    const lastMsg = repo.git('log', '-1', '--format=%B');
    expect(lastMsg).toContain('original-hook-ran');
    expect(lastMsg).toContain('AI-Tool: antigravity/gemini-4');

    // Uninstall must restore the original hook byte-for-byte.
    const uninstall = runCli(['uninstall-hook'], repo.dir);
    expect(uninstall.status).toBe(0);
    expect(uninstall.stdout).toContain('restored');
    expect(fs.existsSync(backupPath)).toBe(false);
    expect(fs.readFileSync(hookPath).equals(origContent)).toBe(true);
  });

  it('computes PR diff attribution in markdown and JSON, skipping deletion-only hunks', () => {
    const repo = setupSampleRepo();
    const baseCommit = repo.git('rev-parse', 'HEAD').trim();

    // Delete a line from src/main.ts and add one new AI line in src/extra.ts
    repo.writeFile('src/main.ts', 'const human1 = 1;\nconst ai1 = 3;\nconst ai2 = 4;\n');
    repo.writeFile('src/extra.ts', 'export const added = true;\n');
    repo.commit({
      message: 'feat: delete line and add file\n\nAI-Tool: cursor/sonnet-4\n',
    });

    const mdRes = runCli(['diff', '--base', baseCommit, '--head', 'HEAD', '--markdown'], repo.dir);
    expect(mdRes.status).toBe(0);
    expect(mdRes.stdout).toContain(STICKY_COMMENT_MARKER);
    expect(mdRes.stdout).toContain('cursor');
    expect(mdRes.stdout).toContain('100.0%');

    const jsonRes = runCli(['diff', '--base', baseCommit, '--head', 'HEAD', '--json'], repo.dir);
    expect(jsonRes.status).toBe(0);
    const data = JSON.parse(jsonRes.stdout) as {
      summary: { total: number; ai: number };
      files: Array<{ path: string }>;
    };
    expect(data.summary.total).toBe(1);
    expect(data.summary.ai).toBe(1);
    expect(data.files.map((f) => f.path)).toEqual(['src/extra.ts']);
  });
});
