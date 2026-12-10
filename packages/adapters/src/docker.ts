/**
 * Docker & docker-compose adapter (P4.06):
 * Handles Dockerfile labels/ARG/ENV/stage names and docker-compose service/container/image names.
 * External registry image paths (e.g. ghcr.io/org/image) are routed to `review` so upstream pulls aren't broken silently.
 */
import { isMap, isPair, isScalar, parseDocument } from "yaml";
import { applyTextEdits, compileMatcher, computeReplacement, matchText } from "@rebadge/core";
import {
  type AdapterDetection,
  type AdapterEditContext,
  type AdapterFileRole,
  type AdapterHook,
  type AdapterStructuredEdit,
  type FileSystem,
} from "@rebadge/engine";

function isDockerfile(p: string): boolean {
  const base = p.slice(p.lastIndexOf("/") + 1);
  return base === "Dockerfile" || base.startsWith("Dockerfile.") || base.endsWith(".Dockerfile");
}

function isComposeFile(p: string): boolean {
  const base = p.slice(p.lastIndexOf("/") + 1).toLowerCase();
  return (
    base === "docker-compose.yml" ||
    base === "docker-compose.yaml" ||
    base === "compose.yml" ||
    base === "compose.yaml" ||
    (base.startsWith("docker-compose.") && (base.endsWith(".yml") || base.endsWith(".yaml")))
  );
}

function isRegistryImagePath(value: string): boolean {
  const firstSegment = value.split("/")[0] ?? "";
  return firstSegment.includes(".") || firstSegment.includes(":") || value.includes("/");
}

function isVendoredOrHidden(p: string): boolean {
  const first = p.split("/")[0] ?? "";
  if (first.startsWith(".") && first !== ".github") return true;
  return (
    p.startsWith("vendor/") ||
    p.startsWith("third_party/") ||
    p.includes("/vendor/") ||
    p.includes("/third_party/")
  );
}

export const dockerAdapter: AdapterHook = {
  id: "docker",

  async detect(_vfs: FileSystem, files: readonly string[]): Promise<AdapterDetection | null> {
    const evidence = files
      .filter((f) => isDockerfile(f) || isComposeFile(f))
      .sort((a, b) => {
        const av = isVendoredOrHidden(a) ? 1 : 0;
        const bv = isVendoredOrHidden(b) ? 1 : 0;
        if (av !== bv) return av - bv;
        const ad = a.split("/").length;
        const bd = b.split("/").length;
        if (ad !== bd) return ad - bd;
        return a < b ? -1 : a > b ? 1 : 0;
      });
    if (evidence.length === 0) return null;
    return {
      adapterId: "docker",
      confidence: 0.95,
      evidence: evidence.slice(0, 10),
      suggestedPresets: ["docker"],
    };
  },

  async roles(_vfs: FileSystem, files: readonly string[]): Promise<readonly AdapterFileRole[]> {
    const out: AdapterFileRole[] = [];
    for (const f of files) {
      if (isDockerfile(f)) out.push({ path: f, role: "dockerfile", adapterId: "docker" });
      else if (isComposeFile(f)) out.push({ path: f, role: "docker-compose", adapterId: "docker" });
    }
    return out;
  },

  async structuredEdits(ctx: AdapterEditContext): Promise<readonly AdapterStructuredEdit[]> {
    if (ctx.role !== "docker-compose") return [];

    const doc = parseDocument(ctx.content, { keepSourceTokens: true });
    if (!doc.contents || !isMap(doc.contents)) return [];

    const matcher = compileMatcher(ctx.from);
    const edits: AdapterStructuredEdit[] = [];

    const emitScalarEdit = (
      range: readonly [number, number, number] | null | undefined,
      rawVal: string,
      surface: "identifier" | "url-external",
      structuredPath: string,
      action: "rewrite" | "review",
      reason: string,
    ): void => {
      if (!range) return;
      const [start, valueEnd] = range;
      const slice = ctx.content.slice(start, valueEnd);
      const matches = matchText(slice, matcher);
      if (matches.length === 0) return;

      const textEdits = matches.map((m) => ({
        start: m.charStart,
        end: m.charEnd,
        replacement: computeReplacement(m, ctx.to).replacement,
      }));
      const replacement = applyTextEdits(slice, textEdits);

      edits.push({
        start,
        end: valueEnd,
        matchedText: rawVal,
        replacement,
        surface,
        structuredPath,
        action,
        reason,
      });
    };

    for (const topPair of doc.contents.items) {
      if (!isPair(topPair) || !isScalar(topPair.key)) continue;
      if (String(topPair.key.value) !== "services" || !isMap(topPair.value)) continue;

      for (const svcPair of topPair.value.items) {
        if (!isPair(svcPair) || !isScalar(svcPair.key)) continue;
        const svcName = String(svcPair.key.value);

        // Service name key -> rewrite
        emitScalarEdit(
          svcPair.key.range,
          svcName,
          "identifier",
          `services.${svcName}`,
          "rewrite",
          "Docker Compose service name",
        );

        if (!isMap(svcPair.value)) continue;
        for (const propPair of svcPair.value.items) {
          if (!isPair(propPair) || !isScalar(propPair.key) || !isScalar(propPair.value)) continue;
          const propKey = String(propPair.key.value);
          const propVal = String(propPair.value.value ?? "");

          if (propKey === "image") {
            const isExternal = isRegistryImagePath(propVal);
            emitScalarEdit(
              propPair.value.range,
              propVal,
              isExternal ? "url-external" : "identifier",
              `services.${svcName}.image`,
              isExternal ? "review" : "rewrite",
              isExternal
                ? "External container registry image path — confirm ownership before changing"
                : "Local Docker Compose image name",
            );
          } else if (propKey === "container_name" || propKey === "hostname") {
            emitScalarEdit(
              propPair.value.range,
              propVal,
              "identifier",
              `services.${svcName}.${propKey}`,
              "rewrite",
              `Docker Compose ${propKey}`,
            );
          }
        }
      }
    }

    return edits;
  },

  surfaceHint(occ, role) {
    if (role !== "dockerfile") return undefined;
    const line = occ.context.lineText.trim();
    if (/^FROM\s+/i.test(line)) {
      return "url-external";
    }
    return undefined;
  },
};
