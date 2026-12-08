# Nexus ECM — working guide

Source code and Prisma migrations are authoritative. Start with [`docs/system-map.md`](docs/system-map.md) for architecture and local startup; use [`docs/DEV-NEXT.md`](docs/DEV-NEXT.md) for pilot work still open.

## Dev2 workspace integration

- `nexus-ecm` is an independent repo/app under `C:\Dev2\projects\nexus-ecm` (with its own `pnpm-workspace.yaml`, `turbo.json`, `package.json`, `.env`, and Prisma database). Keep changes for this app inside `C:\Dev2\projects\nexus-ecm`.
- Do not import source code from sibling apps (`Petshop-Management-V2`, `Webhook-BullMQ`), share databases/Redis directly, or require sibling apps in this app's build.
- Share data only through documented API/webhook/event contracts. Before changing integration endpoints or payloads, read:
  - [`../../contracts/nexus-integrations.md`](../../contracts/nexus-integrations.md) — `/api/v1/integrations/*` and `/api/v1/integrations/api-keys/*` contracts.
  - [`../../contracts/inventory.md`](../../contracts/inventory.md) — cross-app API and event inventory across `C:\Dev2`.

## Change safely

- For unfamiliar code, use GitNexus query/context. Before editing a function, class, or method, run upstream impact analysis and report direct callers, affected flows, and risk. Stop and warn before HIGH/CRITICAL changes.
- Never rewrite an applied migration. Back up production data before migrations.
- Use synthetic demo data only; never add real employee biometrics, credentials, or personal data to seeds, tests, or docs.
- Keep Nexus ECM screens concise: prefer clear titles, labels, and actions; omit explanatory helper text, subtitles, and recommendations unless the user asks for them or the task cannot be completed without them.
- Before committing, run GitNexus change detection. After major code changes, refresh the index and preserve embeddings if `.gitnexus/meta.json` reports any.

## Local development

Use Node 20+, pnpm 9+, `.env`, and the Docker services. Start-up steps and URLs are in `docs/system-map.md`. Pilot inputs and acceptance evidence are in `docs/DEV-NEXT.md`.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **nexus-ecm** (7911 symbols, 24046 relationships, 300 execution flows). Use the GitNexus MCP tools to understand code, assess impact, and navigate safely.

> If any GitNexus tool warns the index is stale, run `npx gitnexus analyze` in terminal first.

## Always Do

- **MUST run impact analysis before editing any symbol.** Before modifying a function, class, or method, run `gitnexus_impact({target: "symbolName", direction: "upstream"})` and report the blast radius (direct callers, affected processes, risk level) to the user.
- **MUST run `gitnexus_detect_changes()` before committing** to verify your changes only affect expected symbols and execution flows.
- **MUST warn the user** if impact analysis returns HIGH or CRITICAL risk before proceeding with edits.
- When exploring unfamiliar code, use `gitnexus_query({query: "concept"})` to find execution flows instead of grepping. It returns process-grouped results ranked by relevance.
- When you need full context on a specific symbol — callers, callees, which execution flows it participates in — use `gitnexus_context({name: "symbolName"})`.

## When Debugging

1. `gitnexus_query({query: "<error or symptom>"})` — find execution flows related to the issue
2. `gitnexus_context({name: "<suspect function>"})` — see all callers, callees, and process participation
3. `READ gitnexus://repo/nexus-ecm/process/{processName}` — trace the full execution flow step by step
4. For regressions: `gitnexus_detect_changes({scope: "compare", base_ref: "main"})` — see what your branch changed

## When Refactoring

- **Renaming**: MUST use `gitnexus_rename({symbol_name: "old", new_name: "new", dry_run: true})` first. Review the preview — graph edits are safe, text_search edits need manual review. Then run with `dry_run: false`.
- **Extracting/Splitting**: MUST run `gitnexus_context({name: "target"})` to see all incoming/outgoing refs, then `gitnexus_impact({target: "target", direction: "upstream"})` to find all external callers before moving code.
- After any refactor: run `gitnexus_detect_changes({scope: "all"})` to verify only expected files changed.

## Never Do

- NEVER edit a function, class, or method without first running `gitnexus_impact` on it.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis.
- NEVER rename symbols with find-and-replace — use `gitnexus_rename` which understands the call graph.
- NEVER commit changes without running `gitnexus_detect_changes()` to check affected scope.

## Tools Quick Reference

| Tool             | When to use                   | Command                                                                 |
| ---------------- | ----------------------------- | ----------------------------------------------------------------------- |
| `query`          | Find code by concept          | `gitnexus_query({query: "auth validation"})`                            |
| `context`        | 360-degree view of one symbol | `gitnexus_context({name: "validateUser"})`                              |
| `impact`         | Blast radius before editing   | `gitnexus_impact({target: "X", direction: "upstream"})`                 |
| `detect_changes` | Pre-commit scope check        | `gitnexus_detect_changes({scope: "staged"})`                            |
| `rename`         | Safe multi-file rename        | `gitnexus_rename({symbol_name: "old", new_name: "new", dry_run: true})` |
| `cypher`         | Custom graph queries          | `gitnexus_cypher({query: "MATCH ..."})`                                 |

## Impact Risk Levels

| Depth | Meaning                               | Action                |
| ----- | ------------------------------------- | --------------------- |
| d=1   | WILL BREAK — direct callers/importers | MUST update these     |
| d=2   | LIKELY AFFECTED — indirect deps       | Should test           |
| d=3   | MAY NEED TESTING — transitive         | Test if critical path |

## Resources

| Resource                                   | Use for                                  |
| ------------------------------------------ | ---------------------------------------- |
| `gitnexus://repo/nexus-ecm/context`        | Codebase overview, check index freshness |
| `gitnexus://repo/nexus-ecm/clusters`       | All functional areas                     |
| `gitnexus://repo/nexus-ecm/processes`      | All execution flows                      |
| `gitnexus://repo/nexus-ecm/process/{name}` | Step-by-step execution trace             |

## Self-Check Before Finishing

Before completing any code modification task, verify:

1. `gitnexus_impact` was run for all modified symbols
2. No HIGH/CRITICAL risk warnings were ignored
3. `gitnexus_detect_changes()` confirms changes match expected scope
4. All d=1 (WILL BREAK) dependents were updated

## Keeping the Index Fresh

After committing code changes, the GitNexus index becomes stale. Re-run analyze to update it:

```bash
npx gitnexus analyze
```

If the index previously included embeddings, preserve them by adding `--embeddings`:

```bash
npx gitnexus analyze --embeddings
```

To check whether embeddings exist, inspect `.gitnexus/meta.json` — the `stats.embeddings` field shows the count (0 means no embeddings). **Running analyze without `--embeddings` will delete any previously generated embeddings.**

> Claude Code users: A PostToolUse hook handles this automatically after `git commit` and `git merge`.

## CLI

| Task                                         | Read this skill file                                        |
| -------------------------------------------- | ----------------------------------------------------------- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus/gitnexus-exploring/SKILL.md`       |
| Blast radius / "What breaks if I change X?"  | `.claude/skills/gitnexus/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?"             | `.claude/skills/gitnexus/gitnexus-debugging/SKILL.md`       |
| Rename / extract / split / refactor          | `.claude/skills/gitnexus/gitnexus-refactoring/SKILL.md`     |
| Tools, resources, schema reference           | `.claude/skills/gitnexus/gitnexus-guide/SKILL.md`           |
| Index, status, clean, wiki CLI commands      | `.claude/skills/gitnexus/gitnexus-cli/SKILL.md`             |

<!-- gitnexus:end -->
