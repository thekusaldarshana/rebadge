---
title: Declarative config only
status: accepted
updated: 2026-12-06
---

# ADR-0005: Declarative config only (no executable config)

## Context
Many tools allow `*.config.ts` for flexibility. Here the tool runs against **untrusted repositories** and is driven by
AI agents; executing code found in the target (or even in a fork's config) is a security and reproducibility hazard.

## Decision
Config and decisions are **JSONC** validated by a schema (JSON Schema generated for editors/agents). No code execution
from config. Extension points are: presets (data), adapters (typed code shipped with the tool; third-party adapters are
a later, explicitly loaded, trust-gated feature), and the user-configured `oracle`/`regenerate` commands (shown and
confirmed, run through a port).

## Alternatives considered
- `rebadge.config.ts`: convenient (comments, types) but executable and non-deterministic; rejected for v1.
- YAML: friendlier to some but implicit typing hazards; JSONC chosen. (YAML may be accepted later as an alternative
  encoding of the same schema.)

## Consequences
- Safe to run on unknown repos; configs are diffable and agent-editable; schema gives instant validation.
- Some power users will want logic in config: answer with presets, overrides and rules; revisit only with evidence.
