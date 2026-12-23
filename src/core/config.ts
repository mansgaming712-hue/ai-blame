import fs from 'node:fs';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { AiBlameError } from './errors.js';
import { toPosixPath } from './git.js';
import type { AiBlameConfig, CustomDetectorConfig } from './types.js';

export const DEFAULT_CONFIG_FILENAME = '.aiblame.toml';

const ALLOWED_TOP_LEVEL_KEYS = new Set(['ignore', 'detectors']);
const ALLOWED_DETECTOR_KEYS = new Set([
  'id',
  'name',
  'co_author',
  'author_name',
  'author_email',
  'body',
  'model',
]);

export function defaultConfig(): AiBlameConfig {
  return {
    ignore: [],
    detectors: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateRegex(pattern: string, fieldName: string, detectorId: string): void {
  try {
    new RegExp(pattern, 'i');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new AiBlameError(
      'CONFIG_ERROR',
      `Invalid regex in detector "${detectorId}" field "${fieldName}": ${msg}`,
    );
  }
}

export function validateConfig(raw: unknown, sourceLabel: string): AiBlameConfig {
  if (!isRecord(raw)) {
    throw new AiBlameError(
      'CONFIG_ERROR',
      `Invalid config in ${sourceLabel}: expected a TOML table.`,
    );
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      throw new AiBlameError(
        'CONFIG_ERROR',
        `Unknown key "${key}" in ${sourceLabel}. Allowed keys: ignore, detectors.`,
      );
    }
  }

  const ignore: string[] = [];
  if (raw['ignore'] !== undefined) {
    const rawIgnore = raw['ignore'];
    if (!Array.isArray(rawIgnore) || !rawIgnore.every((item) => typeof item === 'string')) {
      throw new AiBlameError(
        'CONFIG_ERROR',
        `Invalid "ignore" in ${sourceLabel}: expected an array of glob strings.`,
      );
    }
    for (const pattern of rawIgnore) {
      const trimmed = pattern.trim();
      if (trimmed.length === 0) {
        throw new AiBlameError(
          'CONFIG_ERROR',
          `Invalid "ignore" entry in ${sourceLabel}: glob patterns cannot be empty.`,
        );
      }
      ignore.push(toPosixPath(trimmed));
    }
  }

  const detectors: CustomDetectorConfig[] = [];
  if (raw['detectors'] !== undefined) {
    const rawDetectors = raw['detectors'];
    if (!Array.isArray(rawDetectors)) {
      throw new AiBlameError(
        'CONFIG_ERROR',
        `Invalid "detectors" in ${sourceLabel}: expected an array of [[detectors]] tables.`,
      );
    }

    for (let i = 0; i < rawDetectors.length; i++) {
      const entry = rawDetectors[i];
      if (!isRecord(entry)) {
        throw new AiBlameError(
          'CONFIG_ERROR',
          `Invalid detectors[${i}] in ${sourceLabel}: expected a table.`,
        );
      }
      for (const key of Object.keys(entry)) {
        if (!ALLOWED_DETECTOR_KEYS.has(key)) {
          throw new AiBlameError(
            'CONFIG_ERROR',
            `Unknown key "${key}" in detectors[${i}] of ${sourceLabel}. Allowed keys: ${Array.from(ALLOWED_DETECTOR_KEYS).join(', ')}.`,
          );
        }
      }

      const id = entry['id'];
      if (typeof id !== 'string' || id.trim().length === 0) {
        throw new AiBlameError(
          'CONFIG_ERROR',
          `Invalid detectors[${i}] in ${sourceLabel}: "id" must be a non-empty string.`,
        );
      }
      const trimmedId = id.trim();

      const cfg: CustomDetectorConfig = { id: trimmedId };
      for (const field of [
        'name',
        'co_author',
        'author_name',
        'author_email',
        'body',
        'model',
      ] as const) {
        const val = entry[field];
        if (val !== undefined) {
          if (typeof val !== 'string' || val.trim().length === 0) {
            throw new AiBlameError(
              'CONFIG_ERROR',
              `Invalid detector "${trimmedId}" in ${sourceLabel}: "${field}" must be a non-empty string.`,
            );
          }
          cfg[field] = val.trim();
        }
      }

      if (cfg.co_author) validateRegex(cfg.co_author, 'co_author', trimmedId);
      if (cfg.author_name) validateRegex(cfg.author_name, 'author_name', trimmedId);
      if (cfg.author_email) validateRegex(cfg.author_email, 'author_email', trimmedId);
      if (cfg.body) validateRegex(cfg.body, 'body', trimmedId);

      if (!cfg.co_author && !cfg.author_name && !cfg.author_email && !cfg.body) {
        throw new AiBlameError(
          'CONFIG_ERROR',
          `Invalid detector "${trimmedId}" in ${sourceLabel}: specify at least one matcher (co_author, author_name, author_email, or body).`,
        );
      }

      detectors.push(cfg);
    }
  }

  return { ignore, detectors };
}

export function loadConfig(repoRoot: string, explicitConfigPath?: string): AiBlameConfig {
  const configPath = explicitConfigPath
    ? path.resolve(explicitConfigPath)
    : path.join(repoRoot, DEFAULT_CONFIG_FILENAME);

  if (!fs.existsSync(configPath)) {
    if (explicitConfigPath) {
      throw new AiBlameError('CONFIG_ERROR', `Config file not found: ${explicitConfigPath}`);
    }
    return defaultConfig();
  }

  let content: string;
  try {
    content = fs.readFileSync(configPath, 'utf8');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new AiBlameError('CONFIG_ERROR', `Could not read config file "${configPath}": ${msg}`);
  }

  let parsed: unknown;
  try {
    parsed = parseToml(content);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new AiBlameError('CONFIG_ERROR', `Failed to parse TOML in "${configPath}": ${msg}`);
  }

  return validateConfig(parsed, configPath);
}

/**
 * Compiles a repository-relative glob pattern (*, **, ?, directory prefix) into a RegExp.
 */
export function globToRegExp(rawPattern: string): RegExp {
  let pattern = toPosixPath(rawPattern.trim());
  if (pattern.startsWith('./')) {
    pattern = pattern.slice(2);
  }
  if (pattern.startsWith('/')) {
    pattern = pattern.slice(1);
  }
  if (pattern.endsWith('/')) {
    pattern = `${pattern}**`;
  }

  let regex = '^';
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 3;
        } else {
          regex += '.*';
          i += 2;
        }
      } else {
        regex += '[^/]*';
        i += 1;
      }
    } else if (ch === '?') {
      regex += '[^/]';
      i += 1;
    } else if (ch !== undefined && /[.+^${}()|[\]\\]/.test(ch)) {
      regex += `\\${ch}`;
      i += 1;
    } else if (ch !== undefined) {
      regex += ch;
      i += 1;
    }
  }
  regex += '$';
  return new RegExp(regex, process.platform === 'win32' ? 'i' : '');
}

export function createIgnoreMatcher(
  patterns: readonly string[],
): (relPosixPath: string) => boolean {
  if (patterns.length === 0) {
    return () => false;
  }
  const compiled = patterns.map((raw) => {
    const p = toPosixPath(raw.trim()).replace(/^\.\//, '');
    // Match both exact path and prefix when user supplies a plain folder name without glob chars.
    const isPlainDir = !/[*?]/.test(p) && !p.endsWith('/');
    return {
      exact: globToRegExp(p),
      dir: isPlainDir ? globToRegExp(`${p}/**`) : null,
      basename: !p.includes('/') && !p.endsWith('/') ? globToRegExp(`**/${p}`) : null,
    };
  });

  return (relPosixPath: string): boolean => {
    const norm = toPosixPath(relPosixPath).replace(/^\.\//, '');
    for (const entry of compiled) {
      if (entry.exact.test(norm)) {
        return true;
      }
      if (entry.dir && entry.dir.test(norm)) {
        return true;
      }
      if (entry.basename && entry.basename.test(norm)) {
        return true;
      }
    }
    return false;
  };
}
