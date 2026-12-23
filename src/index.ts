export {
  blameFile,
  createAttributionResolver,
  createCounts,
  roundPercent,
  streamGitBlamePorcelain,
  summarizeLines,
} from './core/blame.js';
export { getCachePath, loadCache, saveCache } from './core/cache.js';
export { parseAllCommits, parseCommitsByHash, parseNulCommitLog } from './core/commits.js';
export {
  createIgnoreMatcher,
  DEFAULT_CONFIG_FILENAME,
  defaultConfig,
  globToRegExp,
  loadConfig,
  validateConfig,
} from './core/config.js';
export {
  BUILTIN_DETECTORS,
  buildDetectorList,
  classifyCommit,
  computeDetectorsFingerprint,
  parseTrailers,
} from './core/detectors.js';
export { computeDiffStats, parseUnifiedZeroDiff } from './core/diff.js';
export { AiBlameError, isAiBlameError } from './core/errors.js';
export {
  getRepoContext,
  isBinaryFile,
  listTrackedFiles,
  resolveRepoRelativePath,
} from './core/git.js';
export { HOOK_BACKUP_NAME, HOOK_NAME, installHook, uninstallHook } from './core/hooks.js';
export { computeRepoStats, JSON_SCHEMA_VERSION } from './core/stats.js';
export { renderBadgeSvg } from './render/badge.js';
export {
  formatBlameOutput,
  formatDiffMarkdown,
  formatDiffText,
  formatStatsOutput,
  shouldUseColor,
  STICKY_COMMENT_MARKER,
} from './render/format.js';
export { renderHtmlReport } from './render/html.js';
export type {
  AiBlameConfig,
  AttributionCounts,
  AttributionKind,
  BlameFileResult,
  BucketStats,
  CommitAttribution,
  CommitInfo,
  CustomDetectorConfig,
  DetectorRule,
  DiffFileResult,
  DiffStats,
  FileStatsEntry,
  LineAttribution,
  RepoContext,
  RepoStats,
  ToolStats,
} from './core/types.js';
