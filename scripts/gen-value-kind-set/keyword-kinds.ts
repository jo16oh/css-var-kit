import { type SpecEntry, standaloneKeywords, standaloneTypes } from "./syntax.ts";

// Types that absorb every type listed as an alternative in their syntax, transitively:
// `<easing-function> = <linear-easing-function> | <cubic-bezier-easing-function> | …`.
// The members come from the spec, so a type it adds or splits off joins the right kind by itself.
// This is opt-in because an alternative is often a kind of its own (`<bg-clip> = <visual-box> | …`).
const HIERARCHY_ROOTS = ["color", "easing-function", "generic-family", "position", "repeat-style"];

// Aggregation map: terminal type → semantic kind.
// Only merges that the spec's type hierarchy does not express are listed;
// HIERARCHY_ROOTS covers the others.
// Unlisted types pass through with their original name.
//
// Aggregation criteria: merge types when a user would naturally consider
// their keywords to be "the same kind of value" in a CSS variable definition.
//   - Same semantic category (different ways to define the same thing)
//   - Same slot in the same property (mutually exclusive alternatives)
//   - Type hierarchy where child is always valid in parent position
const AGGREGATION_MAP: Record<string, string> = {
  // All color space identifiers appear at the same <color-space> position:
  // predefined-rgb (srgb, display-p3), rectangular (lab, oklab),
  // polar (hsl, oklch), xyz (xyz, xyz-d50)
  "predefined-rgb": "color-space",
  "rectangular-color-space": "color-space",
  "polar-color-space": "color-space",
  "xyz-space": "color-space",

  // All box model types share a hierarchy and their keywords
  // are interchangeable where a parent type is expected:
  // geometry-box → shape-box → visual-box, coord-box → paint-box → visual-box
  "visual-box": "box",
  "shape-box": "box",
  "paint-box": "box",
  "coord-box": "box",
  "geometry-box": "box",

  // All display subtypes are valid as the sole value of `display`:
  // display-outside (block, inline), display-inside (flex, grid),
  // display-box (none, contents), display-internal (table-cell),
  // display-legacy (inline-block, inline-flex)
  "display-outside": "display",
  "display-inside": "display",
  "display-box": "display",
  "display-internal": "display",
  "display-legacy": "display",

  // All alignment keywords are interchangeable across alignment properties
  // (justify-content, align-items, justify-self, etc.)
  "content-position": "alignment",
  "self-position": "alignment",
  "content-distribution": "alignment",
  "overflow-position": "alignment",
  "baseline-position": "alignment",

  // Spec prefixes animation/transition descriptor names with "single-"
  "single-animation-direction": "animation-direction",
  "single-animation-fill-mode": "animation-fill-mode",
  "single-animation-play-state": "animation-play-state",
  "single-animation-composition": "animation-composition",
  "single-animation-timeline": "animation-timeline",
  "single-animation-iteration-count": "animation-iteration-count",
  "single-transition-property": "transition-property",
  "transition-behavior-value": "transition-behavior",

  // side-or-corner shares its keywords (left, right, top, bottom) with <position>
  "side-or-corner": "position",

  // All three ligature value types appear at the same position in font-variant-ligatures
  "common-lig-values": "ligature-values",
  "discretionary-lig-values": "ligature-values",
  "historical-lig-values": "ligature-values",

  // <ray-size> keywords (closest-side, farthest-corner, etc.) are a subset of <radial-extent>
  "ray-size": "radial-extent",

  // <inflexible-breadth> is a subset of <track-breadth> (min-content, max-content, auto)
  "inflexible-breadth": "track-breadth",

  // <scroller> only names the argument of scroll(): root, nearest, self
  scroller: "source",

  // outline-style accepts the same keywords as border-style (+ auto)
  "outline-line-style": "line-style",

  // corner-shape-value is a child of corner-shape
  "corner-shape-value": "corner-shape",
};

/** Keywords that are a complete value of each type; types without one are left out. */
export function extractTerminalTypes(types: SpecEntry[]): Map<string, string[]> {
  const syntaxes = types.flatMap(({ name, syntax }) => (syntax ? [{ name, syntax }] : []));
  return new Map(
    [...Map.groupBy(syntaxes, ({ name }) => name)]
      .map(([name, entries]): [string, string[]] => [
        name,
        [...new Set(entries.flatMap(({ syntax }) => standaloneKeywords(syntax)))],
      ])
      .filter(([, keywords]) => keywords.length > 0),
  );
}

/** Maps each type to the kind it is merged into, from the spec's hierarchy and AGGREGATION_MAP. */
export function buildAggregation(types: SpecEntry[]): Map<string, string> {
  const alternatives = (name: string): string[] =>
    types.flatMap((type) =>
      type.name === name && type.syntax ? standaloneTypes(type.syntax) : [],
    );
  const collectMembers = (name: string, visited: Set<string>): Set<string> => {
    if (visited.has(name)) return visited;
    visited.add(name);
    alternatives(name).forEach((alternative) => collectMembers(alternative, visited));
    return visited;
  };

  const entries = [
    ...HIERARCHY_ROOTS.flatMap((root) =>
      [...collectMembers(root, new Set())].map((member): [string, string] => [member, root]),
    ),
    ...Object.entries(AGGREGATION_MAP),
  ];
  const conflicts = [...Map.groupBy(entries, ([type]) => type)].filter(
    ([, group]) => group.length > 1,
  );
  if (conflicts.length > 0) {
    const details = conflicts.map(
      ([type, group]) => `${type} (${group.map(([, kind]) => kind).join(", ")})`,
    );
    throw new Error(`Types aggregated more than once: ${details.join("; ")}`);
  }
  return new Map(entries);
}

/** Fails on entries the spec data has outgrown, which would otherwise be dropped silently. */
export function assertAggregationIsUsed(
  terminalTypes: Map<string, string[]>,
  aggregation: Map<string, string>,
): void {
  const childlessRoots = HIERARCHY_ROOTS.filter(
    (root) =>
      ![...aggregation].some(
        ([type, kind]) =>
          kind === root &&
          type !== root &&
          !Object.hasOwn(AGGREGATION_MAP, type) &&
          terminalTypes.has(type),
      ),
  );
  if (childlessRoots.length > 0) {
    throw new Error(`HIERARCHY_ROOTS without subtypes: ${childlessRoots.join(", ")}`);
  }

  const unused = Object.keys(AGGREGATION_MAP).filter((type) => !terminalTypes.has(type));
  if (unused.length > 0) {
    throw new Error(`AGGREGATION_MAP entries without keywords: ${unused.join(", ")}`);
  }
}

export function buildKeywordToTypes(
  terminalTypes: Map<string, string[]>,
  aggregation: Map<string, string>,
): Record<string, string[]> {
  const raw: Record<string, string[]> = {};

  for (const [typeName, keywords] of terminalTypes) {
    const aggregated = aggregation.get(typeName) ?? typeName;
    for (const kw of keywords) {
      if (raw[kw]) {
        if (!raw[kw].includes(aggregated)) raw[kw].push(aggregated);
      } else {
        raw[kw] = [aggregated];
      }
    }
  }

  // Remove singleton kinds: kinds that only one keyword maps to.
  // A singleton kind's bitflag would never be used for compatibility checks
  // between different keywords — the sole keyword can only ever match itself,
  // which Unknown(String) comparison handles identically.
  const singletons = findSingletonKinds(raw);
  const result: Record<string, string[]> = {};
  for (const [kw, kinds] of Object.entries(raw)) {
    const kept = kinds.filter((k) => !singletons.has(k));
    if (kept.length > 0) result[kw] = kept;
  }

  return Object.fromEntries(Object.entries(result).sort(([a], [b]) => a.localeCompare(b)));
}

function findSingletonKinds(keywordMap: Record<string, string[]>): Set<string> {
  const kindToKeywords = new Map<string, string[]>();
  for (const [kw, kinds] of Object.entries(keywordMap)) {
    for (const kind of kinds) {
      if (!kindToKeywords.has(kind)) kindToKeywords.set(kind, []);
      kindToKeywords.get(kind)!.push(kw);
    }
  }
  return new Set(
    [...kindToKeywords.entries()].filter(([_, kws]) => kws.length === 1).map(([kind]) => kind),
  );
}
