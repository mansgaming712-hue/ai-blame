export type AttributionKind = 'human' | 'ai' | 'mixed' | 'unknown';

export interface CommitInfo {
  hash: string;
  shortHash: string;
  authorName: string;
  authorEmail: string;
  committerName: string;
  committerEmail: string;
  date: string;
  parents: string[];
  isMerge: boolean;
  body: string;
}

export interface CommitAttribution {
  commitHash: string;
  shortHash: string;
  kind: AttributionKind;
  tool: string | null;
  model: string | null;
  authorName: string;
  authorEmail: string;
  date: string;
  matchedRule: string | null;
}

export interface LineAttribution {
  lineNumber: number;
  origLineNumber: number;
  content: string;
  commitHash: string;
  shortHash: string;
  kind: AttributionKind;
  tool: string | null;
  model: string | null;
  authorName: string;
  authorEmail: string;
  date: string;
}

export interface BlameFileResult {
  filePath: string;
  isBinary: boolean;
  isShallow: boolean;
  lines: LineAttribution[];
  summary: AttributionCounts;
}

export interface AttributionCounts {
  total: number;
  ai: number;
  human: number;
  mixed: number;
  unknown: number;
  aiPercent: number;
  humanPercent: number;
  mixedPercent: number;
  unknownPercent: number;
}

export interface DetectorRule {
  id: string;
  displayName: string;
  coAuthorPattern?: RegExp;
  authorNamePattern?: RegExp;
  authorEmailPattern?: RegExp;
  bodyPattern?: RegExp;
  modelExtractor?: (text: string) => string | null;
}

export interface CustomDetectorConfig {
  id: string;
  name?: string;
  co_author?: string;
  author_name?: string;
  author_email?: string;
  body?: string;
  model?: string;
}

export interface AiBlameConfig {
  ignore: string[];
  detectors: CustomDetectorConfig[];
}

export interface RepoContext {
  repoRoot: string;
  gitDir: string;
  hooksDir: string;
  isShallow: boolean;
  branch: string | null;
  hasCommits: boolean;
}

export interface CacheFile {
  version: number;
  fingerprint: string;
  entries: Record<string, CommitAttribution>;
}

export interface BucketStats {
  name: string;
  counts: AttributionCounts;
}

export interface ToolStats {
  tool: string;
  model: string | null;
  lines: number;
  percentOfAi: number;
  percentOfTotal: number;
}

export interface FileStatsEntry {
  path: string;
  counts: AttributionCounts;
}

export interface RepoStats {
  schemaVersion: string;
  generatedAt: string;
  repoRoot: string;
  branch: string | null;
  isShallow: boolean;
  scope: string;
  totalFiles: number;
  skippedBinaryFiles: number;
  skippedIgnoredFiles: number;
  summary: AttributionCounts;
  byTool: ToolStats[];
  byFolder: BucketStats[];
  byFile: FileStatsEntry[];
  byAuthor: BucketStats[];
  byMonth: BucketStats[];
}

export interface DiffFileResult {
  path: string;
  addedLines: LineAttribution[];
  counts: AttributionCounts;
}

export interface DiffStats {
  schemaVersion: string;
  base: string;
  head: string;
  summary: AttributionCounts;
  byTool: ToolStats[];
  files: DiffFileResult[];
}
