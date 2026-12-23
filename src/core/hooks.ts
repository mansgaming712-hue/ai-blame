import fs from 'node:fs';
import path from 'node:path';
import type { RepoContext } from './types.js';

export const HOOK_NAME = 'prepare-commit-msg';
export const HOOK_BACKUP_NAME = 'prepare-commit-msg.ai-blame-orig';
export const HOOK_MARKER = '# ai-blame-managed-hook v1';

export interface HookInstallResult {
  hookPath: string;
  backupPath: string | null;
  status: 'installed' | 'chained' | 'already-installed';
}

export interface HookUninstallResult {
  hookPath: string;
  restoredBackup: boolean;
  status: 'removed' | 'restored' | 'not-installed';
}

export function buildHookScript(hasChainedHook: boolean): string {
  const lines = [
    '#!/bin/sh',
    HOOK_MARKER,
    '# Automatically adds AI-Tool: <tool>[/<model>] trailer when an AI coding agent session is detected.',
    '',
  ];

  if (hasChainedHook) {
    lines.push(
      'HOOK_DIR=$(dirname "$0")',
      `ORIG_HOOK="$HOOK_DIR/${HOOK_BACKUP_NAME}"`,
      'if [ -f "$ORIG_HOOK" ]; then',
      '  if [ -x "$ORIG_HOOK" ]; then',
      '    "$ORIG_HOOK" "$@"',
      '  else',
      '    sh "$ORIG_HOOK" "$@"',
      '  fi',
      '  ORIG_STATUS=$?',
      '  if [ "$ORIG_STATUS" -ne 0 ]; then',
      '    exit "$ORIG_STATUS"',
      '  fi',
      'fi',
      '',
    );
  }

  lines.push(
    'COMMIT_MSG_FILE="$1"',
    'COMMIT_SOURCE="$2"',
    '',
    'if [ -z "$COMMIT_MSG_FILE" ] || [ ! -f "$COMMIT_MSG_FILE" ]; then',
    '  exit 0',
    'fi',
    '',
    '# Skip merge/squash messages where git already composed trailers, or if AI-Tool is already present.',
    'if [ "$COMMIT_SOURCE" = "merge" ]; then',
    '  exit 0',
    'fi',
    '',
    'if grep -qi "^AI-Tool:" "$COMMIT_MSG_FILE" 2>/dev/null; then',
    '  exit 0',
    'fi',
    '',
    'AI_DETECTED=""',
    '',
    'if [ -n "$AI_BLAME_TOOL" ]; then',
    '  if [ -n "$AI_BLAME_MODEL" ]; then',
    '    AI_DETECTED="$AI_BLAME_TOOL/$AI_BLAME_MODEL"',
    '  else',
    '    AI_DETECTED="$AI_BLAME_TOOL"',
    '  fi',
    'elif [ -n "$CLAUDECODE" ] || [ -n "$CLAUDE_CODE_ENTRYPOINT" ] || [ -n "$CLAUDE_CODE_SESSION" ]; then',
    '  AI_DETECTED="claude-code"',
    'elif [ -n "$CURSOR_TRACE_ID" ] || [ -n "$CURSOR_AGENT" ] || [ -n "$CURSOR_SESSION_ID" ]; then',
    '  AI_DETECTED="cursor"',
    'elif [ -n "$GITHUB_COPILOT_CLI" ] || [ -n "$COPILOT_AGENT" ] || [ -n "$COPILOT_SESSION_ID" ]; then',
    '  AI_DETECTED="copilot"',
    'elif [ -n "$CODEX_SANDBOX" ] || [ -n "$CODEX_THREAD_ID" ] || [ -n "$CODEX_CI" ]; then',
    '  AI_DETECTED="codex"',
    'elif [ -n "$ANTIGRAVITY_AGENT" ] || [ -n "$ANTIGRAVITY_SESSION" ] || [ -n "$AGY_SESSION_ID" ]; then',
    '  AI_DETECTED="antigravity"',
    'elif [ -n "$WINDSURF_SESSION_ID" ] || [ -n "$CODEIUM_EDITOR" ]; then',
    '  AI_DETECTED="windsurf"',
    'elif [ -n "$AIDER_MODEL" ]; then',
    '  AI_DETECTED="aider/$AIDER_MODEL"',
    'elif [ -n "$AIDER" ]; then',
    '  AI_DETECTED="aider"',
    'fi',
    '',
    '# Fallback: inspect immediate parent process name (best effort, POSIX ps).',
    'if [ -z "$AI_DETECTED" ] && command -v ps >/dev/null 2>&1; then',
    '  PARENT_COMM=$(ps -o comm= -p "$PPID" 2>/dev/null | tr "[:upper:]" "[:lower:]")',
    '  case "$PARENT_COMM" in',
    '    *claude*) AI_DETECTED="claude-code" ;;',
    '    *cursor*) AI_DETECTED="cursor" ;;',
    '    *copilot*) AI_DETECTED="copilot" ;;',
    '    *codex*) AI_DETECTED="codex" ;;',
    '    *antigravity*) AI_DETECTED="antigravity" ;;',
    '    *windsurf*) AI_DETECTED="windsurf" ;;',
    '    *aider*) AI_DETECTED="aider" ;;',
    '  esac',
    'fi',
    '',
    'if [ -n "$AI_DETECTED" ]; then',
    '  if command -v git >/dev/null 2>&1; then',
    '    git interpret-trailers --in-place --trailer "AI-Tool: $AI_DETECTED" "$COMMIT_MSG_FILE" 2>/dev/null || printf "\\nAI-Tool: %s\\n" "$AI_DETECTED" >> "$COMMIT_MSG_FILE"',
    '  else',
    '    printf "\\nAI-Tool: %s\\n" "$AI_DETECTED" >> "$COMMIT_MSG_FILE"',
    '  fi',
    'fi',
    '',
    'exit 0',
    '',
  );

  return lines.join('\n');
}

export function installHook(repo: RepoContext): HookInstallResult {
  fs.mkdirSync(repo.hooksDir, { recursive: true });
  const hookPath = path.join(repo.hooksDir, HOOK_NAME);
  const backupPath = path.join(repo.hooksDir, HOOK_BACKUP_NAME);

  if (fs.existsSync(hookPath)) {
    const existing = fs.readFileSync(hookPath, 'utf8');
    if (existing.includes(HOOK_MARKER)) {
      return {
        hookPath,
        backupPath: fs.existsSync(backupPath) ? backupPath : null,
        status: 'already-installed',
      };
    }

    // Back up existing hook byte-for-byte with original permissions preserved.
    const existingBytes = fs.readFileSync(hookPath);
    const existingMode = fs.statSync(hookPath).mode;
    fs.writeFileSync(backupPath, existingBytes);
    try {
      fs.chmodSync(backupPath, existingMode);
    } catch {
      // Ignore chmod limitations on Windows filesystems.
    }

    const script = buildHookScript(true);
    fs.writeFileSync(hookPath, script, 'utf8');
    try {
      fs.chmodSync(hookPath, 0o755);
    } catch {
      // Ignore chmod limitations on Windows filesystems.
    }

    return {
      hookPath,
      backupPath,
      status: 'chained',
    };
  }

  const script = buildHookScript(false);
  fs.writeFileSync(hookPath, script, 'utf8');
  try {
    fs.chmodSync(hookPath, 0o755);
  } catch {
    // Ignore chmod limitations on Windows filesystems.
  }

  return {
    hookPath,
    backupPath: null,
    status: 'installed',
  };
}

export function uninstallHook(repo: RepoContext): HookUninstallResult {
  const hookPath = path.join(repo.hooksDir, HOOK_NAME);
  const backupPath = path.join(repo.hooksDir, HOOK_BACKUP_NAME);

  if (!fs.existsSync(hookPath)) {
    if (fs.existsSync(backupPath)) {
      // Recover orphaned backup verbatim.
      const backupBytes = fs.readFileSync(backupPath);
      const backupMode = fs.statSync(backupPath).mode;
      fs.writeFileSync(hookPath, backupBytes);
      try {
        fs.chmodSync(hookPath, backupMode);
      } catch {
        // Ignore chmod limitations.
      }
      fs.unlinkSync(backupPath);
      return { hookPath, restoredBackup: true, status: 'restored' };
    }
    return { hookPath, restoredBackup: false, status: 'not-installed' };
  }

  const content = fs.readFileSync(hookPath, 'utf8');
  if (!content.includes(HOOK_MARKER)) {
    // Never delete a user hook that ai-blame does not manage.
    return { hookPath, restoredBackup: false, status: 'not-installed' };
  }

  if (fs.existsSync(backupPath)) {
    const backupBytes = fs.readFileSync(backupPath);
    const backupMode = fs.statSync(backupPath).mode;
    fs.writeFileSync(hookPath, backupBytes);
    try {
      fs.chmodSync(hookPath, backupMode);
    } catch {
      // Ignore chmod limitations.
    }
    fs.unlinkSync(backupPath);
    return { hookPath, restoredBackup: true, status: 'restored' };
  }

  fs.unlinkSync(hookPath);
  return { hookPath, restoredBackup: false, status: 'removed' };
}
