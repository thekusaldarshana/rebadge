import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  aggregatePossibleMatches,
  applyRecordedDecisions,
  assignSurface,
  buildClusters,
  canonicalJson,
  checkProtectedSpansIntact,
  checkTextIdempotence,
  classifyContext,
  compileGlob,
  compileMatcher,
  compilePolicy,
  compileSurfaceCatalog,
  computeReplacement,
  detectBrandCollisions,
  discoverPossibleMatches,
  evaluatePolicy,
  generateForms,
  indefiniteArticleFor,
  isWordAligned,
  joinIdentifier,
  lintPolicy,
  matchText,
  normalizeBrandSpec,
  normalizeName,
  parseNameString,
  RebadgeError,
  rewriteText,
  sha256Hex,
  splitIdentifier,
  validateSafeRegex,
  type CompiledMatcher,
  type CompiledPattern,
  type PolicyRule,
  type SurfaceCatalog,
} from "./index.js";

describe("P1.01 Identifier tokenizer", () => {
  it("losslessly round-trips arbitrary Unicode and ASCII strings (property)", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (s) => {
        const tok = splitIdentifier(s);
        expect(joinIdentifier(tok)).toBe(s);
      }),
      { numRuns: 300 },
    );
  });

  it("splits camelCase, PascalCase, acronyms, digits, separators, and non-ASCII", () => {
    expect(splitIdentifier("novaFeedbackUi").words.map((w) => w.lower)).toEqual([
      "nova",
      "feedback",
      "ui",
    ]);
    expect(splitIdentifier("HTTPServerV2").words.map((w) => w.lower)).toEqual([
      "http",
      "server",
      "v",
      "2",
    ]);
    expect(splitIdentifier("@nova-kit/core_v1").words.map((w) => w.lower)).toEqual([
      "nova",
      "kit",
      "core",
      "v",
      "1",
    ]);
    expect(splitIdentifier("caféCrème").words.map((w) => w.lower)).toEqual(["café", "crème"]);
  });
});

describe("P1.02 Name model & forms", () => {
  it("derives all canonical surface forms for multi-word and single-word names", () => {
    const multi = normalizeName({ words: ["solar", "forge"], joined: "solarforge" });
    const forms = generateForms(multi);
    expect(forms.get("display")).toBe("Solar Forge");
    expect(forms.get("pascal")).toBe("SolarForge");
    expect(forms.get("camel")).toBe("solarForge");
    expect(forms.get("kebab")).toBe("solar-forge");
    expect(forms.get("snake")).toBe("solar_forge");
    expect(forms.get("screaming")).toBe("SOLAR_FORGE");
    expect(forms.get("screaming-kebab")).toBe("SOLAR-FORGE");
    expect(forms.get("joined-lower")).toBe("solarforge");
    expect(forms.get("joined-upper")).toBe("SOLARFORGE");
    expect(forms.get("dotted")).toBe("solar.forge");
    expect(forms.get("path")).toBe("solar/forge");
    expect(forms.get("scope")).toBe("@solarforge");

    const parsed = parseNameString("Cloud Runner");
    expect(parsed.words).toEqual(["cloud", "runner"]);
    expect(parsed.display).toBe("Cloud Runner");
  });

  it("rejects empty names, separator-containing words, and duplicate aliases with typed errors", () => {
    expect(() => parseNameString("   ")).toThrow(RebadgeError);
    expect(() => normalizeName({ words: [] })).toThrow(RebadgeError);
    expect(() => normalizeName({ words: ["bad-word"] })).toThrow(RebadgeError);
    expect(() =>
      normalizeBrandSpec({
        name: { words: ["nova"] },
        aliases: [{ words: ["nova"] }],
      }),
    ).toThrow(RebadgeError);
  });
});

describe("P1.03 Leftmost-longest word-aligned matcher", () => {
  it("never matches mid-word on common-word brands like mask or orbit", () => {
    const maskBrand = normalizeBrandSpec({ name: { words: ["mask"] } });
    const matcher = compileMatcher(maskBrand);
    const text = "masked unmask remask MASKED UNMASK mask maskConfig myMask MASK_HOME @mask/core";
    const hits = matchText(text, matcher);
    expect(hits.map((h) => h.text)).toEqual(["mask", "mask", "Mask", "MASK", "@mask"]);
  });

  it("matches prefixes, infixes, scopes, env vars, and aliases leftmost-longest regardless of alias order", () => {
    const brandA = normalizeBrandSpec({
      name: { words: ["orbit", "bot"] },
      aliases: [{ words: ["orbit"] }],
    });
    const brandB = normalizeBrandSpec({
      name: { words: ["orbit"] },
      aliases: [{ words: ["orbit", "bot"] }],
    });

    const sample =
      "OrbitBotConfig orbit-bot ORBIT_HOME @orbit/pkg OrbitMemoryRevision morbit orbits orbitFeedbackUi";
    const hitsA = matchText(sample, compileMatcher(brandA));
    const hitsB = matchText(sample, compileMatcher(brandB));

    expect(hitsA.map((h) => [h.text, h.charStart, h.charEnd])).toEqual(
      hitsB.map((h) => [h.text, h.charStart, h.charEnd]),
    );
    expect(hitsA.map((h) => h.text)).toEqual([
      "OrbitBot",
      "orbit-bot",
      "ORBIT",
      "@orbit",
      "Orbit",
      "orbit",
    ]);
  });

  it("guarantees word alignment across random padding strings (property I5)", () => {
    const brand = normalizeBrandSpec({ name: { words: ["flux"] } });
    const matcher = compileMatcher(brand);
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z]{1,6}$/),
        fc.stringMatching(/^[a-z]{1,6}$/),
        (left, right) => {
          const embedded = `${left}flux${right}`;
          const hits = matchText(embedded, matcher);
          expect(hits).toEqual([]);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("P1.04 Substitution, overrides & self-overlap", () => {
  it("preserves style for all canonical styles and applies exact overrides", () => {
    const from = normalizeBrandSpec({
      name: { words: ["orbit", "bot"] },
      aliases: [{ words: ["orbit"] }],
      extras: { reverseDns: "dev.example.orbit" },
    });
    const to = normalizeBrandSpec({
      name: { words: ["solar", "forge"], joined: "solarforge" },
      extras: { reverseDns: "dev.acme.solarforge" },
    });
    const overrides = [{ from: "orbitFeedbackUi", to: "solarforgeFeedbackUi" }];

    const input = [
      "Orbit Bot",
      "OrbitBot",
      "orbitBot",
      "orbit-bot",
      "orbit_bot",
      "ORBIT_HOME",
      "@orbit/shared",
      "dev.example.orbit",
      "orbitFeedbackUi",
    ].join("\n");

    const res = rewriteText(input, { from, to, overrides });
    expect(res.output.split("\n")).toEqual([
      "Solar Forge",
      "SolarForge",
      "solarForge",
      "solar-forge",
      "solar_forge",
      "SOLARFORGE_HOME",
      "@solarforge/shared",
      "dev.acme.solarforge",
      "solarforgeFeedbackUi",
    ]);
  });

  it("detects self-overlap (Nova -> NovaPro) and guarantees single-pass substitution", () => {
    const from = normalizeBrandSpec({ name: { words: ["nova"] } });
    const to = normalizeBrandSpec({ name: { words: ["nova", "pro"] } });
    const collisions = detectBrandCollisions(from, to);
    expect(collisions.selfOverlap).toBe(true);
    expect(collisions.warnings.length).toBeGreaterThan(0);

    const res = rewriteText("const NovaClient = createNova();", { from, to });
    expect(res.output).toBe("const NovaProClient = createNovaPro();");
  });

  it("preserves style for every generated source form (property I6)", () => {
    const from = normalizeBrandSpec({ name: { words: ["alpha", "wave"] } });
    const to = normalizeBrandSpec({ name: { words: ["beta", "pulse"] } });
    const toForms = generateForms(to.name);
    const matcher = compileMatcher(from);

    for (const [style, form] of generateForms(from.name).entries()) {
      const hits = matchText(` ${form} `, matcher);
      expect(hits.length).toBe(1);
      const hit = hits[0];
      if (!hit) continue;
      const rep = computeReplacement(hit, to);
      expect(rep.replacement).toBe(toForms.get(hit.style));
      expect(style).toBeTruthy();
    }
  });
});

describe("P1.05–P1.08 Classifiers, surfaces, and policy engine", () => {
  it("classifies URLs, emails, imports, comments, prose, and stays ReDoS-safe", () => {
    const urlText = 'const repo = "https://github.com/upstream/orbit-bot/issues";';
    const urlStart = urlText.indexOf("orbit-bot");
    const urlCtx = classifyContext(urlText, urlStart, urlStart + 9, "code", "content");
    expect(urlCtx.role).toBe("url-path");
    expect(urlCtx.isReferenceLike).toBe(true);

    const emailText = "contact security@orbit.example.org today";
    const emailStart = emailText.indexOf("orbit");
    const emailCtx = classifyContext(emailText, emailStart, emailStart + 5, "markdown", "content");
    expect(emailCtx.role).toBe("email");
    expect(emailCtx.isReferenceLike).toBe(true);

    const importText = 'import { x } from "@orbit/core";';
    const impStart = importText.indexOf("@orbit");
    const impCtx = classifyContext(importText, impStart, impStart + 6, "code", "content");
    expect(impCtx.role).toBe("import-specifier");

    // Pathological input sanity (must be instantaneous)
    const huge = `${"a".repeat(50_000)} orbit ${"b".repeat(50_000)}`;
    const start = Date.now();
    const pathoCtx = classifyContext(huge, 50_001, 50_006, "text", "content");
    expect(Date.now() - start).toBeLessThan(100);
    expect(pathoCtx.role).toBe("prose");
  });

  it("assigns surfaces purely from data catalog and enforces reference-like safety in policy", () => {
    const catalog: SurfaceCatalog = {
      version: 1,
      defaultSurface: "identifier",
      surfaces: [
        { id: "identifier", description: "Code identifier", defaultAction: "rewrite" },
        { id: "url-external", description: "External URL", defaultAction: "review" },
        { id: "legal-doc", description: "Legal notice", defaultAction: "protect" },
      ],
      rules: [
        { surface: "legal-doc", priority: 200, pathGlobs: ["legal/**"] },
        { surface: "url-external", priority: 150, roles: ["url-host", "url-path"] },
      ],
    };
    const compiledCat = compileSurfaceCatalog(catalog);
    const ctx = classifyContext("Orbit copyright", 0, 5, "text", "content");
    expect(
      assignSurface(
        { file: "legal/notice.txt", locationKind: "content", matchedText: "Orbit", context: ctx },
        compiledCat,
      ),
    ).toBe("legal-doc");

    const rules: PolicyRule[] = [
      {
        id: "r1",
        source: { kind: "preset", ref: "p1" },
        when: { surfaces: ["identifier"] },
        then: { action: "rewrite" },
      },
      {
        id: "r2",
        source: { kind: "preset", ref: "p1" },
        when: { surfaces: ["identifier"] },
        then: { action: "protect" },
      },
    ];
    expect(lintPolicy(rules).length).toBe(1);

    // Unsafe ReDoS pattern rejected
    expect(validateSafeRegex("(a+)+$").safe).toBe(false);
    expect(validateSafeRegex("^orbit-[a-z0-9]+$").safe).toBe(true);
    expect(() =>
      compilePolicy([
        {
          id: "bad-regex",
          source: { kind: "policy-rule", ref: "user" },
          when: { textRegex: "(a+)+$" },
          then: { action: "protect" },
        },
      ]),
    ).toThrow(RebadgeError);

    expect(() =>
      compilePolicy([
        {
          id: "bad-backref",
          source: { kind: "config", ref: "test" },
          when: { textRegex: "(foo)\\1" },
          then: { action: "protect" },
        },
      ]),
    ).toThrow(RebadgeError);

    // Reference-like context never defaults to auto-rewrite
    const emptyPolicy = compilePolicy([], compiledCat);
    const res = rewriteText('const link = "https://github.com/org/orbit-bot";\nconst orbit = 1;', {
      from: { name: { words: ["orbit", "bot"] }, aliases: [{ words: ["orbit"] }] },
      to: { name: { words: ["solar", "forge"] } },
      surfaceCatalog: catalog,
    });
    expect(res.output).toContain("https://github.com/org/orbit-bot");
    expect(res.output).toContain("const solarForge = 1;");
    const urlOcc = res.occurrences.find((o) => o.context.isReferenceLike);
    expect(urlOcc).toBeDefined();
    if (urlOcc) {
      expect(evaluatePolicy(urlOcc, emptyPolicy).decision.action).toBe("review");
    }
  });
});

describe("P1.09 & P1.10 Clustering, durable decisions, and algebraic invariants", () => {
  it("decisions survive offset shifts and file moves, and detect stale decisions", () => {
    const from = { name: { words: ["orbit"] } };
    const to = { name: { words: ["solar"] } };
    const doc1 = 'const u = "https://github.com/upstream/orbit/issues";';
    const doc2 =
      '// extra header lines\n// shifted offset\nconst u = "https://github.com/upstream/orbit/issues";';

    const r1 = rewriteText(doc1, { from, to, file: "src/a.ts" });
    const cluster = r1.clusters[0];
    expect(cluster).toBeDefined();
    if (!cluster) return;

    const decisions = [
      {
        cluster: cluster.id,
        action: "protect" as const,
        reason: "upstream issue tracker",
        by: "user:maintainer@2026-12-05",
      },
      {
        cluster: "c_0000000000",
        action: "protect" as const,
        reason: "old cluster no longer present",
        by: "user:maintainer@2026-12-05",
      },
    ];

    const r2 = rewriteText(doc2, { from, to, file: "src/moved/b.ts", decisions });
    expect(r2.occurrences[0]?.decision?.action).toBe("protect");
    expect(r2.staleDecisions.length).toBe(1);
    expect(r2.staleDecisions[0]?.decision.cluster).toBe("c_0000000000");

    const applied = applyRecordedDecisions(r2.occurrences, decisions);
    expect(buildClusters(applied.occurrences)[0]?.action).toBe("protect");
  });

  it("satisfies Idempotence (I1), Round-trip (I2), Protected spans (I3), and Determinism (I11)", () => {
    const from = { name: { words: ["comet", "kit"] } };
    const to = { name: { words: ["lunar", "box"] } };

    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom(
            "Comet Kit",
            "CometKit",
            "cometKit",
            "comet-kit",
            "comet_kit",
            "COMET_KIT",
            "@cometkit/core",
            "const x = 42;",
            "  // comment\n",
            "https://github.com/upstream/comet-kit",
          ),
          { minLength: 1, maxLength: 12 },
        ),
        (parts) => {
          const text = parts.join(" ");
          const opts = {
            from,
            to,
            policyRules: [
              {
                id: "protect-urls",
                source: { kind: "preset" as const, ref: "test" },
                when: { referenceLike: true },
                then: { action: "protect" as const },
              },
            ],
          };

          // I1: Idempotence
          const idem = checkTextIdempotence(text, opts);
          expect(idem.ok).toBe(true);

          // I3: Protected spans byte-identical
          const forward = rewriteText(text, opts);
          expect(checkProtectedSpansIntact(text, forward).ok).toBe(true);

          // I2: Round trip on non-colliding text
          const back = rewriteText(forward.output, {
            from: to,
            to: from,
            policyRules: opts.policyRules,
          });
          expect(back.output).toBe(text);

          // I11: Determinism
          const forwardAgain = rewriteText(text, opts);
          expect(canonicalJson(forward.edits)).toBe(canonicalJson(forwardAgain.edits));
          expect(sha256Hex(forward.output)).toBe(sha256Hex(forwardAgain.output));
        },
      ),
      { numRuns: 100 },
    );
  });

  it("pure glob matcher handles *, **, braces, and negation", () => {
    expect(compileGlob("docs/**/*.txt")("docs/a/b/file.txt")).toBe(true);
    expect(compileGlob("docs/**/*.txt")("src/file.txt")).toBe(false);
    expect(compileGlob("*.{ts,tsx}")("packages/core/src/index.ts")).toBe(true);
    expect(compileGlob("!dist/**")("src/index.ts")).toBe(true);
  });
});

function naiveLeftmostLongestReference(
  text: string,
  matcher: CompiledMatcher,
): readonly { start: number; end: number; text: string }[] {
  const out: { start: number; end: number; text: string }[] = [];
  let i = 0;
  while (i < text.length) {
    let bestPat: CompiledPattern | undefined;
    let bestEnd = i;
    for (const pat of matcher.patterns) {
      if (pat.text.length === 0) continue;
      if (text.startsWith(pat.text, i)) {
        const candEnd = i + pat.text.length;
        if (isWordAligned(text, i, candEnd, pat)) {
          if (
            bestPat === undefined ||
            candEnd > bestEnd ||
            (candEnd === bestEnd && pat.priority > bestPat.priority)
          ) {
            bestPat = pat;
            bestEnd = candEnd;
          }
        }
      }
    }
    if (bestPat !== undefined) {
      out.push({ start: i, end: bestEnd, text: bestPat.text });
      i = bestEnd;
    } else {
      i += 1;
    }
  }
  return out;
}

describe("ADR-0003 Compressed-Alphabet Aho-Corasick DFA & Expanded Styles", () => {
  it("matches naive leftmost-longest reference identically on overlapping & random inputs (property)", () => {
    const brand = normalizeBrandSpec({
      name: { words: ["ab", "cd"] },
      aliases: [{ words: ["ab"] }, { words: ["bc"] }, { words: ["cd"] }],
    });
    const matcher = compileMatcher(brand, [
      { from: "ab_cd_ef", to: "xx_yy_zz" },
      { from: "bc_de", to: "ww_vv" },
      { from: "cd_ef", to: "yy_zz" },
      { from: "café_ab", to: "tea_xx" },
    ]);

    expect(matcher.algorithm).toBe("aho-corasick-dfa");

    const tokens = [
      "ab",
      "bc",
      "cd",
      "de",
      "ef",
      "Ab",
      "Cd",
      "AB",
      "CD",
      "ab_cd",
      "Ab_Cd",
      "Ab-Cd",
      "ab_cd_ef",
      "bc_de",
      "cd_ef",
      "café_ab",
      "x",
      "_",
      "-",
      " ",
      "\n",
      "2",
    ];

    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...tokens), { minLength: 0, maxLength: 30 }),
        (parts) => {
          const text = parts.join("");
          const dfa = matchText(text, matcher).map((m) => ({
            start: m.charStart,
            end: m.charEnd,
            text: m.text,
          }));
          const ref = naiveLeftmostLongestReference(text, matcher);
          expect(dfa).toEqual(ref);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("handles adversarial 200k overlapping prefixes in strict O(n) time", () => {
    const brand = normalizeBrandSpec({ name: { words: ["alpha"] } });
    const pat = `${"a".repeat(500)}b`;
    const matcher = compileMatcher(brand, [
      { from: pat, to: "replaced" },
      { from: `${"a".repeat(250)}c`, to: "replaced2" },
    ]);
    const text = `${"a".repeat(200_000)} ${pat}`;
    const t0 = performance.now();
    const hits = matchText(text, matcher);
    const elapsed = performance.now() - t0;

    expect(hits).toHaveLength(1);
    expect(hits[0]?.charStart).toBe(200_001);
    expect(hits[0]?.text).toBe(pat);
    expect(elapsed).toBeLessThan(150);
  });

  it("natively rewrites Acme_Cloud, Acme-Cloud, Acme.Cloud, and Acme/Cloud preserving style", () => {
    const from = normalizeBrandSpec({ name: "Acme Cloud" });
    const to = normalizeBrandSpec({ name: "North Star" });
    const sample = [
      "const a = 'Acme_Cloud';",
      "const b = 'Acme-Cloud';",
      "const d = 'Acme/Cloud';",
    ].join("\n");

    const res = rewriteText(sample, { from, to });
    expect(res.output).toBe(
      ["const a = 'North_Star';", "const b = 'North-Star';", "const d = 'North/Star';"].join("\n"),
    );

    // `Acme.Cloud` is matched as `title-dotted` -> `North.Star` (and inside quotes, `.cloud` is safely
    // flagged as domain-like unless rewritten on a non-TLD name like `Acme.Engine` -> `North.Core`).
    const dottedMatches = matchText("const c = 'Acme.Cloud';", compileMatcher(from));
    expect(dottedMatches).toHaveLength(1);
    const firstDotted = dottedMatches[0];
    expect(firstDotted?.style).toBe("title-dotted");
    if (firstDotted) {
      expect(computeReplacement(firstDotted, to).replacement).toBe("North.Star");
    }

    const unquotedDottedRes = rewriteText("Acme.Cloud.init();", { from, to });
    expect(unquotedDottedRes.output).toBe("North.Star.init();");
  });

  it("discovers non-canonical styles and unaligned substrings without duplicating exact matches", () => {
    const from = normalizeBrandSpec({ name: "Acme Cloud" });
    const to = normalizeBrandSpec({ name: "North Star" });
    const matcher = compileMatcher(from);
    const text = [
      'const exact1 = "Acme_Cloud";',
      'const exact2 = "acme-cloud";',
      'const weirdSep = "acme__Cloud";',
      'const colon = "ACME:cloud";',
      'const mixedSnake = "acme_Cloud";',
      'const unaligned = "myacmecloudapp";',
      'const unalignedUpper = "MYACMECLOUDAPP";',
    ].join("\n");

    const exact = matchText(text, matcher);
    const possible = discoverPossibleMatches(text, from, to, exact);

    expect(possible.map((p) => [p.text, p.suggestedTo, p.kind])).toEqual([
      ["acme__Cloud", "north__Star", "non-canonical-style"],
      ["ACME:cloud", "NORTH:star", "non-canonical-style"],
      ["acme_Cloud", "north_Star", "non-canonical-style"],
      ["myacmecloudapp", "mynorthstarapp", "unaligned-substring"],
      ["MYACMECLOUDAPP", "MYNORTHSTARAPP", "unaligned-substring"],
    ]);

    // Every discovered candidate can be fed directly into compileMatcher as an override and rewrites cleanly!
    const overrides = possible.map((p) => ({ from: p.text, to: p.suggestedTo }));
    const applied = rewriteText(text, { from, to, overrides });
    expect(applied.output).toContain('"North_Star"');
    expect(applied.output).toContain('"north-star"');
    expect(applied.output).toContain('"north__Star"');
    expect(applied.output).toContain('"NORTH:star"');
    expect(applied.output).toContain('"north_Star"');
    expect(applied.output).toContain('"mynorthstarapp"');
    expect(applied.output).toContain('"MYNORTHSTARAPP"');

    const grouped = aggregatePossibleMatches([
      { file: "src/a.ts", matches: possible },
      { file: "src/b.ts", matches: possible.slice(0, 1) },
    ]);
    expect(grouped[0]?.text).toBe("acme__Cloud");
    expect(grouped[0]?.count).toBe(2);
    expect(grouped[0]?.files).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("matches spaced display-title forms for CamelCase/kebab multi-word brands", () => {
    const from = normalizeBrandSpec({ name: "AcmeCloud" });
    const toMulti = normalizeBrandSpec({ name: "NorthStar" });
    const toSingle = normalizeBrandSpec({ name: "Cobalt" });

    expect(generateForms(from.name).get("display-title")).toBe("Acme Cloud");

    const sample = 'const title = "Acme Cloud";\nconst id = "AcmeCloud";\n';
    expect(rewriteText(sample, { from, to: toMulti }).output).toBe(
      'const title = "North Star";\nconst id = "NorthStar";\n',
    );
    expect(rewriteText(sample, { from, to: toSingle }).output).toBe(
      'const title = "Cobalt";\nconst id = "Cobalt";\n',
    );
  });

  it("distinguishes bare domains, semver package specs, filenames, code symbols, and reverse-DNS bundle IDs", () => {
    // 1. Filenames, mixed-case code symbols, and storage keys must NOT classify as url-host
    const nonDomains = [
      ['const f = "acme-cloud.icns";', "acme-cloud", "code"],
      ['const f = "install-acme-cloud.sh";', "acme-cloud", "code"],
      ['const f = "acme-cloud.pub";', "acme-cloud", "code"],
      ['const f = "AcmeCloud.AppImage";', "AcmeCloud", "code"],
      ['const k = "acme-cloud.preferences.fallback";', "acme-cloud", "code"],
      ['const u = "acme-cloud.service";', "acme-cloud", "code"],
      ["See `acme-cloud.md` and `AcmeCloud.init`.", "acme-cloud", "markdown"],
    ] as const;
    for (const [line, needle, kind] of nonDomains) {
      const start = line.indexOf(needle);
      const ctx = classifyContext(line, start, start + needle.length, kind, "content");
      expect(ctx.role, `expected non-domain for ${line}`).not.toBe("url-host");
      expect(ctx.isReferenceLike, `expected non-reference for ${line}`).toBe(false);
    }

    // 2. Real bare domains and explicit-scheme URLs MUST still classify as url-host
    for (const [line, needle, kind] of [
      ['const host = "docs.acme-cloud.com";', "acme-cloud", "code"],
      ['const host = "dev.acme-cloud.io";', "acme-cloud", "code"],
      ['const url = "https://acme-cloud.sh/install";', "acme-cloud", "code"],
      ["Visit acme-cloud.dev for docs.", "acme-cloud", "markdown"],
    ] as const) {
      const start = line.indexOf(needle);
      const ctx = classifyContext(line, start, start + needle.length, kind, "content");
      expect(ctx.role, `expected url-host for ${line}`).toBe("url-host");
      expect(ctx.isReferenceLike, `expected referenceLike for ${line}`).toBe(true);
    }

    // 3. npm semver package specs must NOT classify as email; real emails MUST
    for (const spec of [
      '"acme-cloud@1.2.3"',
      '"acme-cloud@0.0.39-nightly.20260905.1286"',
      '"acme-cloud@v2.1.0-alpha.next"',
    ]) {
      const start = spec.indexOf("acme-cloud");
      const ctx = classifyContext(spec, start, start + "acme-cloud".length, "code", "content");
      expect(ctx.role, `expected non-email for ${spec}`).not.toBe("email");
    }
    const emailLine = 'const contact = "team@acme-cloud.com";';
    const eStart = emailLine.indexOf("acme-cloud");
    expect(
      classifyContext(emailLine, eStart, eStart + "acme-cloud".length, "code", "content").role,
    ).toBe("email");

    // 4. Reverse-DNS bundle IDs classify with bundle-id: normalizedPattern (not url-host),
    //    including flavor-suffixed 4-segment IDs like `dev.owner.brand.dev` and `io.owner.brand.dev`
    for (const [line, kind] of [
      ['"appId": "com.owner.acme-cloud"', "config"],
      ['const id = "dev.owner.acme-cloud";', "code"],
      ['const id = "dev.owner.acme-cloud.dev";', "code"],
      ['const id = "io.owner.acme-cloud.dev";', "code"],
      ['const id = "app.owner.acme-cloud.app";', "code"],
      ['appId: "app.owner.acme-cloud.dev",', "code"],
      ['const id = "com.acme-cloud.desktop";', "code"],
      ["<string>org.owner.acme-cloud</string>", "markup"],
    ] as const) {
      const start = line.indexOf("acme-cloud");
      const ctx = classifyContext(line, start, start + "acme-cloud".length, kind, "content");
      expect(ctx.role, `expected non-url-host for ${line}`).not.toBe("url-host");
      expect(ctx.normalizedPattern, `expected bundle-id: for ${line}`).toMatch(/^bundle-id:/);
    }

    // 5. Normal subdomains like `dev.acme-cloud.com`, `dev.acme-cloud.dev` (3-seg), and `https://dev.owner.acme-cloud.dev` remain url-host
    for (const [line, kind] of [
      ['const host = "dev.acme-cloud.com";', "code"],
      ['const host = "dev.acme-cloud.dev";', "code"],
      ['const url = "https://dev.owner.acme-cloud.dev";', "code"],
    ] as const) {
      const start = line.indexOf("acme-cloud");
      const ctx = classifyContext(line, start, start + "acme-cloud".length, kind, "content");
      expect(ctx.role, `expected url-host for ${line}`).toBe("url-host");
      expect(ctx.isReferenceLike).toBe(true);
    }

    // 6. Trailing sentence punctuation on URLs, emails, and domains is stripped before normalization
    const urlDot =
      "Visit https://acme-cloud.example.com. For help email team@acme-cloud.example.com.";
    const uStart = urlDot.indexOf("acme-cloud");
    const uCtx = classifyContext(
      urlDot,
      uStart,
      uStart + "acme-cloud".length,
      "markdown",
      "content",
    );
    expect(uCtx.role).toBe("url-host");
    expect(uCtx.normalizedPattern).toBe("https://acme-cloud.example.com");

    const emStart = urlDot.indexOf("acme-cloud", uStart + 1);
    const emCtx = classifyContext(
      urlDot,
      emStart,
      emStart + "acme-cloud".length,
      "markdown",
      "content",
    );
    expect(emCtx.role).toBe("email");
    expect(emCtx.normalizedPattern).toBe("email:team@acme-cloud.example.com");

    // 7. Custom protocol schemes classify as url-scheme:<scheme>:// while unrelated https:// URLs on prose lines do not
    const schemeLine = 'const link = "acme-cloud://open/settings";';
    const scStart = schemeLine.indexOf("acme-cloud");
    const scCtx = classifyContext(
      schemeLine,
      scStart,
      scStart + "acme-cloud".length,
      "code",
      "content",
    );
    expect(scCtx.normalizedPattern).toBe("url-scheme:acme-cloud://");
    expect(scCtx.isReferenceLike).toBe(false);

    const proseWithHttps = "Welcome to Acme Cloud — see https://github.com/org/repo for docs.";
    const pStart = proseWithHttps.indexOf("Acme Cloud");
    const pCtx = classifyContext(
      proseWithHttps,
      pStart,
      pStart + "Acme Cloud".length,
      "markdown",
      "content",
    );
    expect(pCtx.role).toBe("prose");
    expect(pCtx.normalizedPattern).toBe("prose:Acme Cloud");

    // 8. ANSI CSI escapes and quoted \n/\r/\t escapes act as left word boundaries; \\n and Windows paths do not
    const matcher = compileMatcher(normalizeBrandSpec({ name: "AcmeCloud" }));
    const ansiSource = 'const label = "\\x1b[1;36macmecloud\\x1b[0m";';
    expect(matchText(ansiSource, matcher).map((m) => m.text)).toEqual(["acmecloud"]);

    const rawEscSource = `const label = "\x1b[1;36macmecloud\x1b[0m";`;
    expect(matchText(rawEscSource, matcher).map((m) => m.text)).toEqual(["acmecloud"]);

    const newlineSource = 'const md = "---\\nacmecloud-memory: true\\t\\racmecloud";';
    expect(matchText(newlineSource, matcher).map((m) => m.text)).toEqual([
      "acmecloud",
      "acmecloud",
    ]);

    // Double-escaped \\n and unquoted Windows paths must NOT split mid-word identifiers
    expect(matchText('const win = "C:\\\\nacmecloud";', matcher)).toEqual([]);
    expect(matchText("C:\\nacmecloud\\file.txt", matcher)).toEqual([]);
    expect(matchText('const word = "nacmecloud";', matcher)).toEqual([]);
  });

  it("adjusts English indefinite articles (a <-> an) across phonetic onset switches with exact round-trip", () => {
    // Phonetic onset helper
    expect(indefiniteArticleFor("Silver Peak")).toBe("a");
    expect(indefiniteArticleFor("Orbit")).toBe("an");
    expect(indefiniteArticleFor("Union")).toBe("a");
    expect(indefiniteArticleFor("Hourglass")).toBe("an");
    expect(indefiniteArticleFor("HTML")).toBe("an");
    expect(indefiniteArticleFor("MCP")).toBe("an");
    expect(indefiniteArticleFor("URL")).toBe("a");
    expect(indefiniteArticleFor("UI")).toBe("a");
    expect(indefiniteArticleFor("SILVER")).toBe("a");
    expect(indefiniteArticleFor("ORBIT")).toBe("an");
    expect(indefiniteArticleFor("@silverpeak/core")).toBeNull();

    const prose = [
      "Launch a Silver Peak workspace.",
      "A Silver Peak CLI with a `Silver Peak` plugin.",
      "A SILVER PEAK SERVER is running.",
      "Keep pre-existing mismatch untouched: an Silver Peak note.",
      "Do not touch hyphenated compounds: foo-a Silver Peak bar.",
    ].join("\n");

    const forward = rewriteText(prose, {
      from: { name: "Silver Peak" },
      to: { name: "Orbit" },
      fileKind: "markdown",
    });

    expect(forward.output).toBe(
      [
        "Launch an Orbit workspace.",
        "An Orbit CLI with an `Orbit` plugin.",
        "AN ORBIT SERVER is running.",
        "Keep pre-existing mismatch untouched: an Orbit note.",
        "Do not touch hyphenated compounds: foo-a Orbit bar.",
      ].join("\n"),
    );

    // Idempotence (I1)
    expect(
      checkTextIdempotence(prose, {
        from: { name: "Silver Peak" },
        to: { name: "Orbit" },
        fileKind: "markdown",
      }).ok,
    ).toBe(true);

    // Exact round-trip (I2) on grammatically aligned sentences
    const cleanProse = [
      "Launch a Silver Peak workspace.",
      "A Silver Peak CLI with a `Silver Peak` plugin.",
      "A SILVER PEAK SERVER is running.",
    ].join("\n");
    const fwdClean = rewriteText(cleanProse, {
      from: { name: "Silver Peak" },
      to: { name: "Amber Orbit" },
      fileKind: "markdown",
    });
    expect(fwdClean.output).toBe(
      [
        "Launch an Amber Orbit workspace.",
        "An Amber Orbit CLI with an `Amber Orbit` plugin.",
        "AN AMBER ORBIT SERVER is running.",
      ].join("\n"),
    );
    const backClean = rewriteText(fwdClean.output, {
      from: { name: "Amber Orbit" },
      to: { name: "Silver Peak" },
      fileKind: "markdown",
    });
    expect(backClean.output).toBe(cleanProse);

    // Also works in code comments and string literals, but never corrupts identifiers
    const code = [
      "// Start a Silver Peak daemon",
      'const msg = "Install a Silver Peak plugin";',
      "const a = SilverPeak;",
    ].join("\n");
    const codeFwd = rewriteText(code, {
      from: { name: "Silver Peak" },
      to: { name: "Orbit" },
      fileKind: "code",
    });
    expect(codeFwd.output).toBe(
      [
        "// Start an Orbit daemon",
        'const msg = "Install an Orbit plugin";',
        "const a = Orbit;",
      ].join("\n"),
    );
  });
});
