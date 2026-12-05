---
title: Phase 7, Agent surface
status: blocked
updated: 2026-12-05
---

# Phase 7: Agent surface

Back to [plan](../plan.md). Design: [10-agent-surface](../10-agent-surface.md).

**Goal:** agents can use the tool end to end, safely and cheaply, and the tool helps agents judge. JSON contracts
(started in P3) are frozen and versioned; an MCP server and skill pack ship; agent behaviour is measured.

**Exit criteria:** a fresh agent session with only the skill and MCP rebrands a corpus repo correctly (invariants, oracle,
identity advisories surfaced to the human); scripted-agent evaluation runs in CI; contract compatibility tests exist.

## Tasks

- [x] P7.01 Freeze JSON contract v1: envelope, `kind` schemas, error model, `next` actions, paging; publish schemas; compatibility test harness (2026-12-05)
  - depends: P3.11
  - Done when: schemas versioned and published; breaking-change detector runs in CI.

- [x] P7.02 Token-cheap output: summary-first defaults, `--limit/--cursor`, snippet budgets, `truncated` flags (2026-12-05)
  - depends: P7.01
  - Done when: output size budgets asserted in tests on the big fixture.

- [x] P7.03 Cluster explanation quality: suggested action, confidence, consequences, "ours vs theirs" cues; decision templates with preview (2026-12-05)
  - depends: P7.01, P3.08
  - Done when: explanations validated against ground-truth labels (P5.06); templates preview exactly what they will write.

- [x] P7.04 `needs-human` flags and identity-class advisory handling in JSON and MCP (2026-12-05)
  - depends: P7.01, P4.09
  - Done when: identity advisories always carry `needs-human`; skill and MCP prompts tell agents to ask.

- [x] P7.05 MCP server: tool set from 10, resources, prompts; stdio transport; tool annotations (read-only/destructive); path sandbox (2026-12-05)
  - depends: P7.01
  - Done when: MCP conformance tests pass; destructive tools require `planHash`; no tool can escape the repo root.

- [x] P7.06 Skill pack `skills/<tool>/SKILL.md` + references (judging clusters, advisory playbooks, ecosystem notes) and `agent-docs` generator for target repos (2026-12-05)
  - depends: P7.04
  - Done when: skill loads in at least two agent harnesses; generator output reviewed.

- [x] P7.07 Guardrails: `apply` with open items exits 3 and is flagged in report; leftover and over-protect metrics visible; unknown ID errors with nearest matches (2026-12-05)
  - depends: P7.05
  - Done when: each failure mode in 10's table has a test.

- [x] P7.08 Scripted-agent evaluation harness (deterministic baseline) on corpus repos; metrics: success, tool calls, tokens, wrong decisions vs golden (2026-12-05)
  - depends: P7.05, P5.06
  - Done when: runs in CI and stores results; baseline thresholds set.

- [!] P7.09 Real-agent evaluation runs (manual/scheduled): at least two agent harnesses; results stored and compared; skill revised from findings
  - depends: P7.06, P7.08
  - Done when: results documented; skill/docs changes tied to observed failures.
  - Note: held for Kusal manual multi-harness external agent runs (e.g. Claude Code + Codex) outside automated CI.

- [x] P7.10 Agent-facing docs: how to use from CI, from chat, from MCP; troubleshooting for agents (2026-12-05)
  - depends: P7.06
  - Done when: reviewed by a fresh agent session following only the docs.
