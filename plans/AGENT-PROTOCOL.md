---
title: Agent protocol
status: active
updated: 2026-12-05
---

# Agent protocol

Binding rules for any AI agent (or human) continuing this project in a fresh session. Back to [plan](plan.md).

## 1. Orient

1. Read [plan](plan.md): status board, "Current state".
2. Read the newest entries of [log](log.md).
3. Read the phase file you will work in and the topic files it links (e.g. [03-domain-model](03-domain-model.md)).
4. Run `git status` and `git log -10` (once the repo exists) and trust them over any prose here.

If the plans and the code disagree, the code is the truth *about the present*, the plans are the truth *about intent*.
Do not silently pick one: fix whichever is wrong and write the discrepancy in the [log](log.md).

## 2. Pick work

- Take the first unchecked task in the first non-`done` phase whose `depends:` are all `[x]`.
- Tasks have IDs (`P2.04`). Reference them in commit messages: `feat(engine): transactional apply (P2.07)`.
- One task per change when possible. If a task is too big, split it in the phase file *first* (new IDs, e.g. `P2.07a`),
  then work.
- Never start a later phase's work early unless the phase file says the task is parallelisable.

## 3. Task markers

```
- [ ] P2.04 Title                         todo
- [~] P2.04 Title (agent, 2026-12-06)     in progress; remove the marker if you stop
- [x] P2.04 Title (2026-12-07, abc1234)   done; date + commit or PR; evidence link in the task body
- [!] P2.04 Title (blocked: reason)       blocked; also add an entry to 13-risks-and-open-questions
```

A task is `[x]` only when its **Done when** line is demonstrably true (tests green, output pasted or linked,
docs updated). "Compiles" is not done.

## 4. Update the plans in the same change as the code

Every change that completes, starts, splits, blocks or invalidates a task must also:

1. flip the checkbox in the phase file (with date and commit/PR);
2. update the progress count and status on the board in [plan](plan.md);
3. append a dated entry to [log](log.md) (what changed, what was decided, what is next, anything surprising);
4. update the "Current state" block in [plan](plan.md) if the next action changed;
5. if a design decision was made or reversed, add or supersede an ADR in [decisions](decisions/index.md) and fix every
   topic file that now says something different. **Rewrite stale text, do not append next to it.**

Once `plans-check` exists (P0.07), run it before every commit. It validates frontmatter, link integrity, unique task
IDs, board-vs-phase counts and that every `[x]` has a date. CI fails on drift.

## 5. Engineering rules that bite

- **No hardcoded configurable things.** Read [12-engineering-standards](12-engineering-standards.md) §"Knowledge lives in data"
  before writing any list of filenames, extensions, patterns, messages, or defaults. If it is a policy, it is data.
- **Pure core.** `packages/core` never touches the filesystem, the network, the clock or the environment.
- **The target repo is untrusted input.** Never execute, import or `eval` anything from a repo being rebranded.
- **Deterministic output.** Same inputs, same bytes, any OS. No timestamps inside plan artifacts' content hashes.
- **No suppressions.** No `any`, no `@ts-ignore`, no lint-disable comments. Fix the code or change the rule with a
  written reason.
- Files stay under 800 lines. Split along real seams.
- Prefer deleting machinery to adding it. If a rule here fights the task, say so loudly in the [log](log.md) and ask
  Kusal before breaking it.

## 6. Kusal's Maintainer Protocol (from the global CLAUDE.md, applies here)

- Classify each non-trivial change SIGNIFICANT or ROUTINE. When unsure: SIGNIFICANT.
- For SIGNIFICANT changes write a Patch Note (WHAT / WHY / HOW it connects), ask Kusal to restate it in his own
  words, then append note + restatement to `MAINTAINER_LOG.md` at the repo root.
- Every module in `packages/core` is SIGNIFICANT by default. Config schema, plan artifact format and the JSON
  contracts are SIGNIFICANT and need an ADR.
- Teachable moments (new syntax, patterns) follow the Learning Journal offer in the global instructions.

## 7. Verification discipline

- Run the smallest proof that shows the task is done: focused tests for what you touched, then the invariant suite
  if you touched `core` or `engine` (once P5 lands).
- Report what failed with the output. Never mark done over a red test.
- Never run the rebrand engine against the live `~/lionsland/highspire` tree. Use copies in a scratch directory.

## 8. End of session checklist

- [ ] Plans updated (checkbox, board, log, current state)
- [ ] Tests and lint for touched scope pass
- [ ] No stray scratch files in the repo
- [ ] Next action is written in [plan](plan.md) "Current state" so the next agent does not have to guess
