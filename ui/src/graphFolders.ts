/** Build Cytoscape compound folder nodes from POSIX-relative file paths (graph node ids). */

import type { ElementDefinition } from "cytoscape";

export const DIR_COMPOUND_PREFIX = "dir:";

export type GraphNodeLite = {
  id: string;
  type: string;
  parent_file?: string;
};

export function posixDirname(pathPosix: string): string {
  const p = pathPosix.replaceAll("\\", "/");
  const i = p.lastIndexOf("/");
  if (i <= -1) return "";
  if (i === 0) return ""; // leading slash -> treat as root bucket (no parent compound)
  return p.slice(0, i);
}

/** Prefix chain dirs for a leaf directory, e.g. "src/a" → ["src", "src/a"]. Empty path → [] */
export function dirPathPrefixes(leafDirPosix: string): string[] {
  const parts = leafDirPosix.replaceAll("\\", "/").trim().split("/").filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i <= parts.length; i++) {
    out.push(parts.slice(0, i).join("/"));
  }
  return out;
}

/** Directory path (POSIX, no trailing slash) for grouping this graph node inside a compound. */
export function leafContainingDir(n: GraphNodeLite): string {
  if (n.type === "file") {
    return posixDirname(n.id);
  }
  const pf = n.parent_file?.replaceAll("\\", "/") ?? "";
  return posixDirname(pf.length > 0 ? pf : n.id);
}

export function folderCompoundId(dirPath: string): string {
  return `${DIR_COMPOUND_PREFIX}${dirPath}`;
}

/** All compound ids from root to dirname, e.g. src/project_map → dir:src, dir:src/project_map */
export function dirChainCompoundIds(dirnamePath: string): string[] {
  if (!dirnamePath) return [];
  const parts = dirnamePath.split("/").filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i <= parts.length; i++) {
    out.push(folderCompoundId(parts.slice(0, i).join("/")));
  }
  return out;
}

function parentCompoundId(dirnamePath: string): string | undefined {
  const parentDir = posixDirname(dirnamePath);
  if (!parentDir) return undefined;
  return folderCompoundId(parentDir);
}

function labelForCompound(dirnamePath: string): string {
  const parts = dirnamePath.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? dirnamePath;
}

/** Every directory prefix implied by nesting files/symbols under dir paths. */
export function collectNeededDirPrefixes(graphNodes: GraphNodeLite[]): string[] {
  const need = new Set<string>();
  for (const n of graphNodes) {
    const leafDir = leafContainingDir(n);
    if (!leafDir) continue;
    const parts = leafDir.split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) {
      need.add(parts.slice(0, i).join("/"));
    }
  }
  const sorted = [...need].sort((a, b) => {
    const da = a.split("/").length;
    const db = b.split("/").length;
    if (da !== db) return da - db;
    return a.localeCompare(b);
  });
  return sorted;
}

/** Cytoscape folder compound definitions (roots first / parents before children via sort). */
export function buildFolderElements(graphNodes: GraphNodeLite[]): ElementDefinition[] {
  const defs: ElementDefinition[] = [];
  for (const d of collectNeededDirPrefixes(graphNodes)) {
    defs.push({
      data: {
        id: folderCompoundId(d),
        label: labelForCompound(d),
        type: "folder",
        dir_path: d,
        parent: parentCompoundId(d),
      },
      classes: "folderCompound",
    });
  }
  return defs;
}

/** Parent compound id for a leaf (`dir:...`) or undefined if file lives at repo root. */
export function parentFolderCompoundIdForLeaf(n: GraphNodeLite): string | undefined {
  const d = leafContainingDir(n);
  if (!d) return undefined;
  return folderCompoundId(d);
}

/** Prefix chain for dirname (for highlighting ancestors). */
export function ancestorFolderIdsForLeafParent(leafParentId: string | undefined): Set<string> {
  const set = new Set<string>();
  if (!leafParentId?.startsWith(DIR_COMPOUND_PREFIX)) return set;
  const rel = leafParentId.slice(DIR_COMPOUND_PREFIX.length);
  for (const cid of dirChainCompoundIds(rel)) {
    set.add(cid);
  }
  return set;
}
