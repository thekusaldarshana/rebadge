/**
 * Occurrence, Decision, Provenance, and Surface domain types with stable hash IDs (P1.05).
 */
import { shortHash } from "./hash.js";
import type { RawMatch } from "./matcher.js";
import type { StyleId } from "./name.js";

export type LocationKind = "content" | "path";

export type FileKind =
  | "code"
  | "markup"
  | "config"
  | "markdown"
  | "shell"
  | "text"
  | "binary"
  | "lockfile"
  | "generated"
  | "unknown";

export type ContextRole =
  | "identifier"
  | "string-literal"
  | "comment"
  | "prose"
  | "url-host"
  | "url-path"
  | "email"
  | "package-spec"
  | "path-segment"
  | "key"
  | "value"
  | "import-specifier"
  | "unknown";

export type SurfaceId = string;

export type DecisionAction = "rewrite" | "protect" | "review";

export type ProvenanceKind =
  | "policy-rule"
  | "preset"
  | "user-decision"
  | "agent-decision"
  | "adapter"
  | "default";

export interface Provenance {
  readonly kind: ProvenanceKind;
  readonly ref: string;
}

export interface Decision {
  readonly action: DecisionAction;
  readonly source: Provenance;
  readonly reason?: string;
}

export interface OccurrenceLocation {
  readonly kind: LocationKind;
  readonly file: string;
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly charStart: number;
  readonly charEnd: number;
  readonly line: number;
  readonly column: number;
}

export interface OccurrenceMatched {
  readonly text: string;
  readonly style: StyleId;
  readonly nameRef: string;
  readonly extraKey?: string;
  readonly replacement: string;
}

export interface OccurrenceContext {
  readonly fileKind: FileKind;
  readonly role: ContextRole;
  readonly isReferenceLike: boolean;
  readonly snippet: string;
  readonly lineText: string;
  readonly normalizedPattern: string;
  readonly structuredPath?: string;
}

export interface Occurrence {
  readonly id: string;
  readonly where: OccurrenceLocation;
  readonly matched: OccurrenceMatched;
  readonly context: OccurrenceContext;
  readonly surface: SurfaceId;
  readonly decision?: Decision;
  readonly clusterId?: string;
}

/**
 * Compute deterministic, content-anchored occurrence ID.
 */
export function computeOccurrenceId(
  kind: LocationKind,
  file: string,
  byteStart: number,
  matchedText: string,
): string {
  const normFile = file.replaceAll("\\", "/");
  return `occ_${shortHash(`${kind}\0${normFile}\0${byteStart}\0${matchedText}`, 12)}`;
}

/**
 * Build an Occurrence from a RawMatch plus classification and replacement metadata.
 */
export function createOccurrence(params: {
  readonly kind: LocationKind;
  readonly file: string;
  readonly match: RawMatch;
  readonly replacement: string;
  readonly context: OccurrenceContext;
  readonly surface: SurfaceId;
  readonly decision?: Decision;
}): Occurrence {
  const normFile = params.file.replaceAll("\\", "/");
  const id = computeOccurrenceId(params.kind, normFile, params.match.byteStart, params.match.text);
  return {
    id,
    where: {
      kind: params.kind,
      file: normFile,
      byteStart: params.match.byteStart,
      byteEnd: params.match.byteEnd,
      charStart: params.match.charStart,
      charEnd: params.match.charEnd,
      line: params.match.line,
      column: params.match.column,
    },
    matched: {
      text: params.match.text,
      style: params.match.style,
      nameRef: params.match.nameRef,
      ...(params.match.extraKey !== undefined ? { extraKey: params.match.extraKey } : {}),
      replacement: params.replacement,
    },
    context: params.context,
    surface: params.surface,
    ...(params.decision !== undefined ? { decision: params.decision } : {}),
  };
}
