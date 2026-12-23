import { describe, expect, it } from 'vitest';
import {
  buildDetectorList,
  classifyCommit,
  computeDetectorsFingerprint,
  parseTrailers,
} from '../../src/core/detectors.js';
import type { CommitInfo } from '../../src/core/types.js';

function makeCommit(overrides: Partial<CommitInfo> = {}): CommitInfo {
  return {
    hash: 'a'.repeat(40),
    shortHash: 'aaaaaaa',
    authorName: 'Jane Dev',
    authorEmail: 'jane@example.com',
    committerName: 'Jane Dev',
    committerEmail: 'jane@example.com',
    date: '2026-03-01T10:00:00Z',
    parents: ['b'.repeat(40)],
    isMerge: false,
    body: 'Implement feature\n',
    ...overrides,
  };
}

describe('parseTrailers', () => {
  it('parses standard footer trailers including CRLF line endings', () => {
    const body =
      'feat: add parser\r\n\r\nMore details.\r\n\r\nCo-Authored-By: Claude <noreply@anthropic.com>\r\nAI-Tool: claude-code/claude-opus-4-6\r\n';
    expect(parseTrailers(body)).toEqual([
      { key: 'co-authored-by', value: 'Claude <noreply@anthropic.com>' },
      { key: 'ai-tool', value: 'claude-code/claude-opus-4-6' },
    ]);
  });

  it('returns empty array when bottom paragraph is prose', () => {
    expect(parseTrailers('Title\n\nCo-Authored-By: fake\nThis is regular prose.\n')).toEqual([]);
  });

  it('handles trailer blocks separated by a blank line', () => {
    const body = 'feat: x\n\nSigned-off-by: Dev <dev@example.com>\n\nAI-Tool: antigravity\n';
    expect(parseTrailers(body)).toEqual([
      { key: 'signed-off-by', value: 'Dev <dev@example.com>' },
      { key: 'ai-tool', value: 'antigravity' },
    ]);
  });
});

describe('classifyCommit', () => {
  const detectors = buildDetectorList();

  it('classifies plain human commits as human', () => {
    const attr = classifyCommit(makeCommit(), detectors);
    expect(attr.kind).toBe('human');
    expect(attr.tool).toBeNull();
    expect(attr.model).toBeNull();
  });

  it('does not misclassify non-AI bots (dependabot, renovate, github-actions)', () => {
    for (const [name, email] of [
      ['dependabot[bot]', '49699333+dependabot[bot]@users.noreply.github.com'],
      ['renovate[bot]', '29139614+renovate[bot]@users.noreply.github.com'],
      ['github-actions[bot]', '41898282+github-actions[bot]@users.noreply.github.com'],
    ] as const) {
      const attr = classifyCommit(
        makeCommit({
          authorName: name,
          authorEmail: email,
          committerName: name,
          committerEmail: email,
        }),
        detectors,
      );
      expect(attr.kind).toBe('human');
    }
  });

  it('classifies uncommitted zero hashes as unknown', () => {
    const attr = classifyCommit(makeCommit({ hash: '0'.repeat(40) }), detectors);
    expect(attr.kind).toBe('unknown');
    expect(attr.tool).toBeNull();
  });

  it('prioritizes AI-Tool: <tool>/<model> trailer', () => {
    const attr = classifyCommit(
      makeCommit({
        body: 'feat: engine\n\nAI-Tool: antigravity/gemini-4\n',
      }),
      detectors,
    );
    expect(attr.kind).toBe('ai');
    expect(attr.tool).toBe('antigravity');
    expect(attr.model).toBe('gemini-4');
    expect(attr.matchedRule).toBe('trailer:ai-tool');
  });

  it('handles AI-Tool with explicit (mixed) and AI-Attribution: mixed', () => {
    const attr1 = classifyCommit(
      makeCommit({ body: 'fix: tune\n\nAI-Tool: cursor/claude-sonnet (mixed)\n' }),
      detectors,
    );
    expect(attr1.kind).toBe('mixed');
    expect(attr1.tool).toBe('cursor');
    expect(attr1.model).toBe('claude-sonnet');

    const attr2 = classifyCommit(
      makeCommit({
        body: 'fix: tune\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nAI-Attribution: mixed\n',
      }),
      detectors,
    );
    expect(attr2.kind).toBe('mixed');
    expect(attr2.tool).toBe('claude-code');
  });

  it('respects explicit AI-Attribution: human override', () => {
    const attr = classifyCommit(
      makeCommit({
        body: 'docs: manual edit\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nAI-Attribution: human\n',
      }),
      detectors,
    );
    expect(attr.kind).toBe('human');
    expect(attr.tool).toBeNull();
  });

  it('detects mixed attribution when both AI and human Co-Authored-By trailers exist', () => {
    const attr = classifyCommit(
      makeCommit({
        body:
          'feat: pair work\n\n' +
          'Co-Authored-By: Alice <alice@example.com>\n' +
          'Co-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>\n',
      }),
      detectors,
    );
    expect(attr.kind).toBe('mixed');
    expect(attr.tool).toBe('claude-code');
    expect(attr.model).toBe('opus-4.6');
  });

  it('detects all major AI coding tools via Co-Authored-By or bot identity', () => {
    const cases: Array<{
      name: string;
      commit: Partial<CommitInfo>;
      tool: string;
      model?: string;
    }> = [
      {
        name: 'Claude Code co-author with model',
        commit: { body: 'x\n\nCo-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>\n' },
        tool: 'claude-code',
        model: 'opus-4.6',
      },
      {
        name: 'Claude Code body footer',
        commit: { body: 'feat: foo\n\nGenerated with [Claude Code](https://claude.ai/code)\n' },
        tool: 'claude-code',
      },
      {
        name: 'Cursor agent author',
        commit: { authorName: 'Cursor Agent', authorEmail: 'cursoragent@cursor.com' },
        tool: 'cursor',
      },
      {
        name: 'GitHub Copilot swe-agent bot',
        commit: {
          authorName: 'copilot-swe-agent[bot]',
          authorEmail: '198982749+Copilot@users.noreply.github.com',
        },
        tool: 'copilot',
      },
      {
        name: 'Copilot co-author',
        commit: { body: 'x\n\nCo-Authored-By: GitHub Copilot <copilot@github.com>\n' },
        tool: 'copilot',
      },
      {
        name: 'Codex co-author',
        commit: { body: 'x\n\nCo-Authored-By: OpenAI Codex <codex@openai.com>\n' },
        tool: 'codex',
      },
      {
        name: 'Antigravity co-author',
        commit: { body: 'x\n\nCo-Authored-By: Antigravity <noreply@antigravity.dev>\n' },
        tool: 'antigravity',
      },
      {
        name: 'Gemini Code Assist bot',
        commit: {
          authorName: 'gemini-code-assist[bot]',
          authorEmail: '176961590+gemini-code-assist[bot]@users.noreply.github.com',
        },
        tool: 'gemini',
      },
      {
        name: 'Windsurf co-author',
        commit: { body: 'x\n\nCo-Authored-By: Windsurf <windsurf@codeium.com>\n' },
        tool: 'windsurf',
      },
      {
        name: 'Aider co-author with model extraction',
        commit: { body: 'x\n\nCo-Authored-By: aider (claude-3-7-sonnet) <aider@aider.chat>\n' },
        tool: 'aider',
        model: 'claude-3-7-sonnet',
      },
      {
        name: 'Devin bot',
        commit: {
          authorName: 'devin-ai-integration[bot]',
          authorEmail: '158243242+devin-ai-integration[bot]@users.noreply.github.com',
        },
        tool: 'devin',
      },
      {
        name: 'OpenHands co-author',
        commit: { body: 'x\n\nCo-Authored-By: OpenHands <openhands@all-hands.dev>\n' },
        tool: 'openhands',
      },
    ];

    for (const tc of cases) {
      const attr = classifyCommit(makeCommit(tc.commit), detectors);
      expect(attr.kind, tc.name).toBe('ai');
      expect(attr.tool, tc.name).toBe(tc.tool);
      if (tc.model !== undefined) {
        expect(attr.model, tc.name).toBe(tc.model);
      }
    }
  });

  it('supports custom detectors and changes fingerprint when modified', () => {
    const baseFp = computeDetectorsFingerprint(detectors);
    const extended = buildDetectorList([
      { id: 'internal-bot', name: 'Internal AI', author_email: '@ai\\.corp\\.local$', model: 'v2' },
    ]);
    const extFp = computeDetectorsFingerprint(extended);
    expect(extFp).not.toBe(baseFp);

    const attr = classifyCommit(
      makeCommit({ authorName: 'Helper', authorEmail: 'helper@ai.corp.local' }),
      extended,
    );
    expect(attr.kind).toBe('ai');
    expect(attr.tool).toBe('internal-bot');
    expect(attr.model).toBe('v2');
  });
});
