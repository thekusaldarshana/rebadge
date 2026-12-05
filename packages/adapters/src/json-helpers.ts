/**
 * Shared formatting-preserving JSONC & YAML edit helpers for @rebadge/adapters (P4.01, ADR-0008).
 * Never imports node:fs — operates strictly on in-memory strings and FileSystem ports.
 */
import { findNodeAtLocation, parseTree, type Node as JsonNode } from "jsonc-parser";
import {
  applyTextEdits,
  compileMatcher,
  computeReplacement,
  matchText,
  type BrandSpec,
  type SurfaceId,
} from "@rebadge/core";
import type { AdapterStructuredEdit } from "@rebadge/engine";

export function lineNumberAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

export function lineSnippetAt(text: string, offset: number): string {
  let start = offset;
  while (start > 0 && text.charCodeAt(start - 1) !== 10) start--;
  let end = offset;
  while (end < text.length && text.charCodeAt(end) !== 10 && text.charCodeAt(end) !== 13) end++;
  const line = text.slice(start, end).trim();
  return line.length <= 160 ? line : `${line.slice(0, 157)}...`;
}

/**
 * Rewrite string value inside a JSONC string node (between quotes) using @rebadge/core matcher.
 */
export function buildJsonStringNodeEdit(params: {
  readonly node: JsonNode;
  readonly content: string;
  readonly from: BrandSpec;
  readonly to: BrandSpec;
  readonly surface: SurfaceId;
  readonly structuredPath: string;
  readonly action?: "rewrite" | "protect" | "review";
  readonly reason?: string;
}): AdapterStructuredEdit | null {
  const { node, content, from, to, surface, structuredPath } = params;
  if (node.type !== "string" || typeof node.value !== "string") return null;

  // Inner string span (excluding surrounding double quotes)
  const innerStart = node.offset + 1;
  const innerEnd = node.offset + node.length - 1;
  if (innerEnd <= innerStart) return null;

  const rawInner = content.slice(innerStart, innerEnd);
  const matcher = compileMatcher(from);
  const matches = matchText(rawInner, matcher);
  if (matches.length === 0) return null;

  const edits = matches.map((m) => ({
    start: m.charStart,
    end: m.charEnd,
    replacement: computeReplacement(m, to).replacement,
  }));
  const replacement = applyTextEdits(rawInner, edits);

  return {
    start: innerStart,
    end: innerEnd,
    matchedText: rawInner,
    replacement: params.action === "protect" ? rawInner : replacement,
    surface,
    structuredPath,
    ...(params.action !== undefined ? { action: params.action } : {}),
    ...(params.reason !== undefined ? { reason: params.reason } : {}),
  };
}

/**
 * Find a JSONC node by path and emit a structured edit if it matches the old brand.
 */
export function editJsonPathIfMatched(params: {
  readonly root: JsonNode;
  readonly path: readonly (string | number)[];
  readonly content: string;
  readonly from: BrandSpec;
  readonly to: BrandSpec;
  readonly surface: SurfaceId;
  readonly action?: "rewrite" | "protect" | "review";
  readonly reason?: string;
}): AdapterStructuredEdit | null {
  const node = findNodeAtLocation(params.root, [...params.path]);
  if (!node) return null;
  return buildJsonStringNodeEdit({
    node,
    content: params.content,
    from: params.from,
    to: params.to,
    surface: params.surface,
    structuredPath: params.path.join("."),
    ...(params.action !== undefined ? { action: params.action } : {}),
    ...(params.reason !== undefined ? { reason: params.reason } : {}),
  });
}

export function parseJsoncTree(content: string): JsonNode | undefined {
  return parseTree(content);
}
