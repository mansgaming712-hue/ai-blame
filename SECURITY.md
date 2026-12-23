# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

## Threat Model

`ai-blame` runs 100% locally and offline. It never sends source code, commit messages, or metadata over the network.

Key security invariants:

- No shell interpolation (`shell: false` on every `git` subprocess call).
- `--` delimiter before all git path arguments to prevent option injection.
- Path traversal checks rejecting paths outside the repository root.
- Full HTML/XML escaping for all dynamic strings rendered in HTML reports and SVG badges.
- Strict TOML configuration validation with safe error handling.

## Reporting a Vulnerability

If you discover a security vulnerability (for example command injection, path traversal, or HTML/SVG injection), please **do not** open a public issue with exploit details.

Instead, use GitHub's private **Security Advisories** tab on this repository (`Security → Report a vulnerability`). We aim to acknowledge reports within 48 hours and publish a fix promptly.
