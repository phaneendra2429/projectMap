import type { Core } from "cytoscape";

import { DIR_COMPOUND_PREFIX, collectNeededDirPrefixes, dirChainCompoundIds, dirPathPrefixes, folderCompoundId, posixDirname } from "./graphFolders";
import type { GraphNodeLite } from "./graphFolders";

export type GraphEdgeLite = { from: string; to: string; kind: string };

export type GraphPayloadLite = { nodes: GraphNodeLite[]; edges: GraphEdgeLite[] };

function norm(p: string): string {
  return p.replaceAll("\\", "/");
}

export function stripHashFromFileKey(idOrPath: string): string {
  const i = idOrPath.indexOf("#");
  return i >= 0 ? idOrPath.slice(0, i) : idOrPath;
}

export function payloadNodeById(nodes: GraphNodeLite[], id: string): GraphNodeLite | undefined {
  return nodes.find((n) => n.id === id);
}

export function leafDirFromPayloadNode(n: GraphNodeLite): string {
  if (n.type === "file") {
    return posixDirname(norm(n.id));
  }
  const pf = stripHashFromFileKey(norm(n.parent_file ?? ""));
  const base = pf.length > 0 ? pf : stripHashFromFileKey(norm(n.id));
  return posixDirname(base);
}

export function stemPathForPayloadNode(n: GraphNodeLite): string {
  if (n.type === "file") return norm(n.id);
  const pf = norm(n.parent_file ?? "");
  if (pf.length) return stripHashFromFileKey(pf);
  return stripHashFromFileKey(norm(n.id));
}

/** File path key used for import adjacency (POSIX). */
export function fileKeyForSelection(selectedId: string, nodes: GraphNodeLite[]): string | null {
  const n = payloadNodeById(nodes, selectedId);
  if (!n) return null;
  if (n.type === "file") return norm(n.id);
  if (n.parent_file) return stripHashFromFileKey(norm(n.parent_file));
  return null;
}

function nodeUnderFolderPath(n: GraphNodeLite, fp: string): boolean {
  if (!fp) return true;
  const stem = stemPathForPayloadNode(n);
  return stem === fp || stem.startsWith(`${fp}/`);
}

function allDirPaths(graphNodes: GraphNodeLite[]): string[] {
  return collectNeededDirPrefixes(graphNodes);
}

function folderIdsUnderPath(fp: string, dirPaths: string[]): string[] {
  const out: string[] = [];
  for (const d of dirPaths) {
    if (d === fp || d.startsWith(`${fp}/`)) {
      out.push(folderCompoundId(d));
    }
  }
  return out;
}

export function buildFocusKeepIds(
  selectedId: string | null,
  graph: GraphPayloadLite,
  depsMap: Map<string, string[]>,
  dentsMap: Map<string, string[]>,
): Set<string> | null {
  if (!selectedId) return null;

  const dirPaths = allDirPaths(graph.nodes);

  if (selectedId.startsWith(DIR_COMPOUND_PREFIX)) {
    const fp = selectedId.slice(DIR_COMPOUND_PREFIX.length);
    const keep = new Set<string>();
    for (const cid of folderIdsUnderPath(fp, dirPaths)) keep.add(cid);
    for (const n of graph.nodes) {
      if (nodeUnderFolderPath(n, fp)) keep.add(n.id);
    }
    return keep;
  }

  const self = payloadNodeById(graph.nodes, selectedId);
  if (!self) return null;

  const keep = new Set<string>();
  keep.add(selectedId);

  const fk = fileKeyForSelection(selectedId, graph.nodes);
  if (fk) {
    for (const t of depsMap.get(fk) ?? []) keep.add(t);
    for (const s of dentsMap.get(fk) ?? []) keep.add(s);
  }

  if (self.type !== "file" && self.parent_file) {
    const parentFile = stripHashFromFileKey(norm(self.parent_file));
    keep.add(parentFile);
    for (const t of depsMap.get(parentFile) ?? []) keep.add(t);
    for (const s of dentsMap.get(parentFile) ?? []) keep.add(s);
  }

  const withFolders = new Set(keep);
  for (const nid of keep) {
    const n = payloadNodeById(graph.nodes, nid);
    if (!n) continue;
    if (n.type === "file" || n.type === "function" || n.type === "class") {
      const ld = leafDirFromPayloadNode(n);
      for (const d of dirChainCompoundIds(ld)) {
        withFolders.add(folderCompoundId(d));
      }
    }
  }
  return withFolders;
}

/** Union base focus set with every file/symbol under expanded directory paths (POSIX). */
export function mergeFocusKeepWithExpandedSubtrees(
  base: Set<string>,
  graph: GraphPayloadLite,
  expandedDirsSorted: readonly string[],
): Set<string> {
  const out = new Set(base);
  for (const d of expandedDirsSorted) {
    if (!d) continue;
    for (const n of graph.nodes) {
      if (n.type !== "file" && n.type !== "function" && n.type !== "class") continue;
      const stem = stemPathForPayloadNode(n);
      if (stem === d || stem.startsWith(`${d}/`)) {
        out.add(n.id());
        const ld = leafDirFromPayloadNode(n);
        for (const cid of dirChainCompoundIds(ld)) {
          out.add(folderCompoundId(cid));
        }
      }
    }
  }
  return out;
}

export function collapsedHideLeaf(leafDirNorm: string, expandedDirsSorted: readonly string[]): boolean {
  const expanded = new Set(expandedDirsSorted);
  if (!leafDirNorm) return false;
  for (const prefix of dirPathPrefixes(leafDirNorm)) {
    if (!expanded.has(prefix)) return true;
  }
  return false;
}

export function applyGraphVisibility(cy: Core, opts: {
  graphPayload: GraphPayloadLite;
  expandedDirsSorted: string[];
  focusMode: boolean;
  focusKeepIds: Set<string> | null;
}) {
  const { graphPayload, expandedDirsSorted, focusMode, focusKeepIds } = opts;

  cy.batch(() => {
    cy.nodes().forEach((ele) => {
      const ty = ele.data("type");

      let hideCollapse = false;
      if (ty === "folder") {
        hideCollapse = false;
      } else if (ele.hasClass("graphLeaf")) {
        const nId = ele.id();
        const pn = payloadNodeById(graphPayload.nodes, nId);
        let leafDir = "";
        if (pn) leafDir = leafDirFromPayloadNode(pn).replaceAll("\\", "/");
        else leafDir = posixDirname(norm(nId));
        hideCollapse = collapsedHideLeaf(leafDir, expandedDirsSorted);
      }

      let hideFocus = false;
      if (focusMode && focusKeepIds && focusKeepIds.size) {
        if (ty === "folder") {
          hideFocus = false;
        } else {
          hideFocus = !focusKeepIds.has(ele.id());
        }
      }

      const hide = hideCollapse || hideFocus;

      ele.toggleClass("hidden", !!hide);

      ele.data("_hideCollapse", hideCollapse ? 1 : 0);
      ele.data("_hideFocus", hideFocus ? 1 : 0);
    });

    cy.edges().forEach((e) => {
      const s = e.source();
      const t = e.target();
      const hide = s.hasClass("hidden") || t.hasClass("hidden");
      e.toggleClass("hidden", hide);
    });
  });
}
