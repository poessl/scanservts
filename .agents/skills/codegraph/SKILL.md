---
name: codegraph
description: Trace scanservts entry points and callers before changing existing code.
---

Run `pnpm dlx @colbymchenry/codegraph@1.6.7 init --local-only` from the repository root on first use. Keep the generated `.codegraph/` index local.

Trace affected symbols with CodeGraph MCP if available or run `pnpm dlx @colbymchenry/codegraph@1.6.7 explore <entry-point-or-question>`. Read the relevant callers and tests before editing. If the index is stale, use the same pinned CLI with `sync`. If synchronization fails, run `index` and retry.

This project skill invokes the separately installed CodeGraph CLI. The upstream copyright and MIT license are in [LICENSE-codegraph](LICENSE-codegraph).
