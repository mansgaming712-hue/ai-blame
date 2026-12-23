import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const CLI_PATH = path.resolve('dist/cli.js');
const OUT_DIR = path.resolve('docs/assets');
fs.mkdirSync(OUT_DIR, { recursive: true });

function escapeXml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const ANSI_COLORS = {
  30: '#64748b',
  31: '#f87171',
  32: '#4ade80',
  33: '#facc15',
  34: '#60a5fa',
  35: '#c084fc',
  36: '#22d3ee',
  37: '#e2e8f0',
  90: '#64748b',
};

function parseAnsiLine(line) {
  const spans = [];
  let fg = '#e2e8f0';
  let bold = false;
  let dim = false;
  const re = /\x1b\[([0-9;]*)m/g;
  let lastIdx = 0;
  let match;

  while ((match = re.exec(line)) !== null) {
    if (match.index > lastIdx) {
      spans.push({ text: line.slice(lastIdx, match.index), fg, bold, dim });
    }
    const codes = (match[1] || '0').split(';').map((c) => Number.parseInt(c || '0', 10));
    for (const code of codes) {
      if (code === 0) {
        fg = '#e2e8f0';
        bold = false;
        dim = false;
      } else if (code === 1) {
        bold = true;
      } else if (code === 2) {
        dim = true;
      } else if (code === 22) {
        bold = false;
        dim = false;
      } else if (code === 39) {
        fg = '#e2e8f0';
      } else if (ANSI_COLORS[code]) {
        fg = ANSI_COLORS[code];
      }
    }
    lastIdx = re.lastIndex;
  }

  if (lastIdx < line.length) {
    spans.push({ text: line.slice(lastIdx), fg, bold, dim });
  }
  return spans;
}

function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, '');
}

const targetFile = process.argv[2] || 'src/core/errors.ts';
const res = spawnSync(process.execPath, [CLI_PATH, targetFile], {
  cwd: process.cwd(),
  env: { ...process.env, FORCE_COLOR: '1' },
  encoding: 'utf8',
  windowsHide: true,
});

if (res.status !== 0) {
  process.stderr.write(`Failed to run ai-blame on ${targetFile}: ${res.stderr}\n`);
  process.exit(res.status || 1);
}

const rawLines = res.stdout.replace(/\r\n/g, '\n').trimEnd().split('\n');
// Keep the first 20 lines + summary footer if the file is long.
let displayLines = rawLines;
if (rawLines.length > 22) {
  displayLines = [
    ...rawLines.slice(0, 18),
    '\x1b[2m  ... (truncated for screenshot) ...\x1b[0m',
    '',
    rawLines[rawLines.length - 1],
  ];
}

const promptLine = `\x1b[32m$\x1b[0m ai-blame ${targetFile}`;
const allLines = [promptLine, '', ...displayLines];

const fontSize = 13;
const lineHeight = 20;
const padX = 22;
const padTop = 52;
const padBottom = 22;
const maxChars = Math.max(...allLines.map((l) => stripAnsi(l).length), 72);
const width = Math.max(820, Math.round(maxChars * 7.85) + padX * 2);
const height = padTop + allLines.length * lineHeight + padBottom;

const textRows = allLines
  .map((line, i) => {
    const y = padTop + i * lineHeight + 14;
    const spans = parseAnsiLine(line);
    if (spans.length === 0) {
      return '';
    }
    const tspans = spans
      .map((sp) => {
        const attrs = [`fill="${sp.fg}"`];
        if (sp.bold) attrs.push('font-weight="700"');
        if (sp.dim) attrs.push('fill-opacity="0.65"');
        return `<tspan ${attrs.join(' ')}>${escapeXml(sp.text)}</tspan>`;
      })
      .join('');
    return `<text x="${padX}" y="${y}" xml:space="preserve">${tspans}</text>`;
  })
  .filter(Boolean)
  .join('\n    ');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="ai-blame terminal output">
  <defs>
    <filter id="shadow" x="-5%" y="-5%" width="110%" height="115%">
      <feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#0f172a" stroke="#1e293b" stroke-width="1"/>
  <path d="M0 12 Q0 0 12 0 H${width - 12} Q${width} 0 ${width} 12 V38 H0 Z" fill="#1e293b"/>
  <circle cx="20" cy="19" r="6" fill="#ff5f56"/>
  <circle cx="40" cy="19" r="6" fill="#ffbd2e"/>
  <circle cx="60" cy="19" r="6" fill="#27c93f"/>
  <text x="${width / 2}" y="24" text-anchor="middle" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="12" fill="#94a3b8">ai-blame — ${escapeXml(targetFile)}</text>
  <g font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="${fontSize}">
    ${textRows}
  </g>
</svg>
`;

const outPath = path.join(OUT_DIR, 'screenshot.svg');
fs.writeFileSync(outPath, svg, 'utf8');
console.log(`Generated ${outPath} (${width}x${height}) from real output of ${targetFile}`);
