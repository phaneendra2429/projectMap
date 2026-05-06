import { posixDirname } from "./graphFolders";

export type WhyContext = {
  depsCount: number;
  dentsCount: number;
  isPrimaryEntry: boolean;
  isHeuristicEntry: boolean;
};

/** Plain-language heuristic for Dependencies / dependents. */
export function whyDependenciesDepsMatter(ctx: WhyContext): string {
  const { depsCount, dentsCount, isPrimaryEntry, isHeuristicEntry } = ctx;

  if (isPrimaryEntry) {
    return "This looks like where execution enters the codebase: follow dependencies to see first hops into the implementation.";
  }
  if (isHeuristicEntry) {
    return "This file matched a bootstrap-style path or __main__ guard—strong candidate to skim before diving deeper.";
  }
  if (depsCount === 0 && dentsCount === 0) {
    return "This file is isolated in our best-effort import graph—it may still matter at runtime via dynamic imports.";
  }
  if (depsCount === 0 && dentsCount > 0) {
    return "Many files rely on this; it is structural—understanding it clears up a chunk of downstream behavior.";
  }
  if (depsCount > 0 && dentsCount === 0) {
    return "Fairly leafy in the scanned graph—a practical place to read details without juggling many dependents.";
  }
  if (dentsCount >= 4) {
    return "Highly connected: small changes ripple; read carefully before refactoring.";
  }
  return "Use dependencies to orient yourself and dependents to gauge impact.";
}

/** Short local summary when AI is disabled or still loading (2–4 sentences max). */

export type LocalBriefContext = {
  relPath: string;
  depsSample: string[];
  dentsSample: string[];
  isPrimaryEntry: boolean;
};

export function localGraphBrief(ctx: LocalBriefContext): string {
  const dn = posixDirname(ctx.relPath.replaceAll("\\", "/"));
  const deps = ctx.depsSample.slice(0, 4);
  const dents = ctx.dentsSample.slice(0, 4);

  let out = "";

  const title = dn ? `"${ctx.relPath}" lives under ${dn}/.` : `"${ctx.relPath}" sits at the repo root.`;
  out += `${title} `;

  if (deps.length) {
    out += `Imports we resolved (sample): ${deps.join(", ")}. `;
  } else if (deps.length === 0) {
    out += "No resolved intra-repo imports from this file in the scanned graph. ";
  }

  if (dents.length) {
    out += `Imported by (sample): ${dents.join(", ")}. `;
  } else {
    out += "No direct importers surfaced in this graph—might be wired indirectly or externally. ";
  }

  out += ctx.isPrimaryEntry
    ? "We marked this as the suggested starting file for onboarding."
    : "Open console scripts above if packaged commands point elsewhere.";
  return out.trim();
}
