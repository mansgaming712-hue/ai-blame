import pc from 'picocolors';
import type {
  AttributionCounts,
  BlameFileResult,
  BucketStats,
  DiffStats,
  RepoStats,
  ToolStats,
} from '../core/types.js';

export const STICKY_COMMENT_MARKER = '<!-- ai-blame-sticky-comment -->';

export function shouldUseColor(noColorFlag: boolean): boolean {
  if (noColorFlag) {
    return false;
  }
  if (process.env['NO_COLOR'] !== undefined && process.env['NO_COLOR'] !== '') {
    return false;
  }
  if (process.env['FORCE_COLOR'] !== undefined && process.env['FORCE_COLOR'] !== '0') {
    return true;
  }
  return Boolean(process.stdout.isTTY);
}

function makePainter(useColor: boolean) {
  return pc.createColors(useColor);
}

function padRight(text: string, width: number): string {
  if (text.length >= width) {
    return text.slice(0, width);
  }
  return text + ' '.repeat(width - text.length);
}

function padLeft(text: string, width: number): string {
  if (text.length >= width) {
    return text;
  }
  return ' '.repeat(width - text.length) + text;
}

function formatDate(dateIso: string): string {
  if (dateIso.length >= 10) {
    return dateIso.slice(0, 10);
  }
  return '          ';
}

function sanitizeLabel(text: string): string {
  // Replace control characters so terminal output stays safe.
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += text[i] ?? '';
    } else if (code === 0x09) {
      out += '  ';
    }
  }
  return out;
}

export function formatBlameOutput(result: BlameFileResult, useColor: boolean): string {
  const c = makePainter(useColor);
  const lines: string[] = [];

  if (result.isShallow) {
    lines.push(
      c.yellow(
        'warning: shallow repository detected; commits beyond the shallow boundary may show as boundary commits.',
      ),
    );
  }

  const lineNoWidth = Math.max(String(result.lines.length).length, 1);
  const labelWidth = Math.min(
    26,
    Math.max(
      18,
      ...result.lines.map((line) => {
        if (line.kind === 'ai' || line.kind === 'mixed') {
          return (line.model ? `${line.tool ?? 'ai'}/${line.model}` : (line.tool ?? 'ai')).length;
        }
        if (line.kind === 'human') {
          return (line.authorName || 'human').length;
        }
        return 11;
      }),
    ),
  );

  for (const line of result.lines) {
    const rawHash = line.shortHash || '0000000';
    const rawDate = formatDate(line.date);
    const rawLineNo = padLeft(String(line.lineNumber), lineNoWidth);

    let badge: string;
    let label: string;
    switch (line.kind) {
      case 'ai': {
        const toolLabel = line.model ? `${line.tool ?? 'ai'}/${line.model}` : (line.tool ?? 'ai');
        badge = c.magenta(c.bold(' AI  '));
        label = c.magenta(padRight(sanitizeLabel(toolLabel), labelWidth));
        break;
      }
      case 'mixed': {
        const toolLabel = line.model
          ? `${line.tool ?? 'ai'}/${line.model}`
          : (line.tool ?? 'mixed');
        badge = c.yellow(c.bold(' MIX '));
        label = c.yellow(padRight(sanitizeLabel(toolLabel), labelWidth));
        break;
      }
      case 'human': {
        const author = line.authorName || 'human';
        badge = c.cyan('HUM  ');
        label = c.cyan(padRight(sanitizeLabel(author), labelWidth));
        break;
      }
      case 'unknown': {
        badge = c.gray('UNK  ');
        label = c.gray(padRight('uncommitted', labelWidth));
        break;
      }
    }

    const hashPart = c.dim(padRight(rawHash, 7));
    const datePart = c.dim(rawDate);
    const sep = c.dim('│');
    const lineNoPart = c.dim(rawLineNo);
    const codeText = line.content.replace(/\t/g, '  ');
    lines.push(`${badge} ${label} ${hashPart} ${datePart} ${sep} ${lineNoPart} ${sep} ${codeText}`);
  }

  const s = result.summary;
  const summaryParts = [
    c.bold(result.filePath),
    `${s.total} lines`,
    c.magenta(`AI ${s.aiPercent.toFixed(1)}% (${s.ai})`),
    c.cyan(`Human ${s.humanPercent.toFixed(1)}% (${s.human})`),
  ];
  if (s.mixed > 0) {
    summaryParts.push(c.yellow(`Mixed ${s.mixedPercent.toFixed(1)}% (${s.mixed})`));
  }
  if (s.unknown > 0) {
    summaryParts.push(c.gray(`Unknown ${s.unknownPercent.toFixed(1)}% (${s.unknown})`));
  }
  lines.push('');
  lines.push(summaryParts.join(' · '));

  return lines.join('\n') + '\n';
}

function renderBar(aiPct: number, mixedPct: number, width: number, useColor: boolean): string {
  const c = makePainter(useColor);
  const aiBlocks = Math.round((aiPct / 100) * width);
  const mixBlocks = Math.round((mixedPct / 100) * width);
  const humBlocks = Math.max(0, width - aiBlocks - mixBlocks);

  const aiStr = '█'.repeat(Math.min(width, aiBlocks));
  const mixStr = '▓'.repeat(Math.min(Math.max(0, width - aiBlocks), mixBlocks));
  const humStr = '░'.repeat(humBlocks);

  if (!useColor) {
    return `[${aiStr}${mixStr}${humStr}]`;
  }
  return `${c.magenta(aiStr)}${c.yellow(mixStr)}${c.cyan(humStr)}`;
}

function formatBucketTable(
  title: string,
  rows: readonly BucketStats[],
  maxRows: number,
  useColor: boolean,
): string[] {
  const c = makePainter(useColor);
  const out: string[] = [c.bold(title)];
  if (rows.length === 0) {
    out.push(c.dim('  (none)'));
    return out;
  }

  const shown = rows.slice(0, maxRows);
  const showMixed = shown.some((r) => r.counts.mixed > 0);
  const nameWidth = Math.min(42, Math.max(12, ...shown.map((r) => r.name.length)));

  for (const row of shown) {
    const label = padRight(truncateMiddle(sanitizeLabel(row.name), nameWidth), nameWidth);
    const bar = renderBar(row.counts.aiPercent, row.counts.mixedPercent, 16, useColor);
    const pct = `AI ${padLeft(row.counts.aiPercent.toFixed(1), 5)}%`;
    const mix = showMixed ? `  Mixed ${padLeft(row.counts.mixedPercent.toFixed(1), 5)}%` : '';
    const hum = `Human ${padLeft(row.counts.humanPercent.toFixed(1), 5)}%`;
    const lines = `${padLeft(String(row.counts.total), 6)} lines`;
    out.push(`  ${label}  ${bar}  ${pct}${mix}  ${hum}  ${c.dim(lines)}`);
  }

  if (rows.length > maxRows) {
    out.push(c.dim(`  ... and ${rows.length - maxRows} more`));
  }
  return out;
}

function formatToolTable(
  tools: readonly ToolStats[],
  useColor: boolean,
  title = 'By Tool',
): string[] {
  const c = makePainter(useColor);
  const out: string[] = [c.bold(title)];
  if (tools.length === 0) {
    out.push(c.dim('  (no AI-attributed lines detected)'));
    return out;
  }
  const names = tools.map((t) => (t.model ? `${t.tool}/${t.model}` : t.tool));
  const width = Math.min(42, Math.max(12, ...names.map((n) => n.length)));
  for (let i = 0; i < tools.length; i++) {
    const t = tools[i];
    const name = names[i];
    if (!t || !name) continue;
    const label = padRight(sanitizeLabel(name), width);
    const bar = renderBar(t.percentOfAi, 0, 16, useColor);
    out.push(
      `  ${c.magenta(label)}  ${bar}  ${padLeft(t.percentOfTotal.toFixed(1), 5)}% of repo  ${c.dim(`${padLeft(String(t.lines), 6)} lines`)}`,
    );
  }
  return out;
}

function truncateMiddle(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text;
  }
  if (maxLen <= 5) {
    return text.slice(0, maxLen);
  }
  const half = Math.floor((maxLen - 3) / 2);
  return `${text.slice(0, half)}...${text.slice(text.length - half)}`;
}

function formatSummaryHeader(s: AttributionCounts, useColor: boolean): string[] {
  const c = makePainter(useColor);
  const lines = [
    `  Total lines:  ${c.bold(String(s.total))}`,
    `  AI:           ${c.magenta(`${s.aiPercent.toFixed(1)}% (${s.ai})`)}`,
    `  Human:        ${c.cyan(`${s.humanPercent.toFixed(1)}% (${s.human})`)}`,
  ];
  if (s.mixed > 0) {
    lines.push(`  Mixed:        ${c.yellow(`${s.mixedPercent.toFixed(1)}% (${s.mixed})`)}`);
  }
  if (s.unknown > 0) {
    lines.push(`  Unknown:      ${c.gray(`${s.unknownPercent.toFixed(1)}% (${s.unknown})`)}`);
  }
  return lines;
}

export function formatStatsOutput(stats: RepoStats, useColor: boolean): string {
  const c = makePainter(useColor);
  const out: string[] = [];

  out.push(c.bold(`ai-blame stats (${stats.scope})`));
  if (stats.isShallow) {
    out.push(
      c.yellow(
        'warning: shallow repository detected; attribution may only reflect shallow history.',
      ),
    );
  }
  out.push(
    c.dim(
      `Files scanned: ${stats.totalFiles} (skipped ${stats.skippedBinaryFiles} binary, ${stats.skippedIgnoredFiles} ignored)`,
    ),
  );
  out.push('');
  out.push(...formatSummaryHeader(stats.summary, useColor));
  out.push('');
  out.push(
    ...formatToolTable(
      stats.byTool,
      useColor,
      stats.summary.mixed > 0 ? 'By Tool (AI + Mixed)' : 'By Tool',
    ),
  );
  out.push('');
  out.push(...formatBucketTable('By Folder', stats.byFolder, 15, useColor));
  out.push('');
  out.push(
    ...formatBucketTable(
      'By File (top 20)',
      stats.byFile.map((f) => ({ name: f.path, counts: f.counts })),
      20,
      useColor,
    ),
  );
  out.push('');
  out.push(...formatBucketTable('By Author', stats.byAuthor, 15, useColor));
  out.push('');
  out.push(...formatBucketTable('By Month', stats.byMonth, 24, useColor));

  return out.join('\n') + '\n';
}

function escapeMarkdownInline(text: string): string {
  return text.replace(/`/g, "'").replace(/\|/g, '\\|');
}

export function formatDiffMarkdown(stats: DiffStats): string {
  const s = stats.summary;
  const lines: string[] = [STICKY_COMMENT_MARKER, '## 🤖 `ai-blame` Diff Attribution Report', ''];

  if (s.total === 0) {
    lines.push('No added or modified text lines detected in this diff.');
    return lines.join('\n') + '\n';
  }

  lines.push(
    '| Metric | Lines | Share |',
    '| --- | ---: | ---: |',
    `| **AI** | ${s.ai} | **${s.aiPercent.toFixed(1)}%** |`,
    `| **Human** | ${s.human} | ${s.humanPercent.toFixed(1)}% |`,
  );
  if (s.mixed > 0) {
    lines.push(`| **Mixed** | ${s.mixed} | ${s.mixedPercent.toFixed(1)}% |`);
  }
  if (s.unknown > 0) {
    lines.push(`| **Unknown** | ${s.unknown} | ${s.unknownPercent.toFixed(1)}% |`);
  }
  lines.push(`| **Total added/changed** | ${s.total} | 100.0% |`);

  if (stats.byTool.length > 0) {
    lines.push(
      '',
      '### Tools Detected',
      '',
      '| Tool | Model | Lines | Share |',
      '| --- | --- | ---: | ---: |',
    );
    for (const t of stats.byTool) {
      const safeTool = escapeMarkdownInline(t.tool);
      const safeModel = t.model ? `\`${escapeMarkdownInline(t.model)}\`` : '—';
      lines.push(
        `| \`${safeTool}\` | ${safeModel} | ${t.lines} | ${t.percentOfTotal.toFixed(1)}% |`,
      );
    }
  }

  if (stats.files.length > 0) {
    lines.push(
      '',
      '### Files Changed',
      '',
      '| File | AI | Human | Mixed | Total |',
      '| --- | ---: | ---: | ---: | ---: |',
    );
    for (const f of stats.files.slice(0, 30)) {
      lines.push(
        `| \`${escapeMarkdownInline(f.path)}\` | ${f.counts.aiPercent.toFixed(1)}% (${f.counts.ai}) | ${f.counts.human} | ${f.counts.mixed} | ${f.counts.total} |`,
      );
    }
    if (stats.files.length > 30) {
      lines.push('', `_...and ${stats.files.length - 30} more files._`);
    }
  }

  lines.push(
    '',
    '<sub>Generated offline by [ai-blame](https://github.com/mansgaming712-hue/ai-blame) — no code leaves your runner.</sub>',
  );

  return lines.join('\n') + '\n';
}

export function formatDiffText(stats: DiffStats, useColor: boolean): string {
  const c = makePainter(useColor);
  const out: string[] = [
    c.bold(`ai-blame diff (${stats.base}..${stats.head})`),
    '',
    ...formatSummaryHeader(stats.summary, useColor),
    '',
    ...formatToolTable(stats.byTool, useColor),
    '',
    ...formatBucketTable(
      'Files Changed',
      stats.files.map((f) => ({ name: f.path, counts: f.counts })),
      30,
      useColor,
    ),
  ];
  return out.join('\n') + '\n';
}
