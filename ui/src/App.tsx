import type { Core, ElementDefinition, NodeSingular } from "cytoscape";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  ancestorFolderIdsForLeafParent,
  buildFolderElements,
  DIR_COMPOUND_PREFIX,
  parentFolderCompoundIdForLeaf,
} from "./graphFolders";

type GNode = {
  id: string;
  type: string;
  label: string;
  parent_file?: string;
};

type GEdge = {
  from: string;
  to: string;
  kind: string;
};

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
  entry_points: string[];
  python_execution?: PythonExecutionMeta;
};

function apiBase(): string {
  const v = import.meta.env.VITE_PROJECT_MAP_API;
  if (v && typeof v === "string" && v.length > 0) return v.replace(/\/$/, "");
  return "http://127.0.0.1:8765";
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

export default function App() {
  const host = useMemo(() => apiBase(), []);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [graph, setGraph] = useState<GraphPayload | null>(null);
  const [meta, setMeta] = useState<MetadataPayload | null>(null);
  const [parsed, setParsed] = useState<ParsedRecord[] | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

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

  const applyHighlight = useCallback((cy: Core, target: NodeSingular | null) => {
    const keep = target ? buildHighlightSet(cy, target) : null;
    cy.batch(() => {
      cy.nodes().forEach((n) => {
        const dim = keep ? !keep.has(n.id()) : false;
        n.data("dim", dim);
      });
      cy.edges().forEach((e) => {
        const s = e.source().id();
        const t = e.target().id();
        const dim = keep ? !(keep.has(s) && keep.has(t)) : false;
        e.data("dim", dim);
      });
    });
  }, []);

  useEffect(() => {
    if (!graph || !containerRef.current) return;

    const container = containerRef.current;
    let disposed = false;
    let cyInstance: Core | null = null;

    const elements: ElementDefinition[] = [...buildFolderElements(graph.nodes)];
    for (const n of graph.nodes) {
      const isEntry = n.type === "file" && entrySet.has(n.id);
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
          selector: "node:selected",
          style: { "border-width": 4, "border-color": "#111" },
        },
        {
          selector: "node[dim = 1]",
          style: { opacity: 0.15 },
        },
        {
          selector: "edge",
          style: {
            width: 1.5,
            "line-color": "#868e96",
            "target-arrow-color": "#868e96",
            "target-arrow-shape": "triangle",
            "curve-style": "bezier",
            opacity: 0.9,
          },
        },
        {
          selector: "edge[kind = 'contains']",
          style: {
            "line-color": "#ced4da",
            "target-arrow-color": "#ced4da",
            "line-style": "dashed",
          },
        },
        {
          selector: "edge[dim = 1]",
          style: { opacity: 0.08 },
        },
        ] as any,
        wheelSensitivity: 0.35,
      });

      if (disposed) {
        cy.destroy();
        return;
      }
      cyInstance = cy;

      cy.on("tap", "node", (evt) => {
        const n = evt.target;
        setSelectedId(n.id());
        setAiText(null);
        applyHighlight(cy, n);
      });

      cy.on("tap", (evt) => {
        if (evt.target === cy) {
          setSelectedId(null);
          setAiText(null);
          applyHighlight(cy, null);
        }
      });

      cy.layout({
        name: "cose-bilkent",
        animate: false,
        randomize: true,
        idealEdgeLength: 90,
        nodeRepulsion: 5500,
      } as never).run();
      cy.fit(undefined, 48);
    })();

    return () => {
      disposed = true;
      cyInstance?.destroy();
      cyInstance = null;
    };
  }, [applyHighlight, entrySet, graph]);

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
    ? selectedMeta.parent_file ??
      (selectedMeta.type === "file" ? selectedMeta.id : null)
    : null;
  const deps = selectedPath ? edgesByNode.deps.get(selectedPath) ?? [] : [];
  const dents = selectedPath ? edgesByNode.dents.get(selectedPath) ?? [] : [];
  const sym = selectedPath ? parsedByFile.get(selectedPath) : undefined;

  const explain = useCallback(async () => {
    if (!selectedPath) return;
    setAiBusy(true);
    setAiText(null);
    try {
      const r = await fetch(`${host}/api/explain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: selectedPath }),
      });
      if (!r.ok) throw new Error(`explain: ${r.status}`);
      const data = (await r.json()) as { text: string };
      setAiText(data.text);
    } catch (e) {
      setAiText(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  }, [host, selectedPath, folderPath]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">project-map</div>
        <div className="meta">
          API: <code>{host}</code>
        </div>
      </header>

      <div className="body">
        <div className="graphPane">
          {error ? <div className="banner error">Failed to load data: {error}</div> : null}
          <div ref={containerRef} className="cy" />
        </div>

        <aside className="inspector">
          <h2>Inspector</h2>
          {!selectedId ? <p className="muted">Click a node to inspect.</p> : null}

          {selectedId ? (
            <>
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
                    Folders group scanned files by path. Use the graph to browse; import edges still connect
                    individual files.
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
                <h3>AI explain</h3>
                <button
                  type="button"
                  className="btn"
                  disabled={aiBusy || !selectedPath || folderPath !== null}
                  onClick={() => void explain()}
                >
                  {aiBusy ? "Working…" : "Generate explanation"}
                </button>
                {aiText ? <pre className="aiOut">{aiText}</pre> : null}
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
                          <strong>{row.script}</strong> → {row.target}
                          {row.resolved_file ? (
                            <span className="muted blockindent">file: {row.resolved_file}</span>
                          ) : null}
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
                          {m}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
                <p className="muted footnote">
                  Import arrows in the graph are best-effort: only resolved intra-repo imports appear. Many Python
                  package imports are not wired as edges yet.
                </p>
              </>
            ) : (
              <p className="muted">Re-run analyze to refresh metadata with Python execution hints.</p>
            )}
          </section>

          <section>
            <h3>Entry points (heuristic highlights)</h3>
            <p className="muted small">
              Orange-ringed nodes match common bootstrap filenames or Python __main__ guards—see console scripts above
              for the packaged command.
            </p>
            {meta?.entry_points?.length ? (
              <ul className="list">
                {meta.entry_points.map((e) => (
                  <li key={e} className="mono">
                    {e}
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
