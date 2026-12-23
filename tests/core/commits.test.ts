import { afterEach, describe, expect, it } from 'vitest';
import { parseAllCommits, parseCommitsByHash, parseNulCommitLog } from '../../src/core/commits.js';
import { createTempRepo, type TempRepo } from '../helpers/temp-repo.js';

describe('NUL-separated commit parsing', () => {
  const repos: TempRepo[] = [];

  afterEach(() => {
    while (repos.length > 0) {
      repos.pop()?.cleanup();
    }
  });

  it('parses empty input to empty list', () => {
    expect(parseNulCommitLog('')).toEqual([]);
  });

  it('parses commits containing newlines, spaces, quotes, and unicode', async () => {
    const repo = createTempRepo();
    repos.push(repo);

    repo.writeFile('hello.txt', 'line 1\n');
    const h1 = repo.commit({
      authorName: 'José García',
      authorEmail: 'jose@example.com',
      message:
        'feat: initial "quoted" commit\n\nBody line 1\nBody line 2\n\nAI-Tool: claude-code/opus-4\n',
    });

    repo.writeFile('hello.txt', 'line 1\nline 2\n');
    const h2 = repo.commit({
      authorName: 'Alice Smith',
      authorEmail: 'alice@example.com',
      message: 'chore: add second line',
    });

    const all = await parseAllCommits(repo.dir);
    expect(all).toHaveLength(2);
    expect(all[0]?.hash).toBe(h2);
    expect(all[1]?.hash).toBe(h1);
    expect(all[1]?.authorName).toBe('José García');
    expect(all[1]?.body).toContain('Body line 1\nBody line 2');
    expect(all[1]?.body).toContain('AI-Tool: claude-code/opus-4');

    const byHash = await parseCommitsByHash(repo.dir, [h1]);
    expect(byHash.size).toBe(1);
    expect(byHash.get(h1)?.authorEmail).toBe('jose@example.com');
  });

  it('returns empty array for a repo with no commits', async () => {
    const repo = createTempRepo();
    repos.push(repo);
    const all = await parseAllCommits(repo.dir);
    expect(all).toEqual([]);
  });
});
