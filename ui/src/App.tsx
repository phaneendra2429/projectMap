import type { Core, NodeSingular } from "cytoscape";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  applyGraphVisibility,
  buildFocusKeepIds,
  mergeFocusKeepWithExpandedSubtrees,
  type GraphPayloadLite,
} from "./graphVisibility";
import {
  ancestorFolderIdsForLeafParent,
  DIR_COMPOUND_PREFIX,
  buildFolderElements,
  dirPathPrefixes,
  parentFolderCompoundIdForLeaf,
  posixDirname,
} from "./graphFolders";
import { localGraphBrief, whyDependenciesDepsMatter } from "./onboardingCopy";
import { resolvePrimaryStart } from "./resolvePrimary";

type GNode = {
  id: string;
  type: string;
  label: string;
  parent_file?: string;
};

type GEdge = { from: string; to: string; kind: string };

type GraphPayload = { nodes: GNode[]; edges: GEdge[] };

type ParsedRecord = {
  file: string;
  imports?: string[];
  functions?: string[];
  classes?: string[];
};

type PythonExecutionMeta = {
  console_scripts: { script: string; target: string; resolved_file: string | null }[];
  main_guard_files: string[];
  summary_markdown: string;
};

type MetadataPayload = {
  primary_entry?: string | null;
  start_here_reason?: string | null;
  entry_points?: string[];
  python_execution?: PythonExecutionMeta;
};

function apiBase(): string {
  const v = import.meta.env.VITE_PROJECT_MAP_API;
  if (v && typeof v === "string" && v.length > 0) return v.replace(/\/$/, "");
  return "http://127.0.0.1:8765";
}

function uniqSorted(paths: Iterable<string>): string[] {
  return [...new Set(paths)].sort((a, b) => a.localeCompare(b));
}

function buildHighlightSet(cy: Core, root: NodeSingular): Set<string> {
  const out = new Set<string>();
  const kind = root.data("type");

  if (kind === "folder") {
    root.union(root.descendants()).forEach((ele) => {
      out.add(ele.id());
    });
    return out;
  }

  const nid = root.id();
  out.add(nid);
  for (const hid of ancestorFolderIdsForLeafParent(root.data("parent") as string | undefined)) {
    out.add(hid);
  }
  cy.edges().forEach((e) => {
    const s = e.source().id();
    const t = e.target().id();
    if (s === nid || t === nid) {
      out.add(s);
      out.add(t);
    }
  });
  return out;
}

const LS_AUTO_EXPLAIN = "projectMap:autoExplain";

export default function App() {
  const host = useMemo(() => apiBase(), []);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<Core | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [graph, setGraph] = useState<GraphPayload | null>(null);
  const [meta, setMeta] = useState<MetadataPayload | null>(null);
  const [parsed, setParsed] = useState<ParsedRecord[] | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiExpanded, setAiExpanded] = useState(false);

  const [expandedFolders, setExpandedFolders] = useState<string[]>([]);
  const [focusMode, setFocusMode] = useState(true);
  const [autoExplain, setAutoExplain] = useState(() => {
    try {
      return window.localStorage.getItem(LS_AUTO_EXPLAIN) !== "false";
    } catch {
      return true;
    }
  });

  const expandedKey = expandedFolders.join("\0");

  useEffect(() => {
    try {
      window.localStorage.setItem(LS_AUTO_EXPLAIN, autoExplain ? "true" : "false");
    } catch {
      /* ignore */
    }
  }, [autoExplain]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [g, m, p] = await Promise.all([
          fetch(`${host}/api/graph.json`).then((r) => {
            if (!r.ok) throw new Error(`graph.json: ${r.status}`);
            return r.json() as Promise<GraphPayload>;
          }),
          fetch(`${host}/api/metadata.json`).then((r) => {
            if (!r.ok) throw new Error(`metadata.json: ${r.status}`);
            return r.json() as Promise<MetadataPayload>;
          }),
          fetch(`${host}/api/parsed.json`).then((r) => {
            if (!r.ok) throw new Error(`parsed.json: ${r.status}`);
            return r.json() as Promise<ParsedRecord[]>;
          }),
        ]);
        if (cancelled) return;
        setGraph(g);
        setMeta(m);
        setParsed(p);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [host]);

  const entrySet = useMemo(() => new Set(meta?.entry_points ?? []), [meta]);

  const primaryId = useMemo(() => resolvePrimaryStart(graph, meta), [graph, meta]);

  const parsedByFile = useMemo(() => {
    const m = new Map<string, ParsedRecord>();
    for (const row of parsed ?? []) m.set(row.file.replaceAll("\\", "/"), row);
    return m;
  }, [parsed]);

  const edgesByNode = useMemo(() => {
    const deps = new Map<string, string[]>();
    const dents = new Map<string, string[]>();
    if (!graph) return { deps, dents };
    for (const e of graph.edges) {
      if (e.kind !== "import") continue;
      const a = e.from;
      const b = e.to;
      if (!deps.has(a)) deps.set(a, []);
      deps.get(a)!.push(b);
      if (!dents.has(b)) dents.set(b, []);
      dents.get(b)!.push(a);
    }
    for (const [, v] of deps) v.sort();
    for (const [, v] of dents) v.sort();
    return { deps, dents };
  }, [graph]);

  const graphRef = useRef(graph);
  graphRef.current = graph;
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const expandedFoldersRef = useRef(expandedFolders);
  expandedFoldersRef.current = expandedFolders;
  const focusModeRef = useRef(focusMode);
  focusModeRef.current = focusMode;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const edgesByNodeRef = useRef(edgesByNode);
  edgesByNodeRef.current = edgesByNode;

  const applyHighlight = useCallback((cy: Core, target: NodeSingular | null) => {
    const keep = target ? buildHighlightSet(cy, target) : null;
    cy.batch(() => {
      cy.nodes().forEach((n) => {
        if (n.hasClass("hidden")) return;
        const dim = keep ? !keep.has(n.id()) : false;
        n.data("dim", dim);
      });
      cy.edges().forEach((e) => {
        if (e.hasClass("hidden")) return;
        const s = e.source().id();
        const t = e.target().id();
        const dim = keep ? !(keep.has(s) && keep.has(t)) : false;
        e.data("dim", dim);
      });
    });
  }, []);

  const syncVisibilityRef = useRef<() => void>(() => {});

  const runVisibilitySync = useCallback(() => {
    const cy = cyRef.current;
    const gl = graphRef.current;
    if (!cy || !gl) return;

    const m = metaRef.current;
    const primary = resolvePrimaryStart(gl, m);
    const seedDirsLocal = primary ? dirPathPrefixes(posixDirname(primary.replaceAll("\\", "/"))) : [];
    const mergedExpanded = uniqSorted([...expandedFoldersRef.current, ...seedDirsLocal]);
    const selId = selectedIdRef.current;
    const fm = focusModeRef.current;
    const maps = edgesByNodeRef.current;
    let focusKeep =
      fm && selId ? buildFocusKeepIds(selId, gl, maps.deps, maps.dents) : null;
    if (fm && focusKeep?.size) {
      focusKeep = mergeFocusKeepWithExpandedSubtrees(focusKeep, gl, mergedExpanded);
    }

    applyGraphVisibility(cy, {
      graphPayload: gl,
      expandedDirsSorted: mergedExpanded,
      focusMode: fm,
      focusKeepIds: focusKeep,
    });

    let target: NodeSingular | null = null;
    if (selId) {
      const el = cy.getElementById(selId);
      target = !el.empty() ? (el as NodeSingular) : null;
    }
    applyHighlight(cy, target);
  }, [applyHighlight]);

  syncVisibilityRef.current = runVisibilitySync;

  useEffect(() => {
    if (!graph || !containerRef.current) return;

    const container = containerRef.current;
    let disposed = false;
    let cyInstance: Core | null = null;

    const elements: import("cytoscape").ElementDefinition[] = [...buildFolderElements(graph.nodes)];
    const primary = resolvePrimaryStart(graph, meta);
    const seedDirs = primary ? dirPathPrefixes(posixDirname(primary.replaceAll("\\", "/"))) : [];

    for (const n of graph.nodes) {
      const isEntry = n.type === "file" && entrySet.has(n.id);
      const isStart = n.type === "file" && primary !== null && n.id === primary;
      const parent = parentFolderCompoundIdForLeaf(n);
      elements.push({
        classes: "graphLeaf",
        data: {
          id: n.id,
          label: n.label,
          type: n.type,
          parent_file: n.parent_file,
          parent,
          entry: isEntry ? 1 : 0,
          start_here: isStart ? 1 : 0,
        },
      });
    }
    for (const [i, e] of graph.edges.entries()) {
      elements.push({
        data: {
          id: `e${i}`,
          source: e.from,
          target: e.to,
          kind: e.kind,
        },
      });
    }

    void (async () => {
      const [{ default: cytoscape }, cosePkg] = await Promise.all([
        import("cytoscape"),
        import("cytoscape-cose-bilkent"),
      ]);
      cytoscape.use(cosePkg.default);
      if (disposed || !containerRef.current) return;

      const cy = cytoscape({
        container,
        elements,
        style: [
          {
            selector: "node.graphLeaf",
            style: {
              label: "data(label)",
              "font-size": "10px",
              "text-wrap": "wrap",
              "text-max-width": "120px",
              width: "22px",
              height: "22px",
              "background-color": "#4c6ef5",
              color: "#111",
              "border-width": 1,
              "border-color": "#111",
            },
          },
          {
            selector: "node[type = 'folder']",
            style: {
              label: "data(label)",
              "font-size": "11px",
              "font-weight": "600",
              "text-valign": "top",
              "text-halign": "center",
              "text-margin-y": "-6px",
              shape: "round-rectangle",
              "background-color": "rgba(200,210,235,0.22)",
              "border-color": "rgba(0,0,0,0.25)",
              "border-width": 1,
              color: "#333",
              padding: "14px",
              "min-width": "40px",
              "min-height": "40px",
            },
          },
          {
            selector: "node[type = 'class']",
            style: { "background-color": "#ae3ec9", shape: "round-rectangle" },
          },
          {
            selector: "node[type = 'function']",
            style: { "background-color": "#2f9e44", shape: "ellipse" },
          },
          {
            selector: "node[entry = 1]",
            style: { "border-width": 4, "border-color": "#fd7e14" },
          },
          {
            selector: "node[start_here = 1]",
            style: {
              "border-width": 5,
              "border-color": "#2f9e44",
              "background-color": "#51cf66",
            },
          },
          {
            selector: "node:selected",
            style: { "border-width": 4, "border-color": "#111" },
          },
          {
            selector: "node[dim = 1]",
            style: { opacity: 0.35 },
          },
          {
            selector: "edge",
            style: {
              width: 2,
              "line-color": "#6c757d",
              "target-arrow-color": "#6c757d",
              "target-arrow-shape": "triangle",
              "arrow-scale": 1.15,
              "curve-style": "bezier",
              opacity: 0.92,
            },
          },
          {
            selector: "edge[kind = 'contains']",
            style: {
              width: 1.2,
              "line-color": "#adb5bd",
              "target-arrow-color": "#adb5bd",
              "target-arrow-shape": "none",
              "line-style": "dotted",
              opacity: 0.55,
            },
          },
          {
            selector: "edge[kind = 'import']",
            style: {
              "line-color": "#495057",
              "target-arrow-color": "#495057",
              "arrow-scale": 1.25,
            },
          },
          {
            selector: "edge[dim = 1]",
            style: { opacity: 0.14 },
          },
          {
            selector: "node.hidden, edge.hidden",
            style: { display: "none" },
          },
        ] as any,
        wheelSensitivity: 0.35,
      });

      if (disposed) {
        cy.destroy();
        return;
      }
      cyInstance = cy;
      cyRef.current = cy;

      if (seedDirs.length) {
        const bootExp = uniqSorted([...expandedFoldersRef.current, ...seedDirs]);
        expandedFoldersRef.current = bootExp;
        setExpandedFolders(bootExp);
      }

      cy.on("tap", "node", (evt) => {
        evt.stopPropagation();
        const n = evt.target;
        const typ = n.data("type");

        if (typ === "folder") {
          const d = String(n.data("dir_path") ?? "");
          if (d.length) {
            setExpandedFolders((prev) => {
              const s = new Set(prev);
              if (s.has(d)) s.delete(d);
              else s.add(d);
              const next = [...s].sort((a, b) => a.localeCompare(b));
              expandedFoldersRef.current = next;
              return next;
            });
          }
        }

        const nextId = n.id();
        selectedIdRef.current = nextId;
        setSelectedId(nextId);
        setAiText(null);
        setAiExpanded(false);
        cy.batch(() => {
          cy.elements().unselect();
          n.select();
        });
        queueMicrotask(() => {
          syncVisibilityRef.current();
        });
      });

      cy.on("tap", (evt) => {
        if (evt.target === cy) {
          selectedIdRef.current = null;
          setSelectedId(null);
          setAiText(null);
          setAiExpanded(false);
          syncVisibilityRef.current();
        }
      });

      cy.layout({
        name: "cose-bilkent",
        animate: false,
        randomize: true,
        idealEdgeLength: 90,
        nodeRepulsion: 5500,
      } as never).run();

      let bootEl = cy.collection();
      if (primary) {
        const el = cy.getElementById(primary);
        if (!el.empty()) {
          selectedIdRef.current = primary;
          setSelectedId(primary);
          bootEl = el;
          cy.batch(() => {
            cy.elements().unselect();
            el.select();
          });
        }
      }

      syncVisibilityRef.current();

      if (bootEl && !bootEl.empty()) {
        cy.animate({ fit: { eles: bootEl, padding: 56 } } as never, { duration: 220 } as never);
      } else {
        cy.fit(undefined, 48);
      }
    })();

    return () => {
      disposed = true;
      cyInstance?.destroy();
      cyInstance = null;
      cyRef.current = null;
    };
  }, [applyHighlight, entrySet, graph, meta]);

  useEffect(() => {
    queueMicrotask(() => {
      syncVisibilityRef.current();
    });
  }, [expandedKey, focusMode, selectedId, runVisibilitySync]);

  const selectedMeta = graph?.nodes.find((n) => n.id === selectedId) ?? null;
  const folderPath =
    selectedId && selectedId.startsWith(DIR_COMPOUND_PREFIX)
      ? selectedId.slice(DIR_COMPOUND_PREFIX.length)
      : null;
  const folderFileCount =
    folderPath && graph
      ? graph.nodes.filter((n) => n.type === "file" && (n.id === folderPath || n.id.startsWith(`${folderPath}/`)))
          .length
      : 0;

  const selectedPath = selectedMeta
    ? selectedMeta.parent_file ?? (selectedMeta.type === "file" ? selectedMeta.id : null)
    : null;

  const deps = selectedPath ? edgesByNode.deps.get(selectedPath) ?? [] : [];
  const dents = selectedPath ? edgesByNode.dents.get(selectedPath) ?? [] : [];
  const sym = selectedPath ? parsedByFile.get(selectedPath) : undefined;

  const whyBlurb = useMemo(() => {
    if (!selectedPath) return null;
    return whyDependenciesDepsMatter({
      depsCount: deps.length,
      dentsCount: dents.length,
      isPrimaryEntry: primaryId !== null && selectedPath === primaryId,
      isHeuristicEntry: entrySet.has(selectedPath),
    });
  }, [deps.length, dents.length, entrySet, primaryId, selectedPath]);

  const localBrief = useMemo(() => {
    if (!selectedPath) return null;
    return localGraphBrief({
      relPath: selectedPath,
      depsSample: deps,
      dentsSample: dents,
      isPrimaryEntry: primaryId !== null && selectedPath === primaryId,
    });
  }, [deps, dents, primaryId, selectedPath]);

  const aiPreview = useMemo(() => {
    if (!aiText) return null;
    const t = aiText.trim();
    if (t.length <= 280) return t;
    const cut = t.slice(0, 280);
    const lastPeriod = cut.lastIndexOf(".");
    return (lastPeriod > 120 ? cut.slice(0, lastPeriod + 1) : `${cut}…`).trim();
  }, [aiText]);

  const explainAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!autoExplain || !selectedPath || folderPath) {
      explainAbortRef.current?.abort();
      setAiBusy(false);
      return;
    }
    explainAbortRef.current?.abort();
    const ac = new AbortController();
    explainAbortRef.current = ac;
    setAiText(null);
    setAiExpanded(false);
    setAiBusy(true);
    const t = window.setTimeout(() => {
      void (async () => {
        try {
          const r = await fetch(`${host}/api/explain`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: selectedPath }),
            signal: ac.signal,
          });
          if (ac.signal.aborted) return;
          if (!r.ok) throw new Error(`explain: ${r.status}`);
          const data = (await r.json()) as { text: string };
          if (ac.signal.aborted) return;
          setAiText(data.text);
        } catch (e) {
          if (ac.signal.aborted) return;
          setAiText(e instanceof Error ? e.message : String(e));
        } finally {
          if (!ac.signal.aborted) setAiBusy(false);
        }
      })();
    }, 520);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [autoExplain, folderPath, host, selectedPath]);

  const explainManual = useCallback(async () => {
    if (!selectedPath) return;
    explainAbortRef.current?.abort();
    const ac = new AbortController();
    explainAbortRef.current = ac;
    setAiBusy(true);
    setAiText(null);
    setAiExpanded(false);
    try {
      const r = await fetch(`${host}/api/explain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: selectedPath }),
        signal: ac.signal,
      });
      if (!r.ok) throw new Error(`explain: ${r.status}`);
      const data = (await r.json()) as { text: string };
      setAiText(data.text);
    } catch (e) {
      setAiText(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  }, [host, selectedPath]);

  const selectNodeById = useCallback((id: string) => {
    const cy = cyRef.current;
    const g = graphRef.current;
    if (!cy || !g) return;
    const el = cy.getElementById(id);
    if (el.empty()) return;

    const pathForDirs = id.includes("#") ? id.slice(0, id.indexOf("#")) : id;
    const needsPrefixes =
      pathForDirs.includes("/") && !pathForDirs.startsWith(DIR_COMPOUND_PREFIX);

    if (needsPrefixes) {
      const prefixes = dirPathPrefixes(posixDirname(pathForDirs.replaceAll("\\", "/")));
      const nextExp = uniqSorted([...expandedFoldersRef.current, ...prefixes]);
      expandedFoldersRef.current = nextExp;
      setExpandedFolders(nextExp);
    }

    selectedIdRef.current = id;
    setSelectedId(id);
    setAiText(null);
    setAiExpanded(false);
    cy.batch(() => {
      cy.elements().unselect();
      el.select();
    });
    queueMicrotask(() => {
      syncVisibilityRef.current();
      cy.animate({ fit: { eles: el, padding: 56 } } as never, { duration: 180 } as never);
    });
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">project-map</div>
        <div className="topbarControls">
          <label className="toggle">
            <input type="checkbox" checked={focusMode} onChange={(e) => setFocusMode(e.target.checked)} />
            Focus mode
          </label>
          <label className="toggle">
            <input type="checkbox" checked={autoExplain} onChange={(e) => setAutoExplain(e.target.checked)} />
            Auto AI
          </label>
          <div className="meta">
            API: <code>{host}</code>
          </div>
        </div>
      </header>

      <div className="body">
        <div className="graphPane">
          {error ? <div className="banner error">Failed to load data: {error}</div> : null}
          <div ref={containerRef} className="cy" />
        </div>

        <aside className="inspector">
          <h2>Inspector</h2>
          {!selectedId ? <p className="muted">Click a node to inspect. A recommended start is selected when data loads.</p> : null}

          {selectedId ? (
            <>
              {primaryId && selectedPath === primaryId ? (
                <div className="startHere">
                  <div className="startHereTitle">Start here</div>
                  <p className="startHereBody">
                    {meta?.start_here_reason ??
                      "Suggested default entry for onboarding—expand folders on the graph if you do not see nearby files."}
                  </p>
                </div>
              ) : null}

              {folderPath ? (
                <section>
                  <h3>Folder</h3>
                  <div className="kv">
                    <div className="k">path</div>
                    <div className="v mono">{folderPath || "/"}</div>
                  </div>
                  <div className="kv">
                    <div className="k">files</div>
                    <div className="v">{folderFileCount}</div>
                  </div>
                  <p className="muted footnote">
                    Click the folder again to collapse or expand its files. Import edges still connect individual files.
                  </p>
                </section>
              ) : null}

              {!folderPath ? (
                <>
                  <section>
                    <h3>Node</h3>
                    <div className="kv">
                      <div className="k">id</div>
                      <div className="v mono">{selectedId}</div>
                    </div>
                    {selectedPath ? (
                      <div className="kv">
                        <div className="k">file</div>
                        <div className="v mono">{selectedPath}</div>
                      </div>
                    ) : null}
                  </section>

                  {whyBlurb ? (
                    <section>
                      <h3>Why this matters</h3>
                      <p className="insight">{whyBlurb}</p>
                    </section>
                  ) : null}

                  <section>
                    <h3>Dependencies</h3>
                    {deps.length ? (
                      <ul className="list">
                        {deps.map((d) => (
                          <li key={d} className="mono">
                            {d}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted">No resolved import edges from this file.</p>
                    )}
                  </section>

                  <section>
                    <h3>Dependents</h3>
                    {dents.length ? (
                      <ul className="list">
                        {dents.map((d) => (
                          <li key={d} className="mono">
                            {d}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="muted">Nothing in the scanned graph imports this file.</p>
                    )}
                  </section>

                  {sym ? (
                    <section>
                      <h3>Symbols (parsed)</h3>
                      <div className="kv">
                        <div className="k">classes</div>
                        <div className="v mono">{(sym.classes ?? []).join(", ") || "—"}</div>
                      </div>
                      <div className="kv">
                        <div className="k">functions</div>
                        <div className="v mono">{(sym.functions ?? []).join(", ") || "—"}</div>
                      </div>
                    </section>
                  ) : null}

                  <section>
                    <h3>Quick context</h3>
                    {localBrief ? <p className="insight small">{localBrief}</p> : <p className="muted">Select a file node.</p>}
                  </section>

                  <section>
                    <h3>AI narrative</h3>
                    {aiBusy ? <p className="muted">Generating…</p> : null}
                    {!aiBusy && aiText ? (
                      <>
                        <pre className="aiOut">{aiExpanded ? aiText : aiPreview ?? aiText}</pre>
                        {aiText.length > (aiPreview?.length ?? 0) + 8 ? (
                          <button type="button" className="linkish" onClick={() => setAiExpanded((v) => !v)}>
                            {aiExpanded ? "Show less" : "Show full explanation"}
                          </button>
                        ) : null}
                      </>
                    ) : null}
                    <div className="btnRow">
                      <button
                        type="button"
                        className="btn"
                        disabled={aiBusy || !selectedPath}
                        onClick={() => void explainManual()}
                      >
                        {aiBusy ? "Working…" : "Regenerate"}
                      </button>
                    </div>
                  </section>
                </>
              ) : null}
            </>
          ) : null}

          <section>
            <h3>How Python runs (this repo)</h3>
            {meta?.python_execution ? (
              <>
                <ul className="list tight">
                  {meta.python_execution.summary_markdown
                    .split("\n")
                    .map((line) => line.replace(/^-\s*/, "").trim())
                    .filter(Boolean)
                    .map((line) => (
                      <li key={line} className="helpLine">
                        {line}
                      </li>
                    ))}
                </ul>
                {meta.python_execution.console_scripts.length ? (
                  <>
                    <h4 className="subh">Console scripts (pyproject.toml)</h4>
                    <ul className="list tight">
                      {meta.python_execution.console_scripts.map((row) => (
                        <li key={row.script} className="mono small">
                          <button
                            type="button"
                            className="linkish mono"
                            disabled={!row.resolved_file}
                            onClick={() => row.resolved_file && selectNodeById(row.resolved_file)}
                          >
                            <strong>{row.script}</strong>
                          </button>
                          <span> → {row.target}</span>
                          {row.resolved_file ? <span className="muted blockindent">file: {row.resolved_file}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="muted">No [project.scripts] found in pyproject.toml.</p>
                )}
                {meta.python_execution.main_guard_files.length ? (
                  <>
                    <h4 className="subh">Runnable as scripts (__main__)</h4>
                    <p className="muted small">Run directly, for example: python path/to/file.py</p>
                    <ul className="list tight">
                      {meta.python_execution.main_guard_files.map((m) => (
                        <li key={m} className="mono small">
                          <button type="button" className="linkish mono" onClick={() => selectNodeById(m)}>
                            {m}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
                <p className="muted footnote">
                  Import arrows in the graph are best-effort: only resolved intra-repo imports appear. Many Python package
                  imports are not wired as edges yet.
                </p>
              </>
            ) : (
              <p className="muted">Re-run analyze to refresh metadata with Python execution hints.</p>
            )}
          </section>

          <section>
            <h3>Entry points (heuristic highlights)</h3>
            <p className="muted small">
              Orange ring: bootstrap-style path or __main__. Green ring: recommended start. Click to jump.
            </p>
            {meta?.entry_points?.length ? (
              <ul className="list">
                {meta.entry_points.map((e) => (
                  <li key={e} className="mono">
                    <button type="button" className="linkish mono" onClick={() => selectNodeById(e)}>
                      {e}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No entry points detected yet.</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
