import { afterEach, describe, expect, it } from 'vitest';
import { createIgnoreMatcher, loadConfig, validateConfig } from '../../src/core/config.js';
import { createTempDir, removeDirSafe } from '../helpers/temp-repo.js';
import fs from 'node:fs';
import path from 'node:path';

describe('config loader and validator', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) removeDirSafe(d);
    }
  });

  it('returns default config when .aiblame.toml is absent', () => {
    const dir = createTempDir('ai-blame-cfg-');
    dirs.push(dir);
    expect(loadConfig(dir)).toEqual({ ignore: [], detectors: [] });
  });

  it('loads valid ignore patterns and custom detectors', () => {
    const dir = createTempDir('ai-blame-cfg-');
    dirs.push(dir);
    fs.writeFileSync(
      path.join(dir, '.aiblame.toml'),
      `
ignore = ["dist/**", "*.lock", "generated/"]

[[detectors]]
id = "acme-ai"
name = "Acme AI"
author_email = '@acme-ai\\.internal$'
model = "acme-v1"
`,
      'utf8',
    );
    const cfg = loadConfig(dir);
    expect(cfg.ignore).toEqual(['dist/**', '*.lock', 'generated/']);
    expect(cfg.detectors).toHaveLength(1);
    expect(cfg.detectors[0]?.id).toBe('acme-ai');
  });

  it('rejects unknown keys, invalid regex, and empty matcher detectors', () => {
    expect(() => validateConfig({ bogus: true }, 'test.toml')).toThrow(/Unknown key "bogus"/);
    expect(() =>
      validateConfig({ detectors: [{ id: 'bad', author_email: '[unclosed' }] }, 'test.toml'),
    ).toThrow(/Invalid regex/);
    expect(() => validateConfig({ detectors: [{ id: 'empty' }] }, 'test.toml')).toThrow(
      /at least one matcher/,
    );
    expect(() => validateConfig({ ignore: [123] }, 'test.toml')).toThrow(/array of glob strings/);
  });

  it('reports friendly error on malformed TOML', () => {
    const dir = createTempDir('ai-blame-cfg-');
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, '.aiblame.toml'), 'ignore = [unterminated', 'utf8');
    expect(() => loadConfig(dir)).toThrow(/Failed to parse TOML/);
  });

  it('matches globs accurately across folders and extensions', () => {
    const isIgnored = createIgnoreMatcher(['dist/**', '*.min.js', 'vendor', 'docs/assets/']);
    expect(isIgnored('dist/cli.js')).toBe(true);
    expect(isIgnored('dist/sub/file.js')).toBe(true);
    expect(isIgnored('src/bundle.min.js')).toBe(true);
    expect(isIgnored('vendor/lib/a.ts')).toBe(true);
    expect(isIgnored('docs/assets/logo.svg')).toBe(true);
    expect(isIgnored('src/index.ts')).toBe(false);
    expect(isIgnored('src/distribution.ts')).toBe(false);
  });
});
