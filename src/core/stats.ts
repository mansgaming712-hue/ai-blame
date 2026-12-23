import fs from 'node:fs';
import path from 'node:path';
import { blameFile, createAttributionResolver, createCounts, roundPercent } from './blame.js';
import { createIgnoreMatcher } from './config.js';
import { listTrackedFiles, resolveRepoRelativePath } from './git.js';
import type {
  AiBlameConfig,
  BucketStats,
  FileStatsEntry,
  LineAttribution,
  RepoContext,
  RepoStats,
  ToolStats,
} from './types.js';

export const JSON_SCHEMA_VERSION = '1.0.0';
const DEFAULT_CONCURRENCY = 8;

interface MutableCounts {
  ai: number;
  human: number;
  mixed: number;
  unknown: number;
}

function addLineToCounts(counts: MutableCounts, kind: LineAttribution['kind']): void {
  switch (kind) {
    case 'ai':
      counts.ai++;
      break;
    case 'human':
      counts.human++;
      break;
    case 'mixed':
      counts.mixed++;
      break;
    case 'unknown':
      counts.unknown++;
      break;
  }
}

function getOrCreateCounts(map: Map<string, MutableCounts>, key: string): MutableCounts {
  let existing = map.get(key);
  if (!existing) {
    existing = { ai: 0, human: 0, mixed: 0, unknown: 0 };
    map.set(key, existing);
  }
  return existing;
}

function getFolderName(relPosixPath: string): string {
  const idx = relPosixPath.lastIndexOf('/');
  return idx === -1 ? '.' : relPosixPath.slice(0, idx);
}

function getMonthKey(dateIso: string): string {
  const match = dateIso.match(/^(\d{4}-\d{2})/);
  return match && match[1] ? match[1] : 'unknown';
}

export function buildToolStats(
  toolCounts: ReadonlyMap<string, { tool: string; model: string | null; lines: number }>,
  aiAndMixedTotal: number,
  grandTotal: number,
): ToolStats[] {
  const list: ToolStats[] = [];
  for (const item of toolCounts.values()) {
    list.push({
      tool: item.tool,
      model: item.model,
      lines: item.lines,
      percentOfAi: roundPercent(item.lines, aiAndMixedTotal),
      percentOfTotal: roundPercent(item.lines, grandTotal),
    });
  }
  return list.sort((a, b) => b.lines - a.lines || a.tool.localeCompare(b.tool));
}

function toBucketList(
  map: ReadonlyMap<string, MutableCounts>,
  sortMode: 'total-desc' | 'key-asc',
): BucketStats[] {
  const buckets: BucketStats[] = [];
  for (const [name, c] of map.entries()) {
    buckets.push({
      name,
      counts: createCounts(c.ai, c.human, c.mixed, c.unknown),
    });
  }
  if (sortMode === 'key-asc') {
    return buckets.sort((a, b) => a.name.localeCompare(b.name));
  }
  return buckets.sort((a, b) => b.counts.total - a.counts.total || a.name.localeCompare(b.name));
}

export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) {
    return;
  }
  const workerCount = Math.min(Math.max(1, limit), items.length);
  let nextIndex = 0;
  const tasks: Promise<void>[] = [];
  for (let w = 0; w < workerCount; w++) {
    tasks.push(
      (async () => {
        while (nextIndex < items.length) {
          const idx = nextIndex++;
          const item = items[idx];
          if (item !== undefined) {
            await worker(item);
          }
        }
      })(),
    );
  }
  await Promise.all(tasks);
}

export async function computeRepoStats(
  repo: RepoContext,
  config: AiBlameConfig,
  options?: { scopePath?: string; cwd?: string; concurrency?: number },
): Promise<RepoStats> {
  const cwd = options?.cwd ?? process.cwd();
  let scopeRelPosix = '';
  if (options?.scopePath && options.scopePath.trim().length > 0) {
    const resolved = resolveRepoRelativePath(repo.repoRoot, options.scopePath, cwd);
    scopeRelPosix = resolved.relPosixPath;
  }

  const isIgnored = createIgnoreMatcher(config.ignore);
  const trackedFiles = repo.hasCommits
    ? await listTrackedFiles(repo.repoRoot, scopeRelPosix || undefined)
    : [];

  let skippedIgnoredFiles = 0;
  const filesToScan: string[] = [];
  for (const rel of trackedFiles) {
    if (isIgnored(rel)) {
      skippedIgnoredFiles++;
      continue;
    }
    const abs = path.join(repo.repoRoot, rel);
    try {
      const stat = fs.lstatSync(abs);
      if (!stat.isFile()) {
        continue;
      }
    } catch {
      // File deleted in working tree but still in index, or broken symlink.
      continue;
    }
    filesToScan.push(rel);
  }

  const resolver = createAttributionResolver(repo, config.detectors);
  // Preload all commits once so concurrent blame workers hit memory cache only.
  await resolver.preloadAllCommits();

  const grand: MutableCounts = { ai: 0, human: 0, mixed: 0, unknown: 0 };
  const byFolderMap = new Map<string, MutableCounts>();
  const byAuthorMap = new Map<string, MutableCounts>();
  const byMonthMap = new Map<string, MutableCounts>();
  const byToolMap = new Map<string, { tool: string; model: string | null; lines: number }>();
  const byFileList: FileStatsEntry[] = [];
  let skippedBinaryFiles = 0;

  await runWithConcurrency(
    filesToScan,
    options?.concurrency ?? DEFAULT_CONCURRENCY,
    async (rel) => {
      const res = await blameFile(repo, rel, resolver, { cwd: repo.repoRoot });
      if (res.isBinary) {
        skippedBinaryFiles++;
        return;
      }

      const folderKey = getFolderName(rel);
      const folderCounts = getOrCreateCounts(byFolderMap, folderKey);
      const fileCounts: MutableCounts = { ai: 0, human: 0, mixed: 0, unknown: 0 };

      for (const line of res.lines) {
        addLineToCounts(grand, line.kind);
        addLineToCounts(folderCounts, line.kind);
        addLineToCounts(fileCounts, line.kind);

        const authorKey = line.authorName.trim().length > 0 ? line.authorName.trim() : 'Unknown';
        addLineToCounts(getOrCreateCounts(byAuthorMap, authorKey), line.kind);

        const monthKey = getMonthKey(line.date);
        addLineToCounts(getOrCreateCounts(byMonthMap, monthKey), line.kind);

        if (line.kind === 'ai' || line.kind === 'mixed') {
          const toolName = line.tool ?? 'unknown-ai';
          const key = `${toolName}\0${line.model ?? ''}`;
          let toolEntry = byToolMap.get(key);
          if (!toolEntry) {
            toolEntry = { tool: toolName, model: line.model, lines: 0 };
            byToolMap.set(key, toolEntry);
          }
          toolEntry.lines++;
        }
      }

      byFileList.push({
        path: rel,
        counts: createCounts(fileCounts.ai, fileCounts.human, fileCounts.mixed, fileCounts.unknown),
      });
    },
  );

  resolver.persist();

  byFileList.sort((a, b) => b.counts.total - a.counts.total || a.path.localeCompare(b.path));
  const summary = createCounts(grand.ai, grand.human, grand.mixed, grand.unknown);

  return {
    schemaVersion: JSON_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    repoRoot: repo.repoRoot,
    branch: repo.branch,
    isShallow: repo.isShallow,
    scope: scopeRelPosix.length > 0 ? scopeRelPosix : '.',
    totalFiles: byFileList.length,
    skippedBinaryFiles,
    skippedIgnoredFiles,
    summary,
    byTool: buildToolStats(byToolMap, summary.ai + summary.mixed, summary.total),
    byFolder: toBucketList(byFolderMap, 'total-desc'),
    byFile: byFileList,
    byAuthor: toBucketList(byAuthorMap, 'total-desc'),
    byMonth: toBucketList(byMonthMap, 'key-asc'),
  };
}
