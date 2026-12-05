# Release Engineering & Pre-Publish Checklist

This checklist governs cutting a release of `rebadge` and its scoped workspace packages (`@rebadge/core`, `@rebadge/presets`, `@rebadge/engine`, `@rebadge/adapters`, `@rebadge/cli`, `@rebadge/mcp`, and `rebadge`).

## 1. Automated Verification Gate (Must All Exit 0)

```bash
pnpm format && pnpm check
pnpm test:corpus
pnpm test:mutation
pnpm test:coverage
pnpm bench
```

Verify:
- `plans:check` reports zero errors.
- `check:suppressions`, `check:boundaries`, and `check:deps` report zero violations.
- `packages/presets/src/contract.test.ts` confirms all 6 JSON Schemas match `getJsonSchema()`.
- Corpus evaluation passes 8/8 ecosystems, 16/16 universal invariants, 0% false-rewrite, 0% false-protect.
- Mutation testing passes 100% (6/6 mutants killed).
- Benchmarks stay within budgets (`docs/internals/benchmarks.md`).

## 2. SBOM & License Audit

Generate the CycloneDX 1.5 SBOM and audit runtime dependencies:

```bash
node scripts/generate-sbom.mjs > evaluations/sbom.cdx.json
pnpm check:deps
```

Verify:
- Every published package lists `"license": "MIT"` and includes `LICENSE`, `README.md`, and `dist/`.
- Every direct runtime dependency is documented in [`docs/dependencies.md`](dependencies.md) and has zero lifecycle install hooks (`postinstall`/`preinstall`).

## 3. Local Tarball Dry-Run & Clean-Environment Install Smoke Test

```bash
# Pack all publishable packages into a temporary directory
mkdir -p /tmp/rebadge-pack-test
pnpm -r --filter './packages/*' --filter '!@rebadge/testkit' pack --pack-destination /tmp/rebadge-pack-test

# Inspect tarball contents (dist, LICENSE, README.md, package.json — no src/tests/secrets)
tar -tzf /tmp/rebadge-pack-test/rebadge-0.1.0.tgz

# Smoke-test the built CLI binary on a clean temporary repository
node packages/rebadge/dist/bin.js --version
```

## 4. Publishing with npm Provenance (GitHub Actions)

`rebadge` uses `@changesets/cli` and `.github/workflows/release.yml` with npm OIDC provenance (`--provenance`):

1. Add a changeset (`pnpm changeset`) and merge the version PR (`pnpm changeset version`).
2. Confirm `CHANGELOG.md` and package versions are updated cleanly.
3. Ensure GitHub repository Actions permissions include `id-token: write` and `contents: write`, and `NPM_TOKEN` (or Trusted Publishing OIDC) is configured.
4. Trigger `.github/workflows/release.yml` on `main` — it builds, checks, generates the CycloneDX SBOM artifact, and runs `pnpm changeset publish --provenance`.

## 5. Gate G2 Human Sign-Off Checklist

Before publishing `0.1.0` publicly:
- [ ] Gate G1 (`P5.11`) and Gate G2 (`P8.10`) explicitly approved by maintainer.
- [ ] All `proposed` ADRs reviewed and marked `accepted` (or superseded).
- [ ] GitHub repository visibility (public vs private) and npm scope (`@rebadge/*` + `rebadge`) confirmed.
- [ ] Security policy (`docs/security.md`) and trademark/license checks confirmed.
