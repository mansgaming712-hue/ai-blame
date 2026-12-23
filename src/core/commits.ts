import { runGit } from './git.js';
import type { CommitInfo } from './types.js';

// Each commit produces exactly 8 NUL-separated fields:
// hash, authorName, authorEmail, committerName, committerEmail, authorDateISO, parents, body
const COMMIT_FORMAT = '%H%x00%an%x00%ae%x00%cn%x00%ce%x00%aI%x00%P%x00%B';
const FIELDS_PER_COMMIT = 8;

export function parseNulCommitLog(raw: string): CommitInfo[] {
  if (raw.length === 0) {
    return [];
  }

  const fields = raw.split('\0');
  // git log -z appends a single trailing NUL after the last record.
  if (fields.length > 0 && fields[fields.length - 1] === '') {
    fields.pop();
  }

  const commits: CommitInfo[] = [];
  let i = 0;
  while (i + FIELDS_PER_COMMIT - 1 < fields.length) {
    const hash = (fields[i] ?? '').trim();
    if (!/^[0-9a-f]{40,64}$/i.test(hash)) {
      // Resynchronize one field at a time if a stray NUL appeared in a record.
      i += 1;
      continue;
    }
    const authorName = fields[i + 1] ?? '';
    const authorEmail = fields[i + 2] ?? '';
    const committerName = fields[i + 3] ?? '';
    const committerEmail = fields[i + 4] ?? '';
    const date = (fields[i + 5] ?? '').trim();
    const parentsRaw = (fields[i + 6] ?? '').trim();
    const body = fields[i + 7] ?? '';
    const parents = parentsRaw.length > 0 ? parentsRaw.split(' ').filter((p) => p.length > 0) : [];

    commits.push({
      hash,
      shortHash: hash.slice(0, 7),
      authorName,
      authorEmail,
      committerName,
      committerEmail,
      date,
      parents,
      isMerge: parents.length > 1,
      body,
    });
    i += FIELDS_PER_COMMIT;
  }

  return commits;
}

export async function parseAllCommits(repoRoot: string): Promise<CommitInfo[]> {
  const res = await runGit(['log', '-z', `--format=${COMMIT_FORMAT}`], {
    cwd: repoRoot,
    allowNonZero: true,
    maxBuffer: 256 * 1024 * 1024,
  });

  if (res.exitCode !== 0) {
    // Empty repository with no commits yet.
    if (/does not have any commits yet|bad default revision/i.test(res.stderr)) {
      return [];
    }
    return [];
  }

  return parseNulCommitLog(res.stdout.toString('utf8'));
}

export async function parseCommitsByHash(
  repoRoot: string,
  hashes: readonly string[],
): Promise<Map<string, CommitInfo>> {
  const result = new Map<string, CommitInfo>();
  const validHashes = Array.from(
    new Set(hashes.filter((h) => /^[0-9a-f]{40,64}$/i.test(h) && !/^0+$/.test(h))),
  );
  if (validHashes.length === 0) {
    return result;
  }

  // Pass hashes via stdin to avoid Windows 32 KB command-line length limits.
  const stdinPayload = `${validHashes.join('\n')}\n`;
  const res = await runGit(['log', '--no-walk', '-z', '--stdin', `--format=${COMMIT_FORMAT}`], {
    cwd: repoRoot,
    input: stdinPayload,
    allowNonZero: true,
    maxBuffer: 128 * 1024 * 1024,
  });

  if (res.exitCode !== 0 && res.stdout.length === 0) {
    return result;
  }

  const commits = parseNulCommitLog(res.stdout.toString('utf8'));
  for (const c of commits) {
    result.set(c.hash, c);
  }
  return result;
}
