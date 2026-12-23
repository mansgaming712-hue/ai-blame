import fs from 'node:fs';
import { blameFile, createAttributionResolver, createCounts } from './blame.js';
import { createIgnoreMatcher } from './config.js';
import { AiBlameError } from './errors.js';
import { isBinaryFile, resolveRepoRelativePath, runGit, toPosixPath } from './git.js';
import { buildToolStats, JSON_SCHEMA_VERSION } from './stats.js';
import type {
  AiBlameConfig,
  DiffFileResult,
  DiffStats,
  LineAttribution,
  RepoContext,
} from './types.js';

export interface AddedLineRanges {
  filePath: string;
  lineNumbers: Set<number>;
}

const HUNK_HEADER_RE = /^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,(\d+))?\s+@@/;

export function parseUnifiedZeroDiff(diffOutput: string): AddedLineRanges[] {
  const results = new Map<string, Set<number>>();
  const lines = diffOutput.replace(/\r\n/g, '\n').split('\n');
  let currentFile: string | null = null;

  for (const line of lines) {
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).replace(/\r$/, '').replace(/\t.*$/, '');
      if (target === '/dev/null') {
        currentFile = null;
        continue;
      }
      const unquoted =
        target.startsWith('"') && target.endsWith('"')
          ? target.slice(1, -1).replace(/\\(["\\])/g, '$1')
          : target;
      const stripped = unquoted.startsWith('b/') ? unquoted.slice(2) : unquoted;
      currentFile = toPosixPath(stripped);
      if (!results.has(currentFile)) {
        results.set(currentFile, new Set<number>());
      }
      continue;
    }

    if (currentFile !== null && line.startsWith('@@ ')) {
      const match = line.match(HUNK_HEADER_RE);
      if (match && match[1]) {
        const startLine = Number.parseInt(match[1], 10);
        const count = match[2] !== undefined ? Number.parseInt(match[2], 10) : 1;
        // Skip deletion-only hunks (count === 0).
        if (count > 0) {
          const set = results.get(currentFile);
          if (set) {
            for (let n = 0; n < count; n++) {
              set.add(startLine + n);
            }
          }
        }
      }
    }
  }

  const output: AddedLineRanges[] = [];
  for (const [filePath, lineNumbers] of results.entries()) {
    if (lineNumbers.size > 0) {
      output.push({ filePath, lineNumbers });
    }
  }
  return output;
}

export async function computeDiffStats(
  repo: RepoContext,
  config: AiBlameConfig,
  options?: { base?: string; head?: string },
): Promise<DiffStats> {
  const head = options?.head ?? 'HEAD';
  if (head.startsWith('-')) {
    throw new AiBlameError('INVALID_ARGS', 'Git revision cannot start with "-".');
  }
  if (options?.base !== undefined && options.base.startsWith('-')) {
    throw new AiBlameError('INVALID_ARGS', 'Git revision cannot start with "-".');
  }

  if (!repo.hasCommits) {
    return {
      schemaVersion: JSON_SCHEMA_VERSION,
      base: options?.base ?? 'HEAD',
      head,
      summary: createCounts(0, 0, 0, 0),
      byTool: [],
      files: [],
    };
  }

  let base = options?.base;
  if (!base) {
    const parentCheck = await runGit(['rev-parse', '--verify', `${head}~1`], {
      cwd: repo.repoRoot,
      allowNonZero: true,
    });
    if (parentCheck.exitCode === 0) {
      base = `${head}~1`;
    } else {
      // Single-commit repo fallback: diff against the empty tree SHA.
      base = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
    }
  }

  // Prefer three-dot merge-base diff when comparing branches, falling back to two-dot.
  let diffRes = await runGit(
    ['diff', '--unified=0', '--no-color', '--no-ext-diff', `${base}...${head}`],
    { cwd: repo.repoRoot, allowNonZero: true },
  );
  if (diffRes.exitCode !== 0) {
    diffRes = await runGit(['diff', '--unified=0', '--no-color', '--no-ext-diff', base, head], {
      cwd: repo.repoRoot,
      allowNonZero: true,
    });
  }

  const addedRanges = parseUnifiedZeroDiff(diffRes.stdout.toString('utf8'));
  const isIgnored = createIgnoreMatcher(config.ignore);
  const resolver = createAttributionResolver(repo, config.detectors);

  let ai = 0;
  let human = 0;
  let mixed = 0;
  let unknown = 0;
  const toolCounts = new Map<string, { tool: string; model: string | null; lines: number }>();
  const files: DiffFileResult[] = [];

  for (const entry of addedRanges) {
    if (isIgnored(entry.filePath)) {
      continue;
    }
    let abs: string;
    try {
      const resolved = resolveRepoRelativePath(repo.repoRoot, entry.filePath, repo.repoRoot);
      abs = resolved.absolutePath;
    } catch {
      continue;
    }
    try {
      const stat = fs.lstatSync(abs);
      if (!stat.isFile()) {
        continue;
      }
    } catch {
      continue;
    }
    if (isBinaryFile(abs)) {
      continue;
    }

    let blamedLines: LineAttribution[];
    try {
      const blameRes = await blameFile(repo, entry.filePath, resolver, { cwd: repo.repoRoot });
      blamedLines = blameRes.lines.filter((l) => entry.lineNumbers.has(l.lineNumber));
    } catch {
      continue;
    }

    if (blamedLines.length === 0) {
      continue;
    }

    let fAi = 0;
    let fHuman = 0;
    let fMixed = 0;
    let fUnknown = 0;

    for (const line of blamedLines) {
      switch (line.kind) {
        case 'ai':
          ai++;
          fAi++;
          break;
        case 'human':
          human++;
          fHuman++;
          break;
        case 'mixed':
          mixed++;
          fMixed++;
          break;
        case 'unknown':
          unknown++;
          fUnknown++;
          break;
      }

      if (line.kind === 'ai' || line.kind === 'mixed') {
        const toolName = line.tool ?? 'unknown-ai';
        const key = `${toolName}\0${line.model ?? ''}`;
        let tc = toolCounts.get(key);
        if (!tc) {
          tc = { tool: toolName, model: line.model, lines: 0 };
          toolCounts.set(key, tc);
        }
        tc.lines++;
      }
    }

    files.push({
      path: entry.filePath,
      addedLines: blamedLines,
      counts: createCounts(fAi, fHuman, fMixed, fUnknown),
    });
  }

  resolver.persist();

  const summary = createCounts(ai, human, mixed, unknown);
  return {
    schemaVersion: JSON_SCHEMA_VERSION,
    base,
    head,
    summary,
    byTool: buildToolStats(toolCounts, summary.ai + summary.mixed, summary.total),
    files,
  };
}
