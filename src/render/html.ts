import type { BucketStats, RepoStats, ToolStats } from '../core/types.js';
import { escapeXml } from './badge.js';

function escapeHtml(text: string): string {
  return escapeXml(text);
}

const COLORS = {
  ai: '#a855f7',
  mixed: '#eab308',
  human: '#06b6d4',
  unknown: '#64748b',
};

function renderDonutSvg(stats: RepoStats): string {
  const s = stats.summary;
  const radius = 70;
  const circumference = 2 * Math.PI * radius;
  const segments = [
    { label: 'AI', value: s.ai, color: COLORS.ai },
    { label: 'Mixed', value: s.mixed, color: COLORS.mixed },
    { label: 'Human', value: s.human, color: COLORS.human },
    { label: 'Unknown', value: s.unknown, color: COLORS.unknown },
  ].filter((seg) => seg.value > 0);

  let offset = 0;
  const arcs: string[] = [];
  if (s.total === 0) {
    arcs.push(
      `<circle cx="100" cy="100" r="${radius}" fill="none" stroke="var(--border)" stroke-width="24"/>`,
    );
  } else {
    for (const seg of segments) {
      const length = (seg.value / s.total) * circumference;
      arcs.push(
        `<circle cx="100" cy="100" r="${radius}" fill="none" stroke="${seg.color}" stroke-width="24" stroke-dasharray="${length.toFixed(2)} ${circumference.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 100 100)"><title>${escapeHtml(seg.label)}: ${seg.value} lines</title></circle>`,
      );
      offset += length;
    }
  }

  return `<svg viewBox="0 0 200 200" width="200" height="200" role="img" aria-label="AI vs Human line breakdown">
  ${arcs.join('\n  ')}
  <text x="100" y="96" text-anchor="middle" font-size="28" font-weight="700" fill="var(--fg)">${s.aiPercent.toFixed(1)}%</text>
  <text x="100" y="118" text-anchor="middle" font-size="12" fill="var(--muted)">AI-written</text>
</svg>`;
}

function renderToolsBarSvg(tools: readonly ToolStats[]): string {
  if (tools.length === 0) {
    return `<div class="empty">No AI-attributed lines detected.</div>`;
  }
  const top = tools.slice(0, 10);
  const maxLines = Math.max(1, ...top.map((t) => t.lines));
  const rowH = 30;
  const height = top.length * rowH + 16;
  const labelW = 160;
  const barMaxW = 320;
  const totalW = labelW + barMaxW + 100;

  const rows = top.map((t, i) => {
    const y = i * rowH + 8;
    const rawName = t.model ? `${t.tool}/${t.model}` : t.tool;
    const name = rawName.length > 22 ? `${rawName.slice(0, 19)}...` : rawName;
    const w = Math.max(2, (t.lines / maxLines) * barMaxW);
    return `<g>
      <text x="${labelW - 10}" y="${y + 17}" text-anchor="end" font-size="12" fill="var(--fg)">${escapeHtml(name)}</text>
      <rect x="${labelW}" y="${y + 4}" width="${barMaxW}" height="18" rx="4" fill="var(--track)"/>
      <rect x="${labelW}" y="${y + 4}" width="${w.toFixed(1)}" height="18" rx="4" fill="${COLORS.ai}">
        <title>${escapeHtml(rawName)}: ${t.lines} ${t.lines === 1 ? 'line' : 'lines'} (${t.percentOfTotal.toFixed(1)}%)</title>
      </rect>
      <text x="${labelW + barMaxW + 10}" y="${y + 17}" font-size="12" fill="var(--muted)">${t.lines} (${t.percentOfTotal.toFixed(1)}%)</text>
    </g>`;
  });

  return `<svg viewBox="0 0 ${totalW} ${height}" width="100%" role="img" aria-label="Lines by AI tool">
  ${rows.join('\n  ')}
</svg>`;
}

function renderMonthlySvg(months: readonly BucketStats[]): string {
  if (months.length === 0) {
    return `<div class="empty">No monthly commit history available.</div>`;
  }
  const shown = months.slice(-18);
  const maxTotal = Math.max(1, ...shown.map((m) => m.counts.total));
  const chartW = 680;
  const chartH = 200;
  const padLeft = 44;
  const padBottom = 36;
  const padTop = 16;
  const plotW = chartW - padLeft - 16;
  const plotH = chartH - padTop - padBottom;
  const step = plotW / shown.length;
  const barW = Math.min(36, Math.max(8, step * 0.68));

  const bars = shown.map((m, i) => {
    const x = padLeft + i * step + (step - barW) / 2;
    const scale = plotH / maxTotal;
    const hAi = m.counts.ai * scale;
    const hMix = m.counts.mixed * scale;
    const hHum = m.counts.human * scale;
    const hUnk = m.counts.unknown * scale;

    let y = padTop + plotH;
    const rects: string[] = [];
    const pushSeg = (h: number, color: string, label: string, count: number) => {
      if (h <= 0) return;
      y -= h;
      rects.push(
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="${color}"><title>${escapeHtml(m.name)} — ${label}: ${count}</title></rect>`,
      );
    };
    pushSeg(hAi, COLORS.ai, 'AI', m.counts.ai);
    pushSeg(hMix, COLORS.mixed, 'Mixed', m.counts.mixed);
    pushSeg(hHum, COLORS.human, 'Human', m.counts.human);
    pushSeg(hUnk, COLORS.unknown, 'Unknown', m.counts.unknown);

    const shortLabel = m.name.length === 7 ? m.name.slice(2) : m.name;
    const showLabel = shown.length <= 12 || i % 2 === 0 || i === shown.length - 1;
    const labelEl = showLabel
      ? `<text x="${(x + barW / 2).toFixed(1)}" y="${chartH - 12}" text-anchor="middle" font-size="10" fill="var(--muted)">${escapeHtml(shortLabel)}</text>`
      : '';
    return `<g>${rects.join('')}${labelEl}</g>`;
  });

  return `<svg viewBox="0 0 ${chartW} ${chartH}" width="100%" role="img" aria-label="Attribution by month">
  <line x1="${padLeft}" y1="${padTop}" x2="${padLeft}" y2="${padTop + plotH}" stroke="var(--border)"/>
  <line x1="${padLeft}" y1="${padTop + plotH}" x2="${chartW - 16}" y2="${padTop + plotH}" stroke="var(--border)"/>
  <text x="${padLeft - 6}" y="${padTop + 10}" text-anchor="end" font-size="10" fill="var(--muted)">${maxTotal}</text>
  <text x="${padLeft - 6}" y="${padTop + plotH}" text-anchor="end" font-size="10" fill="var(--muted)">0</text>
  ${bars.join('\n  ')}
</svg>`;
}

function renderTableRows(rows: readonly BucketStats[], limit: number): string {
  if (rows.length === 0) {
    return `<tr><td colspan="6" class="empty">None</td></tr>`;
  }
  return rows
    .slice(0, limit)
    .map(
      (r) => `<tr>
        <td class="mono">${escapeHtml(r.name)}</td>
        <td class="num">${r.counts.aiPercent.toFixed(1)}%</td>
        <td class="num">${r.counts.ai}</td>
        <td class="num">${r.counts.human}</td>
        <td class="num">${r.counts.mixed}</td>
        <td class="num">${r.counts.total}</td>
      </tr>`,
    )
    .join('\n');
}

export function renderHtmlReport(stats: RepoStats): string {
  const s = stats.summary;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ai-blame report — ${escapeHtml(stats.scope)}</title>
<style>
  :root {
    --bg: #f8fafc;
    --card: #ffffff;
    --fg: #0f172a;
    --muted: #64748b;
    --border: #e2e8f0;
    --track: #e2e8f0;
    --ai: #a855f7;
    --mixed: #eab308;
    --human: #06b6d4;
    --unknown: #64748b;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0b1120;
      --card: #111827;
      --fg: #f1f5f9;
      --muted: #94a3b8;
      --border: #1e293b;
      --track: #1e293b;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg);
    color: var(--fg);
    line-height: 1.5;
  }
  .container { max-width: 1120px; margin: 0 auto; padding: 28px 20px 48px; }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 24px; }
  h1 { margin: 0; font-size: 26px; letter-spacing: -0.02em; }
  h2 { margin: 0 0 14px; font-size: 16px; }
  .meta { font-size: 13px; color: var(--muted); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; margin-bottom: 20px; }
  .charts { display: grid; grid-template-columns: 260px 1fr; gap: 16px; margin-bottom: 20px; }
  @media (max-width: 780px) { .charts { grid-template-columns: 1fr; } }
  .card {
    background: var(--card);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 18px 20px;
    margin-bottom: 18px;
  }
  .kpi-label { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .kpi-value { font-size: 28px; font-weight: 700; margin-top: 4px; }
  .ai-color { color: var(--ai); }
  .human-color { color: var(--human); }
  .mixed-color { color: var(--mixed); }
  .donut-wrap { display: flex; flex-direction: column; align-items: center; gap: 12px; }
  .legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; font-size: 12px; color: var(--muted); }
  .dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 5px; vertical-align: -1px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid var(--border); text-align: left; }
  th { font-weight: 600; color: var(--muted); font-size: 12px; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; word-break: break-all; }
  .empty { color: var(--muted); font-size: 13px; padding: 12px 0; }
  footer { text-align: center; font-size: 12px; color: var(--muted); margin-top: 24px; }
</style>
</head>
<body>
<div class="container">
  <header>
    <div>
      <h1>ai-blame report</h1>
      <div class="meta">Scope: <span class="mono">${escapeHtml(stats.scope)}</span> · Branch: <span class="mono">${escapeHtml(stats.branch ?? 'detached HEAD')}</span> · Files: ${stats.totalFiles}${stats.isShallow ? ' · Shallow clone' : ''}</div>
    </div>
    <div class="meta">Generated ${escapeHtml(stats.generatedAt)} · Offline (no external requests)</div>
  </header>

  <section class="grid">
    <div class="card">
      <div class="kpi-label">Total lines</div>
      <div class="kpi-value">${s.total.toLocaleString('en-US')}</div>
    </div>
    <div class="card">
      <div class="kpi-label">AI-written</div>
      <div class="kpi-value ai-color">${s.aiPercent.toFixed(1)}%</div>
      <div class="meta">${s.ai.toLocaleString('en-US')} lines</div>
    </div>
    <div class="card">
      <div class="kpi-label">Human-written</div>
      <div class="kpi-value human-color">${s.humanPercent.toFixed(1)}%</div>
      <div class="meta">${s.human.toLocaleString('en-US')} lines</div>
    </div>
    <div class="card">
      <div class="kpi-label">Mixed</div>
      <div class="kpi-value mixed-color">${s.mixedPercent.toFixed(1)}%</div>
      <div class="meta">${s.mixed.toLocaleString('en-US')} lines</div>
    </div>
  </section>

  <section class="charts">
    <div class="card donut-wrap">
      <h2>Breakdown</h2>
      ${renderDonutSvg(stats)}
      <div class="legend">
        <span><i class="dot" style="background:${COLORS.ai}"></i>AI</span>
        <span><i class="dot" style="background:${COLORS.mixed}"></i>Mixed</span>
        <span><i class="dot" style="background:${COLORS.human}"></i>Human</span>
        <span><i class="dot" style="background:${COLORS.unknown}"></i>Unknown</span>
      </div>
    </div>
    <div class="card">
      <h2>By AI Tool</h2>
      ${renderToolsBarSvg(stats.byTool)}
    </div>
  </section>

  <section class="card">
    <h2>Attribution Over Time (by Commit Month)</h2>
    ${renderMonthlySvg(stats.byMonth)}
  </section>

  <section class="card">
    <h2>By Folder</h2>
    <table>
      <thead><tr><th>Folder</th><th class="num">AI %</th><th class="num">AI</th><th class="num">Human</th><th class="num">Mixed</th><th class="num">Total</th></tr></thead>
      <tbody>${renderTableRows(stats.byFolder, 50)}</tbody>
    </table>
  </section>

  <section class="card">
    <h2>By File (top 50)</h2>
    <table>
      <thead><tr><th>File</th><th class="num">AI %</th><th class="num">AI</th><th class="num">Human</th><th class="num">Mixed</th><th class="num">Total</th></tr></thead>
      <tbody>${renderTableRows(
        stats.byFile.map((f) => ({ name: f.path, counts: f.counts })),
        50,
      )}</tbody>
    </table>
  </section>

  <section class="card">
    <h2>By Author</h2>
    <table>
      <thead><tr><th>Author</th><th class="num">AI %</th><th class="num">AI</th><th class="num">Human</th><th class="num">Mixed</th><th class="num">Total</th></tr></thead>
      <tbody>${renderTableRows(stats.byAuthor, 50)}</tbody>
    </table>
  </section>

  <footer>Generated by ai-blame (schema v${escapeHtml(stats.schemaVersion)}) · 100% offline self-contained HTML</footer>
</div>
</body>
</html>
`;
}
