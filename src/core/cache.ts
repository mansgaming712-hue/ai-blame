import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CACHE_SCHEMA_VERSION } from './detectors.js';
import type { CacheFile, CommitAttribution } from './types.js';

export const CACHE_FILENAME = 'ai-blame-cache';

export function getCachePath(gitDir: string): string {
  return path.join(gitDir, CACHE_FILENAME);
}

export function loadCache(gitDir: string, fingerprint: string): Map<string, CommitAttribution> {
  const map = new Map<string, CommitAttribution>();
  const cachePath = getCachePath(gitDir);
  try {
    if (!fs.existsSync(cachePath)) {
      return map;
    }
    const raw = fs.readFileSync(cachePath, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!isValidCacheFile(parsed)) {
      return map;
    }
    if (parsed.version !== CACHE_SCHEMA_VERSION || parsed.fingerprint !== fingerprint) {
      // Cache schema or detector rules changed: invalidate completely.
      return map;
    }
    for (const [hash, attr] of Object.entries(parsed.entries)) {
      if (isValidCommitAttribution(attr)) {
        map.set(hash, attr);
      }
    }
  } catch {
    // Treat corrupt or unreadable cache as empty.
    return new Map<string, CommitAttribution>();
  }
  return map;
}

export function saveCache(
  gitDir: string,
  fingerprint: string,
  entries: ReadonlyMap<string, CommitAttribution>,
): void {
  const cachePath = getCachePath(gitDir);
  const record: Record<string, CommitAttribution> = {};
  for (const [hash, attr] of entries.entries()) {
    record[hash] = attr;
  }
  const payload: CacheFile = {
    version: CACHE_SCHEMA_VERSION,
    fingerprint,
    entries: record,
  };

  const tmpPath = path.join(
    gitDir,
    `${CACHE_FILENAME}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmpPath, cachePath);
  } catch {
    // Best-effort cache write (e.g. read-only .git directory).
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failure.
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidCacheFile(value: unknown): value is CacheFile {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value['version'] === 'number' &&
    typeof value['fingerprint'] === 'string' &&
    isRecord(value['entries'])
  );
}

function isValidCommitAttribution(value: unknown): value is CommitAttribution {
  if (!isRecord(value)) {
    return false;
  }
  const kind = value['kind'];
  return (
    typeof value['commitHash'] === 'string' &&
    typeof value['shortHash'] === 'string' &&
    (kind === 'human' || kind === 'ai' || kind === 'mixed' || kind === 'unknown') &&
    (value['tool'] === null || typeof value['tool'] === 'string') &&
    (value['model'] === null || typeof value['model'] === 'string') &&
    typeof value['authorName'] === 'string' &&
    typeof value['authorEmail'] === 'string' &&
    typeof value['date'] === 'string'
  );
}
