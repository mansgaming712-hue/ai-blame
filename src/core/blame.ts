import fs from 'node:fs';
import { loadCache, saveCache } from './cache.js';
import { parseAllCommits, parseCommitsByHash } from './commits.js';
import {
  buildDetectorList,
  classifyCommit,
  computeDetectorsFingerprint,
  createUnknownAttribution,
  UNKNOWN_COMMIT_RE,
} from './detectors.js';
import { AiBlameError } from './errors.js';
import { isBinaryFile, isFileTracked, resolveRepoRelativePath, spawnGitStream } from './git.js';
import type {
  AttributionCounts,
  BlameFileResult,
  CommitAttribution,
  CustomDetectorConfig,
  DetectorRule,
  LineAttribution,
  RepoContext,
} from './types.js';

export interface ParsedBlameLine {
  commitHash: string;
  origLineNumber: number;
  lineNumber: number;
  content: string;
}

const BLAME_HEADER_RE = /^([0-9a-f]{40,64})\s+(\d+)\s+(\d+)(?:\s+(\d+))?$/i;

export interface AttributionResolver {
  readonly detectors: readonly DetectorRule[];
  readonly fingerprint: string;
  resolveHashes(hashes: readonly string[]): Promise<Map<string, CommitAttribution>>;
  preloadAllCommits(): Promise<void>;
  persist(): void;
  getCachedCount(): number;
}

export function createAttributionResolver(
  repo: RepoContext,
  customDetectors: readonly CustomDetectorConfig[] = [],
  options?: { useCache?: boolean },
): AttributionResolver {
  const useCache = options?.useCache ?? true;
  const detectors = buildDetectorList(customDetectors);
  const fingerprint = computeDetectorsFingerprint(detectors);
  const cache = useCache
    ? loadCache(repo.gitDir, fingerprint)
    : new Map<string, CommitAttribution>();
  let dirty = false;

  return {
    detectors,
    fingerprint,

    async preloadAllCommits(): Promise<void> {
      if (!repo.hasCommits) {
        return;
      }
      const commits = await parseAllCommits(repo.repoRoot);
      for (const commit of commits) {
        if (!cache.has(commit.hash)) {
          cache.set(commit.hash, classifyCommit(commit, detectors));
          dirty = true;
        }
      }
    },

    async resolveHashes(hashes: readonly string[]): Promise<Map<string, CommitAttribution>> {
      const result = new Map<string, CommitAttribution>();
      const missing: string[] = [];

      for (const hash of hashes) {
        if (UNKNOWN_COMMIT_RE.test(hash)) {
          result.set(hash, createUnknownAttribution(hash));
          continue;
        }
        const existing = cache.get(hash);
        if (existing) {
          result.set(hash, existing);
        } else {
          missing.push(hash);
        }
      }

      if (missing.length > 0) {
        const fetched = await parseCommitsByHash(repo.repoRoot, missing);
        for (const hash of missing) {
          const info = fetched.get(hash);
          if (info) {
            const attr = classifyCommit(info, detectors);
            cache.set(hash, attr);
            dirty = true;
            result.set(hash, attr);
          } else {
            // Do not permanently cache unresolvable hashes (e.g. shallow boundary)
            // in case history is unshallowed later.
            result.set(hash, createUnknownAttribution(hash));
          }
        }
      }

      return result;
    },

    persist(): void {
      if (useCache && dirty) {
        saveCache(repo.gitDir, fingerprint, cache);
        dirty = false;
      }
    },

    getCachedCount(): number {
      return cache.size;
    },
  };
}

export function roundPercent(part: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.round((part / total) * 1000) / 10;
}

export function summarizeLines(lines: readonly LineAttribution[]): AttributionCounts {
  let ai = 0;
  let human = 0;
  let mixed = 0;
  let unknown = 0;
  for (const line of lines) {
    switch (line.kind) {
      case 'ai':
        ai++;
        break;
      case 'human':
        human++;
        break;
      case 'mixed':
        mixed++;
        break;
      case 'unknown':
        unknown++;
        break;
    }
  }
  const total = lines.length;
  return {
    total,
    ai,
    human,
    mixed,
    unknown,
    aiPercent: roundPercent(ai, total),
    humanPercent: roundPercent(human, total),
    mixedPercent: roundPercent(mixed, total),
    unknownPercent: roundPercent(unknown, total),
  };
}

export function createCounts(
  ai: number,
  human: number,
  mixed: number,
  unknown: number,
): AttributionCounts {
  const total = ai + human + mixed + unknown;
  return {
    total,
    ai,
    human,
    mixed,
    unknown,
    aiPercent: roundPercent(ai, total),
    humanPercent: roundPercent(human, total),
    mixedPercent: roundPercent(mixed, total),
    unknownPercent: roundPercent(unknown, total),
  };
}

interface PorcelainLineState {
  expectHeader: boolean;
  currentHash: string;
  currentOrigLine: number;
  currentFinalLine: number;
}

function feedPorcelainLine(
  rawLine: string,
  state: PorcelainLineState,
  out: ParsedBlameLine[],
): void {
  if (state.expectHeader) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.length === 0) {
      return;
    }
    const match = line.match(BLAME_HEADER_RE);
    if (match && match[1] && match[2] && match[3]) {
      state.currentHash = match[1];
      state.currentOrigLine = Number.parseInt(match[2], 10);
      state.currentFinalLine = Number.parseInt(match[3], 10);
      state.expectHeader = false;
    }
    return;
  }

  // Content lines in `git blame --porcelain` always begin with a literal TAB.
  if (rawLine.startsWith('\t')) {
    let content = rawLine.slice(1);
    if (content.endsWith('\r')) {
      content = content.slice(0, -1);
    }
    out.push({
      commitHash: state.currentHash,
      origLineNumber: state.currentOrigLine,
      lineNumber: state.currentFinalLine,
      content,
    });
    state.expectHeader = true;
  }
}

export function streamGitBlamePorcelain(
  repoRoot: string,
  relPosixPath: string,
): Promise<ParsedBlameLine[]> {
  return new Promise((resolve, reject) => {
    const child = spawnGitStream(['blame', '--porcelain', '-w', '--', relPosixPath], repoRoot);
    const parsedLines: ParsedBlameLine[] = [];
    const stderrChunks: Buffer[] = [];
    const state: PorcelainLineState = {
      expectHeader: true,
      currentHash: '',
      currentOrigLine: 0,
      currentFinalLine: 0,
    };

    let remainder = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      const combined = remainder + chunk;
      let start = 0;
      let newlineIdx = combined.indexOf('\n', start);
      while (newlineIdx !== -1) {
        const line = combined.slice(start, newlineIdx);
        feedPorcelainLine(line, state, parsedLines);
        start = newlineIdx + 1;
        newlineIdx = combined.indexOf('\n', start);
      }
      remainder = combined.slice(start);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });

    child.on('error', (err) => {
      reject(new AiBlameError('GIT_ERROR', `Failed to run git blame: ${err.message}`));
    });

    child.on('close', (code) => {
      if (remainder.length > 0) {
        feedPorcelainLine(remainder, state, parsedLines);
        remainder = '';
      }

      if (code !== 0) {
        const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
        // Empty files or untracked-in-HEAD files should report clear context.
        if (/no such path|cannot stat/i.test(stderrText)) {
          reject(
            new AiBlameError('FILE_NOT_FOUND', `File not found in git history: ${relPosixPath}`),
          );
          return;
        }
        reject(
          new AiBlameError(
            'GIT_ERROR',
            `git blame failed for "${relPosixPath}": ${stderrText || `exit code ${String(code)}`}`,
          ),
        );
        return;
      }

      resolve(parsedLines);
    });
  });
}

export async function blameFile(
  repo: RepoContext,
  inputPath: string,
  resolver: AttributionResolver,
  options?: { cwd?: string },
): Promise<BlameFileResult> {
  const { absolutePath, relPosixPath } = resolveRepoRelativePath(
    repo.repoRoot,
    inputPath,
    options?.cwd ?? process.cwd(),
  );

  if (relPosixPath.length === 0) {
    throw new AiBlameError('INVALID_ARGS', 'Please specify a file path, not the repository root.');
  }

  if (!fs.existsSync(absolutePath)) {
    throw new AiBlameError('FILE_NOT_FOUND', `File not found: ${inputPath}`);
  }

  const stat = fs.statSync(absolutePath);
  if (stat.isDirectory()) {
    throw new AiBlameError(
      'INVALID_ARGS',
      `"${inputPath}" is a directory. Use "ai-blame stats ${inputPath}" for directory statistics.`,
    );
  }

  if (isBinaryFile(absolutePath)) {
    return {
      filePath: relPosixPath,
      isBinary: true,
      isShallow: repo.isShallow,
      lines: [],
      summary: createCounts(0, 0, 0, 0),
    };
  }

  if (!repo.hasCommits) {
    const content = fs.readFileSync(absolutePath, 'utf8');
    const rawLines = splitFileLines(content);
    const lines: LineAttribution[] = rawLines.map((line, idx) => ({
      lineNumber: idx + 1,
      origLineNumber: idx + 1,
      content: line,
      commitHash: '0'.repeat(40),
      shortHash: '0000000',
      kind: 'unknown',
      tool: null,
      model: null,
      authorName: '',
      authorEmail: '',
      date: '',
    }));
    return {
      filePath: relPosixPath,
      isBinary: false,
      isShallow: repo.isShallow,
      lines,
      summary: summarizeLines(lines),
    };
  }

  const tracked = await isFileTracked(repo.repoRoot, relPosixPath);
  if (!tracked) {
    throw new AiBlameError(
      'FILE_NOT_FOUND',
      `File "${relPosixPath}" is not tracked by git. Stage or commit it first.`,
    );
  }

  const parsedLines = await streamGitBlamePorcelain(repo.repoRoot, relPosixPath);
  const uniqueHashes = Array.from(new Set(parsedLines.map((l) => l.commitHash)));
  const attrMap = await resolver.resolveHashes(uniqueHashes);

  const lines: LineAttribution[] = parsedLines.map((pl) => {
    const attr = attrMap.get(pl.commitHash) ?? createUnknownAttribution(pl.commitHash);
    return {
      lineNumber: pl.lineNumber,
      origLineNumber: pl.origLineNumber,
      content: pl.content,
      commitHash: attr.commitHash,
      shortHash: attr.shortHash,
      kind: attr.kind,
      tool: attr.tool,
      model: attr.model,
      authorName: attr.authorName,
      authorEmail: attr.authorEmail,
      date: attr.date,
    };
  });

  return {
    filePath: relPosixPath,
    isBinary: false,
    isShallow: repo.isShallow,
    lines,
    summary: summarizeLines(lines),
  };
}

function splitFileLines(content: string): string[] {
  if (content.length === 0) {
    return [];
  }
  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}
