/**
 * Name model and surface form generation (P1.02, plans/03-domain-model.md).
 * Models a brand as an ordered word sequence + optional overrides (`display`, `joined`, `extras`)
 * plus many-to-one `aliases`.
 */
import { RebadgeError } from "./errors.js";
import { splitIdentifier, toLowerStable, toTitleWord, toUpperStable } from "./tokenizer.js";

export type StyleId =
  | "display"
  | "display-title"
  | "display-lower"
  | "display-upper"
  | "pascal"
  | "camel"
  | "kebab"
  | "train"
  | "snake"
  | "title-snake"
  | "screaming"
  | "screaming-kebab"
  | "joined-lower"
  | "joined-upper"
  | "dotted"
  | "title-dotted"
  | "path"
  | "title-path"
  | "scope"
  | "extra";

export type JoinedPolicy = "word-boundary" | "explicit-only";

export interface NameInput {
  readonly words: readonly string[];
  readonly display?: string;
  readonly joined?: string;
  readonly extras?: Readonly<Record<string, string>>;
}

export interface Name {
  readonly words: readonly string[];
  readonly display: string;
  readonly joined: string;
  readonly extras: Readonly<Record<string, string>>;
}

export interface BrandSpecInput {
  readonly name: NameInput | string;
  readonly aliases?: readonly (NameInput | string)[];
  readonly extras?: Readonly<Record<string, string>>;
  readonly joinedPolicy?: JoinedPolicy;
}

export interface BrandSpec {
  readonly name: Name;
  readonly aliases: readonly Name[];
  readonly extras: Readonly<Record<string, string>>;
  readonly joinedPolicy: JoinedPolicy;
}

export interface BrandFormEntry {
  readonly text: string;
  readonly style: StyleId;
  readonly nameRef: string;
  readonly extraKey?: string;
  readonly isSingleWord: boolean;
  readonly priority: number;
}

/**
 * Parse a human display string like "Cloud Forge" or "high-spire" into a validated Name.
 */
export function parseNameString(raw: string): Name {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new RebadgeError({
      code: "E_INVALID_NAME",
      message: "Brand name cannot be empty.",
      remediation: "Provide a non-empty brand name with at least one word.",
    });
  }
  const tokenized = splitIdentifier(trimmed);
  const words = tokenized.words.map((w) => w.lower).filter((w) => w.length > 0);
  if (words.length === 0) {
    throw new RebadgeError({
      code: "E_INVALID_NAME",
      message: `Brand name "${raw}" contains no alphanumeric words.`,
      remediation: "Provide a brand name containing letters or digits.",
    });
  }
  return normalizeName({ words, display: trimmed });
}

/**
 * Validate and normalize a NameInput into a canonical Name.
 */
export function normalizeName(input: NameInput | string): Name {
  if (typeof input === "string") {
    return parseNameString(input);
  }
  if (!Array.isArray(input.words) || input.words.length === 0) {
    throw new RebadgeError({
      code: "E_INVALID_NAME",
      message: "Name.words must be a non-empty array of words.",
      remediation: 'Specify words like ["cloud", "forge"].',
    });
  }

  const normalizedWords: string[] = [];
  for (const rawWord of input.words) {
    const clean = toLowerStable(rawWord.trim());
    if (clean.length === 0) {
      throw new RebadgeError({
        code: "E_INVALID_NAME",
        message: "Name.words cannot contain empty or whitespace-only entries.",
        remediation: "Remove empty entries from Name.words.",
      });
    }
    if (/[\s_\-./@:]/.test(clean)) {
      throw new RebadgeError({
        code: "E_INVALID_NAME",
        message: `Word "${rawWord}" in Name.words contains a separator character.`,
        remediation: "Split multi-word names into separate entries in Name.words.",
      });
    }
    normalizedWords.push(clean);
  }

  const display =
    input.display !== undefined && input.display.trim().length > 0
      ? input.display.trim().normalize("NFC")
      : normalizedWords.map((w) => toTitleWord(w)).join(" ");

  const joined =
    input.joined !== undefined && input.joined.trim().length > 0
      ? toLowerStable(input.joined.trim())
      : normalizedWords.join("");

  const extras: Record<string, string> = {};
  if (input.extras) {
    for (const [key, val] of Object.entries(input.extras)) {
      const trimmedVal = val.trim().normalize("NFC");
      if (trimmedVal.length > 0) {
        extras[key] = trimmedVal;
      }
    }
  }

  return {
    words: normalizedWords,
    display,
    joined,
    extras,
  };
}

/**
 * Normalize a BrandSpecInput into a validated BrandSpec.
 */
export function normalizeBrandSpec(input: BrandSpecInput): BrandSpec {
  const primary = normalizeName(input.name);
  const aliases: Name[] = [];
  const seenKeys = new Set<string>([primary.words.join(" ")]);

  for (const rawAlias of input.aliases ?? []) {
    const alias = normalizeName(rawAlias);
    const key = alias.words.join(" ");
    if (seenKeys.has(key)) {
      throw new RebadgeError({
        code: "E_DUPLICATE_ALIAS",
        message: `Duplicate brand alias "${alias.display}" matches primary name or an earlier alias.`,
        remediation: "Remove duplicate entries from brand aliases.",
      });
    }
    seenKeys.add(key);
    aliases.push(alias);
  }

  const mergedExtras: Record<string, string> = { ...primary.extras };
  if (input.extras) {
    for (const [k, v] of Object.entries(input.extras)) {
      const trimmed = v.trim().normalize("NFC");
      if (trimmed.length > 0) mergedExtras[k] = trimmed;
    }
  }

  return {
    name: { ...primary, extras: mergedExtras },
    aliases,
    extras: mergedExtras,
    joinedPolicy: input.joinedPolicy ?? "word-boundary",
  };
}

/**
 * Generate the finite set of canonical surface forms for a Name across all styles.
 */
export function generateForms(name: Name): ReadonlyMap<StyleId, string> {
  const words = name.words;
  const first = words[0] ?? "";
  const rest = words.slice(1);
  const titleWords = words.map((w) => toTitleWord(w));
  const map = new Map<StyleId, string>();

  map.set("display", name.display);
  map.set("display-title", titleWords.join(" "));
  map.set("display-lower", words.join(" "));
  map.set("display-upper", words.map((w) => toUpperStable(w)).join(" "));
  map.set("pascal", titleWords.join(""));
  map.set("camel", first + rest.map((w) => toTitleWord(w)).join(""));
  map.set("kebab", words.join("-"));
  map.set("train", titleWords.join("-"));
  map.set("snake", words.join("_"));
  map.set("title-snake", titleWords.join("_"));
  map.set("screaming", words.map((w) => toUpperStable(w)).join("_"));
  map.set("screaming-kebab", words.map((w) => toUpperStable(w)).join("-"));
  map.set("joined-lower", name.joined);
  map.set("joined-upper", toUpperStable(name.joined));
  map.set("dotted", words.join("."));
  map.set("title-dotted", titleWords.join("."));
  map.set("path", words.join("/"));
  map.set("title-path", titleWords.join("/"));
  map.set("scope", name.extras["scope"] ?? `@${name.joined}`);

  return map;
}

const STYLE_PRIORITY: readonly StyleId[] = [
  "scope",
  "kebab",
  "screaming-kebab",
  "snake",
  "screaming",
  "dotted",
  "path",
  "pascal",
  "train",
  "title-snake",
  "title-dotted",
  "title-path",
  "camel",
  "joined-upper",
  "joined-lower",
  "display",
  "display-title",
  "display-upper",
  "display-lower",
];

/**
 * Generate all searchable surface forms for a BrandSpec (primary + aliases + extras).
 * Deduplicates identical strings deterministically by canonical priority.
 */
export function generateBrandForms(brand: BrandSpec): readonly BrandFormEntry[] {
  const byText = new Map<string, BrandFormEntry>();

  const addEntry = (entry: BrandFormEntry): void => {
    const existing = byText.get(entry.text);
    if (!existing || entry.priority > existing.priority) {
      byText.set(entry.text, entry);
    }
  };

  // Extras get high priority (e.g. reverseDns, custom scope)
  for (const [key, value] of Object.entries(brand.extras)) {
    if (value.length === 0) continue;
    addEntry({
      text: value,
      style: key === "scope" ? "scope" : "extra",
      nameRef: `extra:${key}`,
      extraKey: key,
      isSingleWord: false,
      priority: 1000,
    });
  }

  const allNames: { ref: string; name: Name; basePriority: number }[] = [
    { ref: "primary", name: brand.name, basePriority: 500 },
    ...brand.aliases.map((alias, idx) => ({
      ref: `alias:${idx}:${alias.joined}`,
      name: alias,
      basePriority: 300 - idx,
    })),
  ];

  for (const item of allNames) {
    const forms = generateForms(item.name);
    const isSingleWord = item.name.words.length === 1;
    for (let sIdx = 0; sIdx < STYLE_PRIORITY.length; sIdx++) {
      const style = STYLE_PRIORITY[sIdx];
      if (!style) continue;
      if (
        brand.joinedPolicy === "explicit-only" &&
        (style === "joined-lower" || style === "joined-upper") &&
        item.name.words.length > 1
      ) {
        continue;
      }
      const text = forms.get(style);
      if (!text || text.length === 0) continue;
      addEntry({
        text,
        style,
        nameRef: item.ref,
        isSingleWord,
        priority: item.basePriority + (STYLE_PRIORITY.length - sIdx),
      });
    }
  }

  return [...byText.values()].sort((a, b) =>
    a.text < b.text ? -1 : a.text > b.text ? 1 : b.priority - a.priority,
  );
}
