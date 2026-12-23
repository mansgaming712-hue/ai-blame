import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { getCachePath, loadCache, saveCache } from '../../src/core/cache.js';
import type { CommitAttribution } from '../../src/core/types.js';
import { createTempDir, removeDirSafe } from '../helpers/temp-repo.js';

describe('attribution cache', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) removeDirSafe(d);
    }
  });

  it('saves, loads, and invalidates on fingerprint mismatch', () => {
    const gitDir = createTempDir('ai-blame-cache-');
    dirs.push(gitDir);

    const hash = '1'.repeat(40);
    const entry: CommitAttribution = {
      commitHash: hash,
      shortHash: '1111111',
      kind: 'ai',
      tool: 'claude-code',
      model: 'opus-4',
      authorName: 'Dev',
      authorEmail: 'dev@example.com',
      date: '2026-01-01T00:00:00Z',
      matchedRule: 'trailer:ai-tool',
    };

    const map = new Map<string, CommitAttribution>([[hash, entry]]);
    saveCache(gitDir, 'fp-alpha', map);
    expect(fs.existsSync(getCachePath(gitDir))).toBe(true);

    const loaded = loadCache(gitDir, 'fp-alpha');
    expect(loaded.size).toBe(1);
    expect(loaded.get(hash)).toEqual(entry);

    // Different fingerprint must invalidate cache cleanly.
    const invalidated = loadCache(gitDir, 'fp-beta');
    expect(invalidated.size).toBe(0);
  });

  it('handles corrupt JSON cache gracefully', () => {
    const gitDir = createTempDir('ai-blame-cache-corrupt-');
    dirs.push(gitDir);

    fs.writeFileSync(getCachePath(gitDir), '{not-valid-json!!!', 'utf8');
    expect(loadCache(gitDir, 'fp-any').size).toBe(0);
  });
});
