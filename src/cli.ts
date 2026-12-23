import fs from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { blameFile, createAttributionResolver } from './core/blame.js';
import { loadConfig } from './core/config.js';
import { computeDiffStats } from './core/diff.js';
import { AiBlameError, isAiBlameError } from './core/errors.js';
import { getRepoContext } from './core/git.js';
import { installHook, uninstallHook } from './core/hooks.js';
import { computeRepoStats } from './core/stats.js';
import { renderBadgeSvg } from './render/badge.js';
import {
  formatBlameOutput,
  formatDiffMarkdown,
  formatDiffText,
  formatStatsOutput,
  shouldUseColor,
} from './render/format.js';
import { renderHtmlReport } from './render/html.js';

const CLI_VERSION = '0.1.0';

process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE' || err.code === 'EOF') {
    process.exit(0);
  }
  throw err;
});

function writeFileEnsuringDir(filePath: string, content: string): void {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
}

function handleError(err: unknown): never {
  if (isAiBlameError(err)) {
    process.stderr.write(`error: ${err.message}\n`);
    process.exit(err.exitCode);
  }
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`error: ${msg}\n`);
  process.exit(1);
}

interface GlobalColorOpts {
  color?: boolean;
  config?: string;
}

async function runBlameCommand(file: string, opts: GlobalColorOpts): Promise<void> {
  const repo = await getRepoContext(process.cwd());
  const config = loadConfig(repo.repoRoot, opts.config);
  const resolver = createAttributionResolver(repo, config.detectors);
  const result = await blameFile(repo, file, resolver, { cwd: process.cwd() });
  resolver.persist();

  if (result.isBinary) {
    throw new AiBlameError(
      'BINARY_FILE',
      `File "${result.filePath}" appears to be binary and cannot be blamed line-by-line.`,
    );
  }

  const useColor = shouldUseColor(opts.color === false);
  process.stdout.write(formatBlameOutput(result, useColor));
}

export function createProgram(): Command {
  const program = new Command();

  program
    .name('ai-blame')
    .description('git blame, but it tells you which lines were written by AI.')
    .version(CLI_VERSION, '-v, --version', 'Display the installed version')
    .option('--no-color', 'Disable colored terminal output')
    .option('--config <path>', 'Path to a custom .aiblame.toml configuration file')
    .addHelpText(
      'after',
      `
Examples:
  $ ai-blame src/index.ts
  $ ai-blame src/index.ts --no-color
  $ ai-blame stats
  $ ai-blame stats src/core
  $ ai-blame report --html report.html
  $ ai-blame report --json
  $ ai-blame badge --out ai-badge.svg
  $ ai-blame install-hook
  $ ai-blame diff --base main --head HEAD --markdown
`,
    );

  // Explicit blame subcommand (also the default when running `ai-blame <file>`).
  program
    .command('blame <file>')
    .description('Show per-line AI vs human attribution for a file')
    .option('--no-color', 'Disable colored terminal output')
    .option('--config <path>', 'Path to a custom .aiblame.toml configuration file')
    .addHelpText(
      'after',
      `
Examples:
  $ ai-blame src/app.ts
  $ ai-blame blame src/app.ts --no-color
  $ ai-blame blame "docs/my file.md"
`,
    )
    .action(async (file: string, cmdOpts: GlobalColorOpts) => {
      try {
        const parentOpts = program.opts<GlobalColorOpts>();
        const merged: GlobalColorOpts = {
          color: cmdOpts.color === false || parentOpts.color === false ? false : true,
          config: cmdOpts.config ?? parentOpts.config,
        };
        await runBlameCommand(file, merged);
      } catch (err) {
        handleError(err);
      }
    });

  // Default action: `ai-blame <file>`
  program.argument('[file]', 'File path to blame').action(async (file: string | undefined) => {
    try {
      if (!file) {
        program.help({ error: true });
        return;
      }
      const opts = program.opts<GlobalColorOpts>();
      await runBlameCommand(file, opts);
    } catch (err) {
      handleError(err);
    }
  });

  program
    .command('stats [path]')
    .description('Show AI vs human statistics by repo, folder, file, author, tool, and month')
    .option('--json', 'Output statistics as JSON')
    .option('--no-color', 'Disable colored terminal output')
    .option('--config <path>', 'Path to a custom .aiblame.toml configuration file')
    .addHelpText(
      'after',
      `
Examples:
  $ ai-blame stats
  $ ai-blame stats src/
  $ ai-blame stats --json
  $ ai-blame stats --no-color
`,
    )
    .action(
      async (scopePath: string | undefined, cmdOpts: GlobalColorOpts & { json?: boolean }) => {
        try {
          const parentOpts = program.opts<GlobalColorOpts>();
          const repo = await getRepoContext(process.cwd());
          const config = loadConfig(repo.repoRoot, cmdOpts.config ?? parentOpts.config);
          const stats = await computeRepoStats(repo, config, { scopePath, cwd: process.cwd() });

          if (cmdOpts.json) {
            process.stdout.write(`${JSON.stringify(stats, null, 2)}\n`);
            return;
          }
          const useColor = shouldUseColor(cmdOpts.color === false || parentOpts.color === false);
          process.stdout.write(formatStatsOutput(stats, useColor));
        } catch (err) {
          handleError(err);
        }
      },
    );

  program
    .command('report [path]')
    .description('Generate an offline HTML report with inline SVG charts or a JSON report')
    .option('--html <file>', 'Write a self-contained offline HTML report to <file>')
    .option('--json', 'Output structured JSON matching docs/JSON_SCHEMA.md')
    .option('--out <file>', 'Write JSON output to <file> instead of stdout')
    .option('--config <path>', 'Path to a custom .aiblame.toml configuration file')
    .addHelpText(
      'after',
      `
Examples:
  $ ai-blame report --html ai-report.html
  $ ai-blame report --json
  $ ai-blame report --json --out ai-report.json
  $ ai-blame report src --html src-report.html
`,
    )
    .action(
      async (
        scopePath: string | undefined,
        cmdOpts: { html?: string; json?: boolean; out?: string; config?: string },
      ) => {
        try {
          if (!cmdOpts.html && !cmdOpts.json) {
            throw new AiBlameError(
              'INVALID_ARGS',
              'Specify at least one output format: --html <file> or --json.',
            );
          }

          const parentOpts = program.opts<GlobalColorOpts>();
          const repo = await getRepoContext(process.cwd());
          const config = loadConfig(repo.repoRoot, cmdOpts.config ?? parentOpts.config);
          const stats = await computeRepoStats(repo, config, { scopePath, cwd: process.cwd() });

          if (cmdOpts.html) {
            const html = renderHtmlReport(stats);
            writeFileEnsuringDir(cmdOpts.html, html);
            process.stdout.write(`Wrote HTML report to ${cmdOpts.html}\n`);
          }

          if (cmdOpts.json) {
            const json = `${JSON.stringify(stats, null, 2)}\n`;
            if (cmdOpts.out) {
              writeFileEnsuringDir(cmdOpts.out, json);
              process.stdout.write(`Wrote JSON report to ${cmdOpts.out}\n`);
            } else {
              process.stdout.write(json);
            }
          }
        } catch (err) {
          handleError(err);
        }
      },
    );

  program
    .command('badge [path]')
    .description('Generate an SVG badge showing the percentage of AI-written lines')
    .option('--out <file>', 'Write SVG badge to <file> instead of stdout')
    .option('--label <text>', 'Custom left-side badge label', 'AI-written')
    .option('--config <path>', 'Path to a custom .aiblame.toml configuration file')
    .addHelpText(
      'after',
      `
Examples:
  $ ai-blame badge
  $ ai-blame badge --out badge.svg
  $ ai-blame badge src --out docs/assets/ai-badge.svg
  $ ai-blame badge --label "AI code" --out badge.svg
`,
    )
    .action(
      async (
        scopePath: string | undefined,
        cmdOpts: { out?: string; label: string; config?: string },
      ) => {
        try {
          const parentOpts = program.opts<GlobalColorOpts>();
          const repo = await getRepoContext(process.cwd());
          const config = loadConfig(repo.repoRoot, cmdOpts.config ?? parentOpts.config);
          const stats = await computeRepoStats(repo, config, { scopePath, cwd: process.cwd() });
          const svg = renderBadgeSvg(stats.summary.aiPercent, cmdOpts.label);

          if (cmdOpts.out) {
            writeFileEnsuringDir(cmdOpts.out, svg);
            process.stdout.write(
              `Wrote badge (${Math.round(stats.summary.aiPercent)}%) to ${cmdOpts.out}\n`,
            );
          } else {
            process.stdout.write(svg);
          }
        } catch (err) {
          handleError(err);
        }
      },
    );

  program
    .command('install-hook')
    .description('Install a prepare-commit-msg hook that tags AI sessions with AI-Tool:')
    .addHelpText(
      'after',
      `
Examples:
  $ ai-blame install-hook

If a prepare-commit-msg hook already exists, it is preserved verbatim and chained.
`,
    )
    .action(async () => {
      try {
        const repo = await getRepoContext(process.cwd());
        const res = installHook(repo);
        if (res.status === 'already-installed') {
          process.stdout.write(`ai-blame hook is already installed at ${res.hookPath}\n`);
        } else if (res.status === 'chained') {
          process.stdout.write(
            `Installed ai-blame hook at ${res.hookPath} (existing hook preserved at ${res.backupPath})\n`,
          );
        } else {
          process.stdout.write(`Installed ai-blame hook at ${res.hookPath}\n`);
        }
      } catch (err) {
        handleError(err);
      }
    });

  program
    .command('uninstall-hook')
    .description('Remove the ai-blame prepare-commit-msg hook and restore any previous hook')
    .addHelpText(
      'after',
      `
Examples:
  $ ai-blame uninstall-hook
`,
    )
    .action(async () => {
      try {
        const repo = await getRepoContext(process.cwd());
        const res = uninstallHook(repo);
        if (res.status === 'restored') {
          process.stdout.write(
            `Removed ai-blame hook and restored original hook at ${res.hookPath}\n`,
          );
        } else if (res.status === 'removed') {
          process.stdout.write(`Removed ai-blame hook at ${res.hookPath}\n`);
        } else {
          process.stdout.write(`No ai-blame hook found at ${res.hookPath}\n`);
        }
      } catch (err) {
        handleError(err);
      }
    });

  program
    .command('diff')
    .description('Analyze AI vs human attribution on lines added or modified in a git diff')
    .option('--base <ref>', 'Base git ref (defaults to HEAD~1)')
    .option('--head <ref>', 'Head git ref (defaults to HEAD)', 'HEAD')
    .option('--json', 'Output diff attribution as JSON')
    .option('--markdown', 'Output a Markdown summary suitable for PR comments')
    .option('--no-color', 'Disable colored terminal output')
    .option('--config <path>', 'Path to a custom .aiblame.toml configuration file')
    .addHelpText(
      'after',
      `
Examples:
  $ ai-blame diff
  $ ai-blame diff --base main --head HEAD --markdown
  $ ai-blame diff --base origin/main --json
`,
    )
    .action(
      async (
        cmdOpts: GlobalColorOpts & {
          base?: string;
          head?: string;
          json?: boolean;
          markdown?: boolean;
        },
      ) => {
        try {
          const parentOpts = program.opts<GlobalColorOpts>();
          const repo = await getRepoContext(process.cwd());
          const config = loadConfig(repo.repoRoot, cmdOpts.config ?? parentOpts.config);
          const stats = await computeDiffStats(repo, config, {
            base: cmdOpts.base,
            head: cmdOpts.head,
          });

          if (cmdOpts.json) {
            process.stdout.write(`${JSON.stringify(stats, null, 2)}\n`);
            return;
          }
          if (cmdOpts.markdown) {
            process.stdout.write(formatDiffMarkdown(stats));
            return;
          }
          const useColor = shouldUseColor(cmdOpts.color === false || parentOpts.color === false);
          process.stdout.write(formatDiffText(stats, useColor));
        } catch (err) {
          handleError(err);
        }
      },
    );

  return program;
}

const program = createProgram();
program.parseAsync(process.argv).catch(handleError);
