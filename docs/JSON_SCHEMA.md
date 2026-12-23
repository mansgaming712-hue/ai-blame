# JSON Output Schema (`schemaVersion: "1.0.0"`)

`ai-blame report --json` and `ai-blame stats --json` emit a stable JSON object conforming to schema version `1.0.0`.

## Top-Level Fields (`RepoStats`)

| Field                 | Type                | Description                                                         |
| --------------------- | ------------------- | ------------------------------------------------------------------- |
| `schemaVersion`       | `string`            | Semver schema version (currently `"1.0.0"`).                        |
| `generatedAt`         | `string`            | ISO 8601 timestamp when the report was generated.                   |
| `repoRoot`            | `string`            | Absolute normalized path to the git repository root.                |
| `branch`              | `string \| null`    | Active branch name, or `null` on detached `HEAD`.                   |
| `isShallow`           | `boolean`           | `true` if the repository is a shallow clone.                        |
| `scope`               | `string`            | Analyzed repository-relative scope (`"."` for entire repo).         |
| `totalFiles`          | `number`            | Number of text files analyzed.                                      |
| `skippedBinaryFiles`  | `number`            | Number of binary files skipped.                                     |
| `skippedIgnoredFiles` | `number`            | Number of files skipped due to `.aiblame.toml` `ignore`.            |
| `summary`             | `AttributionCounts` | Aggregate line counts and percentages.                              |
| `byTool`              | `ToolStats[]`       | Breakdown by AI tool and model (sorted descending by lines).        |
| `byFolder`            | `BucketStats[]`     | Breakdown by parent folder (sorted descending by total lines).      |
| `byFile`              | `FileStatsEntry[]`  | Breakdown per file (sorted descending by total lines).              |
| `byAuthor`            | `BucketStats[]`     | Breakdown by commit author name (sorted descending by total lines). |
| `byMonth`             | `BucketStats[]`     | Breakdown by commit month `YYYY-MM` (sorted ascending).             |

## Shared Sub-Objects

### `AttributionCounts`

```json
{
  "total": 100,
  "ai": 40,
  "human": 55,
  "mixed": 5,
  "unknown": 0,
  "aiPercent": 40,
  "humanPercent": 55,
  "mixedPercent": 5,
  "unknownPercent": 0
}
```

### `ToolStats`

```json
{
  "tool": "claude-code",
  "model": "opus-4.6",
  "lines": 30,
  "percentOfAi": 66.7,
  "percentOfTotal": 30
}
```

### `BucketStats`

```json
{
  "name": "src/core",
  "counts": { "...": "AttributionCounts" }
}
```

### `FileStatsEntry`

```json
{
  "path": "src/core/blame.ts",
  "counts": { "...": "AttributionCounts" }
}
```

## Diff Output (`ai-blame diff --json`)

| Field           | Type                | Description                                               |
| --------------- | ------------------- | --------------------------------------------------------- |
| `schemaVersion` | `string`            | `"1.0.0"`.                                                |
| `base`          | `string`            | Base git ref used for diff.                               |
| `head`          | `string`            | Head git ref used for diff.                               |
| `summary`       | `AttributionCounts` | Aggregate counts across added/modified lines.             |
| `byTool`        | `ToolStats[]`       | Tools detected in added/modified lines.                   |
| `files`         | `DiffFileResult[]`  | Per-file changed line counts and `addedLines[]` metadata. |
