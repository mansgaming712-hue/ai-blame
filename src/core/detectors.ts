import crypto from 'node:crypto';
import type { CommitAttribution, CommitInfo, CustomDetectorConfig, DetectorRule } from './types.js';

export const UNKNOWN_COMMIT_RE = /^0+$/;

function extractModelFromClaude(text: string): string | null {
  const match = text.match(/\bClaude\s+((?:Opus|Sonnet|Haiku)\s+[\d.]+(?:-[\w.-]+)?)/i);
  if (match && match[1]) {
    return match[1].trim().toLowerCase().replace(/\s+/g, '-');
  }
  const idMatch = text.match(/\b(claude-(?:opus|sonnet|haiku|3|4)[\w.-]*)/i);
  if (idMatch && idMatch[1]) {
    return idMatch[1].toLowerCase();
  }
  return null;
}

function extractModelFromParens(text: string): string | null {
  const match = text.match(/\(([^)\r\n]+)\)/);
  if (!match || !match[1]) {
    return null;
  }
  const inner = match[1].trim();
  if (inner.length === 0 || inner.includes('@')) {
    return null;
  }
  return inner;
}

/**
 * Single pluggable detector table. Adding a new AI coding tool is a one-line addition.
 */
export const BUILTIN_DETECTORS: readonly DetectorRule[] = [
  {
    id: 'claude-code',
    displayName: 'Claude Code',
    coAuthorPattern:
      /\bclaude\b.*@anthropic\.com|\bclaude(?:\s+(?:opus|sonnet|haiku)\s+[\d.]+)?\s*</i,
    authorNamePattern: /^(?:claude(?:\s+code)?|claude\[bot\]|claude\s+(?:opus|sonnet|haiku)\b.*)$/i,
    authorEmailPattern:
      /^(?:noreply@anthropic\.com|.*claude.*@anthropic\.com|.*claude\[bot\]@users\.noreply\.github\.com)$/i,
    bodyPattern: /generated with \[?claude code\]?/i,
    modelExtractor: extractModelFromClaude,
  },
  {
    id: 'cursor',
    displayName: 'Cursor',
    coAuthorPattern: /\bcursor(?:\s+agent)?\b/i,
    authorNamePattern: /^(?:cursor(?:\s+agent)?|cursor\[bot\])$/i,
    authorEmailPattern:
      /^(?:cursoragent@cursor\.com|noreply@cursor\.(?:com|sh)|.*cursor\[bot\]@users\.noreply\.github\.com)$/i,
  },
  {
    id: 'copilot',
    displayName: 'Copilot',
    coAuthorPattern: /\b(?:github\s+)?copilot\b/i,
    authorNamePattern:
      /^(?:(?:github\s+)?copilot|copilot(?:-swe-agent)?\[bot\]|copilot-swe-agent)$/i,
    authorEmailPattern:
      /^(?:copilot@github\.com|\d+\+copilot@users\.noreply\.github\.com|.*copilot.*\[bot\]@users\.noreply\.github\.com)$/i,
  },
  {
    id: 'codex',
    displayName: 'Codex',
    coAuthorPattern: /\b(?:openai\s+)?codex\b/i,
    authorNamePattern: /^(?:(?:openai\s+)?codex|(?:openai-)?codex\[bot\])$/i,
    authorEmailPattern:
      /^(?:codex@openai\.com|.*codex.*@openai\.com|.*codex\[bot\]@users\.noreply\.github\.com)$/i,
  },
  {
    id: 'antigravity',
    displayName: 'Antigravity',
    coAuthorPattern: /\bantigravity\b/i,
    authorNamePattern: /^(?:antigravity|antigravity\[bot\])$/i,
    authorEmailPattern:
      /^(?:antigravity@google\.com|noreply@antigravity\.dev|.*antigravity\[bot\]@users\.noreply\.github\.com)$/i,
  },
  {
    id: 'gemini',
    displayName: 'Gemini',
    coAuthorPattern: /\bgemini(?:\s+(?:code\s+assist|cli))?\b|\bgoogle-labs-jules\b/i,
    authorNamePattern:
      /^(?:gemini(?:-code-assist)?\[bot\]|gemini\s+(?:code\s+assist|cli)|google-labs-jules\[bot\])$/i,
    authorEmailPattern:
      /^(?:.*gemini.*\[bot\]@users\.noreply\.github\.com|.*jules.*\[bot\]@users\.noreply\.github\.com|noreply@gemini\.google\.com)$/i,
  },
  {
    id: 'windsurf',
    displayName: 'Windsurf',
    coAuthorPattern:
      /\b(?:windsurf|cascade)\b.*(?:codeium|windsurf)|co-authored-by:\s*(?:windsurf|cascade)\b/i,
    authorNamePattern: /^(?:windsurf|windsurf\[bot\]|codeium(?:\s+windsurf)?)$/i,
    authorEmailPattern:
      /^(?:windsurf@codeium\.com|noreply@(?:windsurf|codeium)\.com|.*windsurf\[bot\]@users\.noreply\.github\.com)$/i,
  },
  {
    id: 'aider',
    displayName: 'Aider',
    coAuthorPattern: /\baider\b/i,
    authorNamePattern: /\(aider\)$|^aider(?:\[bot\])?$/i,
    authorEmailPattern: /^(?:aider@aider\.chat|noreply@aider\.chat)$/i,
    modelExtractor: extractModelFromParens,
  },
  {
    id: 'devin',
    displayName: 'Devin',
    coAuthorPattern: /\bdevin(?:\s+ai)?\b.*(?:cognition|devin\.ai)|\bdevin-ai-integration\[bot\]/i,
    authorNamePattern: /^(?:devin(?:\s+ai)?|devin-ai-integration\[bot\])$/i,
    authorEmailPattern:
      /^(?:.*@cognition\.ai|.*@devin\.ai|.*devin.*\[bot\]@users\.noreply\.github\.com)$/i,
  },
  {
    id: 'openhands',
    displayName: 'OpenHands',
    coAuthorPattern: /\bopenhands\b/i,
    authorNamePattern: /^(?:openhands|openhands(?:-agent)?\[bot\])$/i,
    authorEmailPattern:
      /^(?:openhands@all-hands\.dev|.*openhands.*\[bot\]@users\.noreply\.github\.com)$/i,
  },
  {
    id: 'continue',
    displayName: 'Continue',
    coAuthorPattern: /\bcontinue\.dev\b/i,
    authorNamePattern: /^(?:continue\.dev|continue\[bot\])$/i,
    authorEmailPattern: /^(?:.*@continue\.dev)$/i,
  },
  {
    id: 'cline',
    displayName: 'Cline',
    coAuthorPattern: /\bcline\b.*(?:cline\.bot|saoudrizwan|ai)/i,
    authorNamePattern: /^(?:cline|cline\[bot\])$/i,
    authorEmailPattern: /^(?:.*@cline\.bot)$/i,
  },
  {
    id: 'roo-code',
    displayName: 'Roo Code',
    coAuthorPattern: /\broo\s+code\b/i,
    authorNamePattern: /^(?:roo\s+code|roo-code\[bot\])$/i,
    authorEmailPattern: /^(?:.*@roocode\.com)$/i,
  },
  {
    id: 'amazon-q',
    displayName: 'Amazon Q',
    coAuthorPattern: /\bamazon\s+q\b/i,
    authorNamePattern: /^(?:amazon\s+q(?:\s+developer)?|amazon-q-developer\[bot\])$/i,
    authorEmailPattern: /^(?:.*amazon-q.*\[bot\]@users\.noreply\.github\.com)$/i,
  },
  {
    id: 'amp',
    displayName: 'Amp',
    coAuthorPattern: /\bamp\b.*(?:ampcode\.com|sourcegraph)/i,
    authorNamePattern: /^(?:amp\[bot\])$/i,
    authorEmailPattern: /^(?:.*@ampcode\.com)$/i,
  },
  {
    id: 'sweep',
    displayName: 'Sweep',
    coAuthorPattern: /\bsweep-ai\[bot\]|\bsweep\s+ai\b/i,
    authorNamePattern: /^(?:sweep-ai\[bot\]|sweep\s+ai)$/i,
    authorEmailPattern: /^(?:.*sweep.*\[bot\]@users\.noreply\.github\.com|.*@sweep\.dev)$/i,
  },
  {
    id: 'junie',
    displayName: 'Junie',
    coAuthorPattern: /\bjunie\b.*jetbrains/i,
    authorNamePattern: /^(?:junie|junie\[bot\])$/i,
    authorEmailPattern: /^(?:junie@jetbrains\.com)$/i,
  },
];

export const CACHE_SCHEMA_VERSION = 1;

export function compileCustomDetectors(custom: readonly CustomDetectorConfig[]): DetectorRule[] {
  const rules: DetectorRule[] = [];
  for (const cfg of custom) {
    const modelValue = cfg.model ?? null;
    rules.push({
      id: cfg.id,
      displayName: cfg.name ?? cfg.id,
      coAuthorPattern: cfg.co_author ? new RegExp(cfg.co_author, 'i') : undefined,
      authorNamePattern: cfg.author_name ? new RegExp(cfg.author_name, 'i') : undefined,
      authorEmailPattern: cfg.author_email ? new RegExp(cfg.author_email, 'i') : undefined,
      bodyPattern: cfg.body ? new RegExp(cfg.body, 'i') : undefined,
      modelExtractor: modelValue ? () => modelValue : undefined,
    });
  }
  return rules;
}

export function buildDetectorList(custom: readonly CustomDetectorConfig[] = []): DetectorRule[] {
  // Custom detectors run before built-ins so users can override or specialize rules.
  return [...compileCustomDetectors(custom), ...BUILTIN_DETECTORS];
}

export function computeDetectorsFingerprint(detectors: readonly DetectorRule[]): string {
  const hash = crypto.createHash('sha256');
  hash.update(`v${CACHE_SCHEMA_VERSION}\0`);
  for (const d of detectors) {
    hash.update(
      [
        d.id,
        d.displayName,
        d.coAuthorPattern?.source ?? '',
        d.coAuthorPattern?.flags ?? '',
        d.authorNamePattern?.source ?? '',
        d.authorNamePattern?.flags ?? '',
        d.authorEmailPattern?.source ?? '',
        d.authorEmailPattern?.flags ?? '',
        d.bodyPattern?.source ?? '',
        d.bodyPattern?.flags ?? '',
        d.modelExtractor ? d.modelExtractor.toString() : '',
      ].join('\0'),
    );
    hash.update('\n');
  }
  return hash.digest('hex').slice(0, 16);
}

export interface ParsedTrailer {
  key: string;
  value: string;
}

export function parseTrailers(body: string): ParsedTrailer[] {
  const normalized = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  // Trim trailing empty lines.
  let end = lines.length;
  while (end > 0 && (lines[end - 1] ?? '').trim() === '') {
    end--;
  }
  if (end === 0) {
    return [];
  }

  // Never treat line 0 (the commit subject, e.g. "feat: foo") as a trailer when
  // the commit message has additional lines.
  const minIndex = end > 1 ? 1 : 0;

  // Collect contiguous lines from the bottom until a blank line.
  // Allow trailer-like lines separated by a single blank line (common with
  // squash commits or Signed-off-by blocks), without crossing into the subject.
  const trailers: ParsedTrailer[] = [];
  const trailerLineRe = /^([A-Za-z][A-Za-z0-9-]*)\s*:\s*(.+)$/;
  let sawNonTrailerInParagraph = false;

  for (let i = end - 1; i >= minIndex; i--) {
    const rawLine = (lines[i] ?? '').trim();
    if (rawLine === '') {
      if (trailers.length > 0 && !sawNonTrailerInParagraph) {
        const prevIndex = i - 1;
        const prevLine = prevIndex >= minIndex ? (lines[prevIndex] ?? '').trim() : '';
        if (prevLine !== '' && trailerLineRe.test(prevLine)) {
          continue;
        }
        break;
      }
      sawNonTrailerInParagraph = false;
      continue;
    }

    const match = rawLine.match(trailerLineRe);
    if (match && match[1] && match[2]) {
      trailers.push({
        key: match[1].toLowerCase(),
        value: match[2].trim(),
      });
    } else {
      sawNonTrailerInParagraph = true;
      if (trailers.length > 0) {
        break;
      }
      // If we hit prose at the very bottom, there are no footer trailers.
      break;
    }
  }

  return trailers.reverse();
}

function parseAiToolValue(raw: string): {
  tool: string;
  model: string | null;
  explicitMixed: boolean;
} {
  let cleaned = raw.trim();
  let explicitMixed = false;
  if (/\(mixed\)\s*$/i.test(cleaned)) {
    explicitMixed = true;
    cleaned = cleaned.replace(/\(mixed\)\s*$/i, '').trim();
  }
  const slashIdx = cleaned.indexOf('/');
  if (slashIdx > 0) {
    const tool = cleaned.slice(0, slashIdx).trim();
    const model = cleaned.slice(slashIdx + 1).trim();
    return {
      tool: tool.length > 0 ? tool : 'ai',
      model: model.length > 0 ? model : null,
      explicitMixed,
    };
  }
  return {
    tool: cleaned.length > 0 ? cleaned : 'ai',
    model: null,
    explicitMixed,
  };
}

function matchCoAuthor(
  value: string,
  detectors: readonly DetectorRule[],
): { rule: DetectorRule; model: string | null } | null {
  for (const rule of detectors) {
    if (rule.coAuthorPattern && rule.coAuthorPattern.test(value)) {
      const model = rule.modelExtractor ? rule.modelExtractor(value) : null;
      return { rule, model };
    }
  }
  return null;
}

function matchPerson(
  name: string,
  email: string,
  detectors: readonly DetectorRule[],
): { rule: DetectorRule; model: string | null; matchedOn: 'name' | 'email' } | null {
  for (const rule of detectors) {
    if (rule.authorEmailPattern && rule.authorEmailPattern.test(email)) {
      const model = rule.modelExtractor ? rule.modelExtractor(`${name} <${email}>`) : null;
      return { rule, model, matchedOn: 'email' };
    }
    if (rule.authorNamePattern && rule.authorNamePattern.test(name)) {
      const model = rule.modelExtractor ? rule.modelExtractor(`${name} <${email}>`) : null;
      return { rule, model, matchedOn: 'name' };
    }
  }
  return null;
}

export function normalizeToolId(tool: string): string {
  return tool.trim().toLowerCase().replace(/\s+/g, '-');
}

export function createUnknownAttribution(
  commitHash: string,
  authorName = '',
  authorEmail = '',
  date = '',
): CommitAttribution {
  return {
    commitHash,
    shortHash: commitHash.slice(0, 7),
    kind: 'unknown',
    tool: null,
    model: null,
    authorName,
    authorEmail,
    date,
    matchedRule: null,
  };
}

export function classifyCommit(
  commit: CommitInfo,
  detectors: readonly DetectorRule[],
): CommitAttribution {
  if (UNKNOWN_COMMIT_RE.test(commit.hash)) {
    return createUnknownAttribution(
      commit.hash,
      commit.authorName,
      commit.authorEmail,
      commit.date,
    );
  }

  const trailers = parseTrailers(commit.body);
  const aiToolTrailer = trailers.find((t) => t.key === 'ai-tool');
  const aiModelTrailer = trailers.find((t) => t.key === 'ai-model');
  const aiAttrTrailer = trailers.find((t) => t.key === 'ai-attribution');
  const coAuthors = trailers.filter((t) => t.key === 'co-authored-by');

  const explicitKind = aiAttrTrailer?.value.toLowerCase().trim() ?? null;

  // 1. Explicit AI-Attribution: human overrides heuristics.
  if (explicitKind === 'human') {
    return {
      commitHash: commit.hash,
      shortHash: commit.shortHash,
      kind: 'human',
      tool: null,
      model: null,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      date: commit.date,
      matchedRule: 'trailer:ai-attribution=human',
    };
  }

  // Check if commit has co-author mix (at least one AI + at least one non-AI co-author).
  let aiCoAuthorMatch: { rule: DetectorRule; model: string | null } | null = null;
  let hasHumanCoAuthor = false;
  for (const co of coAuthors) {
    const matched = matchCoAuthor(co.value, detectors);
    if (matched) {
      if (!aiCoAuthorMatch) {
        aiCoAuthorMatch = matched;
      }
    } else {
      hasHumanCoAuthor = true;
    }
  }

  // 2. Explicit AI-Tool trailer (highest priority).
  if (aiToolTrailer) {
    const parsed = parseAiToolValue(aiToolTrailer.value);
    const kind = explicitKind === 'mixed' || parsed.explicitMixed ? 'mixed' : 'ai';
    const model = parsed.model ?? aiModelTrailer?.value.trim() ?? null;
    return {
      commitHash: commit.hash,
      shortHash: commit.shortHash,
      kind,
      tool: normalizeToolId(parsed.tool),
      model: model && model.length > 0 ? model : null,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      date: commit.date,
      matchedRule: 'trailer:ai-tool',
    };
  }

  // 3. Co-Authored-By trailers.
  if (aiCoAuthorMatch) {
    const isMixed = explicitKind === 'mixed' || hasHumanCoAuthor;
    const model = aiCoAuthorMatch.model ?? aiModelTrailer?.value.trim() ?? null;
    return {
      commitHash: commit.hash,
      shortHash: commit.shortHash,
      kind: isMixed ? 'mixed' : 'ai',
      tool: aiCoAuthorMatch.rule.id,
      model: model && model.length > 0 ? model : null,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      date: commit.date,
      matchedRule: `co-author:${aiCoAuthorMatch.rule.id}`,
    };
  }

  // 4. Author name / email.
  const authorMatch = matchPerson(commit.authorName, commit.authorEmail, detectors);
  if (authorMatch) {
    const isMixed = explicitKind === 'mixed';
    const model = authorMatch.model ?? aiModelTrailer?.value.trim() ?? null;
    return {
      commitHash: commit.hash,
      shortHash: commit.shortHash,
      kind: isMixed ? 'mixed' : 'ai',
      tool: authorMatch.rule.id,
      model: model && model.length > 0 ? model : null,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      date: commit.date,
      matchedRule: `author-${authorMatch.matchedOn}:${authorMatch.rule.id}`,
    };
  }

  // 5. Committer name / email.
  const committerMatch = matchPerson(commit.committerName, commit.committerEmail, detectors);
  if (committerMatch) {
    const isMixed = explicitKind === 'mixed';
    const model = committerMatch.model ?? aiModelTrailer?.value.trim() ?? null;
    return {
      commitHash: commit.hash,
      shortHash: commit.shortHash,
      kind: isMixed ? 'mixed' : 'ai',
      tool: committerMatch.rule.id,
      model: model && model.length > 0 ? model : null,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      date: commit.date,
      matchedRule: `committer-${committerMatch.matchedOn}:${committerMatch.rule.id}`,
    };
  }

  // 6. Commit body markers (e.g. "Generated with [Claude Code]").
  for (const rule of detectors) {
    if (rule.bodyPattern && rule.bodyPattern.test(commit.body)) {
      const model =
        (rule.modelExtractor ? rule.modelExtractor(commit.body) : null) ??
        aiModelTrailer?.value.trim() ??
        null;
      const isMixed = explicitKind === 'mixed';
      return {
        commitHash: commit.hash,
        shortHash: commit.shortHash,
        kind: isMixed ? 'mixed' : 'ai',
        tool: rule.id,
        model: model && model.length > 0 ? model : null,
        authorName: commit.authorName,
        authorEmail: commit.authorEmail,
        date: commit.date,
        matchedRule: `body:${rule.id}`,
      };
    }
  }

  // Explicit AI-Attribution: mixed without a detected tool name.
  if (explicitKind === 'mixed') {
    return {
      commitHash: commit.hash,
      shortHash: commit.shortHash,
      kind: 'mixed',
      tool: 'unknown-ai',
      model: aiModelTrailer?.value.trim() ?? null,
      authorName: commit.authorName,
      authorEmail: commit.authorEmail,
      date: commit.date,
      matchedRule: 'trailer:ai-attribution=mixed',
    };
  }

  return {
    commitHash: commit.hash,
    shortHash: commit.shortHash,
    kind: 'human',
    tool: null,
    model: null,
    authorName: commit.authorName,
    authorEmail: commit.authorEmail,
    date: commit.date,
    matchedRule: null,
  };
}
