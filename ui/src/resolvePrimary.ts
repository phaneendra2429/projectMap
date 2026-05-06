import type { GNodeLike, MetadataPayloadLite } from "./types";

/** Pick the best onboarding start file node id present in graph. */

export type GraphLite = {
  nodes: GNodeLike[];
  edges: { from: string; to: string; kind: string }[];
};

export function resolvePrimaryStart(graph: GraphLite | null, meta: MetadataPayloadLite | null): string | null {
  if (!graph?.nodes?.length) return null;
  const fileIds = new Set(graph.nodes.filter((n) => n.type === "file").map((n) => n.id));
  if (fileIds.size === 0) return null;

  if (meta?.primary_entry && fileIds.has(meta.primary_entry)) return meta.primary_entry;

  for (const row of meta?.python_execution?.console_scripts ?? []) {
    const rf = row.resolved_file;
    if (rf && fileIds.has(rf)) return rf;
  }

  for (const ep of meta?.entry_points ?? []) {
    if (fileIds.has(ep)) return ep;
  }

  const counts = new Map<string, number>();
  for (const id of fileIds) counts.set(id, 0);
  for (const e of graph.edges) {
    if (e.kind !== "import") continue;
    const t = e.to;
    if (fileIds.has(t)) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestC = -1;
  for (const [id, c] of counts) {
    if (c > bestC) {
      bestC = c;
      best = id;
    }
  }
  if (bestC > 0) return best;

  return [...fileIds].sort()[0] ?? null;
}
