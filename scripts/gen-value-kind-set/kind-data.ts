// @ts-expect-error: no definetely typed
import css from "@webref/css";

import { buildDimensionUnitToKinds } from "./dimension-unit-kinds.ts";
import { buildFunctionToKinds } from "./function-kinds.ts";
import {
  assertAggregationIsUsed,
  buildAggregation,
  buildKeywordToTypes,
  extractTerminalTypes,
} from "./keyword-kinds.ts";
import { collectValueTypes, type SpecData } from "./syntax.ts";

// lightningcss SyntaxComponentKind variants that share a bit with keyword kinds.
// Names must match the keyword-kinds naming convention so that overlapping
// kinds (e.g. "color") naturally deduplicate.
export const SYNTAX_COMPONENT_KINDS: { kind: string; variant: string }[] = [
  { kind: "length", variant: "Length" },
  { kind: "number", variant: "Number" },
  { kind: "percentage", variant: "Percentage" },
  { kind: "color", variant: "Color" },
  { kind: "image", variant: "Image" },
  { kind: "url", variant: "Url" },
  { kind: "integer", variant: "Integer" },
  { kind: "angle", variant: "Angle" },
  { kind: "time", variant: "Time" },
  { kind: "resolution", variant: "Resolution" },
  { kind: "transform-function", variant: "TransformFunction" },
  { kind: "transform-list", variant: "TransformList" },
  { kind: "string", variant: "String" },
  { kind: "custom-ident", variant: "CustomIdent" },
];

// Kinds that are a union of other kinds instead of having a bit of their own.
export const COMPOSITE_KINDS: { kind: string; variant: string; members: string[] }[] = [
  { kind: "length-percentage", variant: "LengthPercentage", members: ["length", "percentage"] },
];

export interface KindData {
  /** Kinds with a bit of their own, without COMPOSITE_KINDS. */
  allKinds: string[];
  keywordMap: Record<string, string[]>;
  functionMap: Record<string, string[]>;
  dimensionUnitMap: Record<string, string[]>;
}

function collectAllKinds(...maps: Record<string, string[]>[]): string[] {
  const kinds = new Set<string>();

  for (const map of maps) {
    for (const values of Object.values(map)) {
      for (const kind of values) kinds.add(kind);
    }
  }
  for (const { kind } of SYNTAX_COMPONENT_KINDS) {
    kinds.add(kind);
  }

  return [...kinds].sort();
}

export async function loadKindData(): Promise<KindData> {
  const data = (await css.listAll()) as SpecData;
  const valueTypeNames = collectValueTypes(data);
  const valueTypes = data.types.filter(({ name }) => valueTypeNames.has(name));

  const terminalTypes = extractTerminalTypes(valueTypes);
  const aggregation = buildAggregation(valueTypes);
  assertAggregationIsUsed(terminalTypes, aggregation);
  const keywordMap = buildKeywordToTypes(terminalTypes, aggregation);
  const functionMap = buildFunctionToKinds(data.functions);
  const dimensionUnitMap = buildDimensionUnitToKinds();
  const allKinds = collectAllKinds(keywordMap, functionMap, dimensionUnitMap);

  return { allKinds, keywordMap, functionMap, dimensionUnitMap };
}
