---
title: Agent surface (JSON, MCP, skills)
status: draft
updated: 2026-12-05
---

# Agent surface

Back to [plan](plan.md). Requirement from Kusal: AI agents must be able to *use* this tool and *be helped by it*; the
tool is agent-optimised, with a skill set, tools and an MCP server.

## Design principles

1. **Everything is data first.** Every command has `--json`; shapes are versioned JSON Schemas (`rebadge schema`).
2. **Stable IDs.** Occurrences, clusters, advisories, plans have stable, hash-derived IDs agents can cite across calls.
3. **Summary first, detail on demand.** Defaults are token-cheap (counts, top clusters); `show`/`explain` give context
   windows; lists are paged (`--limit`, `--cursor`).
4. **Judgement calls are an explicit queue.** The tool never hides uncertainty: it presents clusters with a suggested
   action, confidence and "what happens if wrong". Agents decide cluster by cluster, and decisions persist with
   provenance (`agent:<model>@<date>` + reason).
5. **Safe by construction.** Read tools are read-only. The only write path is `apply` with a plan hash. Path sandbox =
   repo root. No network. `undo` always available.
6. **Next actions in every response.** `next: [{ command, why }]` so agents don't improvise workflows.
7. **Deterministic and idempotent.** Re-running a read tool gives the same bytes; agents can safely retry.
8. **Honest errors.** Typed code, cause, remediation, whether retryable.

## JSON contract (all commands)

```jsonc
{
  "schemaVersion": "1",
  "tool": { "name": "rebadge", "version": "0.1.0" },
  "ok": true,
  "kind": "plan-summary",            // discriminator, one schema per kind
  "data": { ... },
  "next": [ { "command": "rebadge review list --json", "why": "6 clusters need a decision" } ],
  "warnings": [ ... ],
  "error": null                      // { code, message, remediation, retryable } when ok=false
}
```

Compatibility policy: additive changes keep `schemaVersion`; breaking changes bump it and keep one previous version
available behind `--schema-version`. Schemas are published artifacts, tested for backwards compatibility in CI.

## MCP server (`packages/mcp`, `rebadge mcp`)

Wraps the same engine API; no duplicated logic.

| Tool | Hints | Purpose |
| --- | --- | --- |
| `rebadge_inspect` | read-only | Brand surface map, adapters, advisories (doctor) |
| `rebadge_plan` | read-only (writes only `.rebadge/plan.json`) | Build plan, return summary + planHash |
| `rebadge_review_list` | read-only | Paged queue of clusters |
| `rebadge_review_show` | read-only | Context windows, trace, suggestion for a cluster |
| `rebadge_decide` | writes decisions file | Record decision with reason (provenance auto-filled) |
| `rebadge_apply` | **destructive**, requires `planHash` | Execute plan transactionally |
| `rebadge_verify` | read-only (may run oracle if enabled) | Post-conditions |
| `rebadge_undo` | destructive | Reverse last plan |
| `rebadge_explain` | read-only | Why a decision was made |
| `rebadge_sync_*` | mixed | status / radar / run |
| `rebadge_evaluate` | read-only | Scorecard on the current repo |

Resources: current config, decisions, last plan, advisory catalog, schemas. Prompts: "rebrand this repo", "review the
queue", "after-upstream-sync triage" (pre-written workflows that point at the tools above).

Transport: stdio first; streamable HTTP later only if needed (needs auth thinking).

## Skill pack (`skills/rebadge/`)

A standard `SKILL.md` + references that any agent harness can load:

- Triggers: user asks to rebrand/rename/white-label/clone-and-rename a project, or to sync a rebranded fork.
- Workflow: `doctor` → `init` → `plan` → `review` (decide clusters with reasons) → `apply` → `verify` → advisories checklist.
- Rules for agents: never use sed/find-replace; never edit lockfiles; never apply without reviewing external-reference
  clusters; record a reason for every decision; read advisories aloud to the user; ask the human before deciding
  identity-related items (bundle IDs, signing, update feeds, domains).
- Reference pages: how to judge a cluster (is this *ours* or *theirs*?), advisory playbooks, common ecosystems.
- Ships a generator: `rebadge agent-docs` writes an `AGENTS.md` section and MCP config snippets for the target repo.

## Agent-oriented review aids

- **Cluster explanations**: "14 occurrences, all `https://github.com/<upstream>/...`, 9 files; looks like an upstream
  repo link (confidence 0.93). If rewritten: links will 404." Provide a heuristic confidence, never hide it.
- **Decision templates**: `decide --as protect --pattern 'https://github.com/opencoredev/**'` generalises one decision to
  many clusters (previewed before write).
- **Budget awareness**: `--max-tokens-hint` trims snippets; `review list` returns IDs + one-line summaries only.

## Agent evaluations (tested, not hoped for)

A scripted harness runs real agents (and a deterministic "scripted agent" baseline) on corpus repos with only the
skill/MCP available and measures: task success, tool calls, tokens, wrong decisions vs golden, whether advisories were
surfaced to the human. Regressions block releases. See [11](11-testing-and-conformance.md#agent-evaluations).

## Guardrails against agent failure modes

| Failure mode | Mitigation |
| --- | --- |
| Agent runs a global find-replace instead | Skill forbids it; `doctor` output explains why; `plan --check` in CI catches leftovers |
| Agent applies with open review items | `apply` exits 3 unless `--allow-open`; `--allow-open` is surfaced in the report |
| Agent protects everything to be safe | Verify reports leftover counts; scorecard "over-protect rate" visible; reasons required |
| Agent hallucinates cluster IDs | IDs are content hashes; unknown ID → typed error with nearest matches |
| Agent decides identity issues alone | Identity-class advisories (`bundle-identity`, `update-feed-and-signing`, `oauth-clients`) are flagged `needs-human` in JSON |
| Tool output floods context | Paging and summary-first defaults; hard caps with `truncated: true` and a `next` to page |
