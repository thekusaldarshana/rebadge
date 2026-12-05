---
title: Risks and open questions
status: active
updated: 2026-12-05
---

# Risks and open questions

Back to [plan](plan.md). Update this file when something is blocked, surprising or decided. Resolved items move to the
bottom with the date and the ADR/log reference.

## Open questions for Kusal

| # | Question | Default if unanswered | Needed by |
| --- | --- | --- | --- |
| Q6 | Confirm `@rebadge/*` npm org ownership vs personal scope and trademark check before public publish | `@rebadge/*` + unscoped `rebadge` | G2 |

## Technical risks

| Risk | Impact | Mitigation | Owner phase |
| --- | --- | --- | --- |
| Word-aligned matching misses legitimate joined forms (`akerumemory`) or over-matches common-word brands | Wrong rewrites or leftovers | Property tests with adversarial corpora; per-brand `joinedPolicy` config; review queue for joined-form matches | P1 |
| Reference classifiers (URL/domain/email/spec) wrong → rewrites an external thing | Broken links, wrong ownership | Reference-like contexts never auto-rewrite; `review` default; golden false-rewrite rate = 0 | P1/P5 |
| Structured-edit parsers that preserve formatting are heavy or immature | Dependency risk, bugs | Start with text edits constrained by adapter-provided *ranges*; adopt parsers only where proven (ADR per parser) | P4 |
| Case-insensitive filesystems and case-only renames (macOS/Windows) | Rename failures/data loss | Temp-name renames; CI matrix; fixtures | P2 |
| Non-UTF-8 encodings, huge/minified files | Corruption or perf | Skip-and-report policy; BOM handling; limits | P2 |
| Lockfile regeneration is slow/online | Surprising side effects | Never automatic; explicit flag; show command | P2/P4 |
| Decisions file rots; patterns over-broad | Silent mis-protection | Stale detection; `explain`; scorecard "over-protect" metric | P3/P5 |
| Multi-hop forks with partially rebranded layers | Policy complexity | Model as protect rules for the other brand in v1; chain support v2 | P6 |
| Adapter surface grows without bound | Maintenance burden | Data-first adapters; v1 limited to node/electron/expo/docker/gha | P4 |
| Agent over-protects or applies blindly | Poor outcomes | Guardrails in [10](10-agent-surface.md); `needs-human` flags; evaluations | P7 |
| Untrusted repos (malicious filenames, ReDoS, symlink tricks) | Security | Threat model, VFS guards, safe regex policy | P8 |
| Scope creep into theming/branding assets | Unfocused product | Explicit non-goals in [00](00-vision-and-scope.md); reject in review | all |
| **Demand outside Kusal is unproven** | Wasted OSS effort | Universal OSS-first architecture; G1/G2 quality gates | G1/G2 |
| Trademark/legal exposure of the tool's examples | Reputation | Use synthetic names in docs/tests; advisory not legal advice | P8 |
| Plans drift from reality as agents work | Lost continuity | `plans-check` + AGENT-PROTOCOL + CI ([ADR-0006](decisions/ADR-0006-plans-as-executable-state.md)) | P0 |

## Product questions to settle with evidence (not now)

- Should `init` also offer to write an `AGENTS.md` snippet in the target repo? (Probably yes, opt-in.)
- Should presets be distributable as npm packages? Needs a trust model (signing, review). v2.
- Does a "reverse brand map" (map new→old for upstream bug reports) have value? Possibly via ledger; park.
- Is there a place for a *detect-only* GitHub Action (`plan --check` as a PR check on forks)? Likely yes, small.
- Windows-first support level: CI-tested parity or best effort? Default: CI-tested parity.

## Gates

- **G1 (end of P5): generalisation gate.** Criteria in [phase 5](phases/phase-5-conformance-evaluation.md).
- **G2 (end of P8): publish gate.** Criteria in [phase 8](phases/phase-8-hardening-release.md).

## Resolved

- **Q1 (2026-12-05):** Final name is `rebadge` ([ADR-0002](decisions/ADR-0002-name.md)).
- **Q2 (2026-12-05):** License is MIT ([ADR-0002](decisions/ADR-0002-name.md)).
- **Q3 (2026-12-05):** Personal GitHub `thekusaldarshana/rebadge`, personal npm publish later ([ADR-0002](decisions/ADR-0002-name.md)).
- **Q4 (2026-12-05):** Universal OSS tool first; never hardcode Kusal's projects.
- **Q5 (2026-12-05):** Lint/format toolchain is Oxlint + Oxfmt (default from Q5).
