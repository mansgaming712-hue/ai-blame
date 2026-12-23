export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function badgeColorForPercent(aiPercent: number): string {
  if (aiPercent >= 75) return '#9333ea'; // vivid purple
  if (aiPercent >= 50) return '#7c3aed'; // purple
  if (aiPercent >= 25) return '#2563eb'; // blue
  if (aiPercent > 0) return '#0d9488'; // teal
  return '#16a34a'; // green
}

function estimateTextWidth(text: string): number {
  // Approximate width in pixels for Verdana/DejaVu Sans 11px.
  return Math.round(text.length * 6.5) + 12;
}

export function renderBadgeSvg(aiPercent: number, label = 'AI-written'): string {
  const clamped = Number.isFinite(aiPercent) ? Math.max(0, Math.min(100, aiPercent)) : 0;
  const rounded = Math.round(clamped);
  const value = `${rounded}%`;
  const title = `${label}: ${value}`;
  const color = badgeColorForPercent(rounded);

  const labelWidth = Math.max(54, estimateTextWidth(label));
  const valueWidth = Math.max(38, estimateTextWidth(value));
  const totalWidth = labelWidth + valueWidth;

  const labelCenter = (labelWidth / 2) * 10;
  const valueCenter = (labelWidth + valueWidth / 2) * 10;
  const labelTextLen = (labelWidth - 10) * 10;
  const valueTextLen = (valueWidth - 10) * 10;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${escapeXml(title)}">
  <title>${escapeXml(title)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="20" rx="3" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${labelWidth}" height="20" fill="#555"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${color}"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">
    <text aria-hidden="true" x="${labelCenter}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${labelTextLen}">${escapeXml(label)}</text>
    <text x="${labelCenter}" y="140" transform="scale(.1)" fill="#fff" textLength="${labelTextLen}">${escapeXml(label)}</text>
    <text aria-hidden="true" x="${valueCenter}" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="${valueTextLen}">${escapeXml(value)}</text>
    <text x="${valueCenter}" y="140" transform="scale(.1)" fill="#fff" textLength="${valueTextLen}">${escapeXml(value)}</text>
  </g>
</svg>
`;
}
