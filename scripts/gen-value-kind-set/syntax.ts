// @ts-expect-error: no @types
import { definitionSyntax } from "css-tree";

export interface SpecEntry {
  name: string;
  syntax?: string;
}

export interface SpecData {
  properties: SpecEntry[];
  types: SpecEntry[];
  functions: SpecEntry[];
}

// The definition syntax nodes this module reads; every other node type matches the last variant.
type SyntaxNode =
  | { type: "Keyword" | "Type" | "Property" | "Function"; name: string }
  | { type: "Multiplier"; min: number; term: SyntaxNode }
  | {
      type: "Group";
      terms: SyntaxNode[];
      combinator: "|" | "||" | "&&" | " ";
      disallowEmpty: boolean;
    }
  | { type: "String" | "Token" | "Comma" | "AtKeyword" };

function parse(syntax: string): SyntaxNode {
  return definitionSyntax.parse(syntax) as SyntaxNode;
}

function isOptional(node: SyntaxNode): boolean {
  switch (node.type) {
    case "Multiplier":
      return node.min === 0 || isOptional(node.term);
    case "Group":
      if (node.disallowEmpty) return false;
      return node.combinator === "|" || node.combinator === "||"
        ? node.terms.some(isOptional)
        : node.terms.every(isOptional);
    default:
      return false;
  }
}

/** Terms of `node` that match a whole value by themselves, with groups and multipliers unwrapped. */
function standaloneTerms(node: SyntaxNode): SyntaxNode[] {
  switch (node.type) {
    case "Multiplier":
      return node.min > 1 ? [] : standaloneTerms(node.term);
    case "Group": {
      if (node.combinator === "|" || node.combinator === "||") {
        return node.terms.flatMap(standaloneTerms);
      }
      // A function is a group of its name, arguments and `)`, so it never gets past this.
      const required = node.terms.filter((term) => !isOptional(term));
      if (required.length > 1) return [];
      return (required.length === 1 ? required : node.terms).flatMap(standaloneTerms);
    }
    default:
      return [node];
  }
}

/** Keywords that are a complete value of `syntax` on their own. */
export function standaloneKeywords(syntax: string): string[] {
  return namesOf(syntax, "Keyword");
}

/** Types whose every value is also a complete value of `syntax`. */
export function standaloneTypes(syntax: string): string[] {
  return namesOf(syntax, "Type");
}

function namesOf(syntax: string, type: "Keyword" | "Type"): string[] {
  const names = standaloneTerms(parse(syntax)).flatMap((node) =>
    node.type === type ? [node.name] : [],
  );
  return [...new Set(names)];
}

// Math functions are allowed wherever a number is, but no property syntax refers to them.
// round() is the only one whose arguments include keywords.
const EXTRA_ROOT_FUNCTIONS = ["round()"];

// The arguments of attr() and type() describe a type; they are not property values.
const OPAQUE_FUNCTIONS = new Set(["attr()", "type()"]);

/** Names of the types that a property value can contain, including inside function arguments. */
export function collectValueTypes({ properties, types, functions }: SpecData): Set<string> {
  // Some names are defined by more than one spec, so a name can have several syntaxes.
  const syntaxes = Map.groupBy(
    [
      ...properties.map(({ name, syntax }) => ({ key: `'${name}'`, syntax })),
      ...[...types, ...functions].map(({ name, syntax }) => ({ key: name, syntax })),
    ],
    ({ key }) => key,
  );

  const visited = new Set<string>();
  const visit = (key: string): void => {
    if (visited.has(key) || OPAQUE_FUNCTIONS.has(key)) return;
    visited.add(key);
    for (const { syntax } of syntaxes.get(key) ?? []) {
      if (syntax) referencesIn(syntax).forEach(visit);
    }
  };
  [...properties.map(({ name }) => `'${name}'`), ...EXTRA_ROOT_FUNCTIONS].forEach(visit);

  return new Set(types.map(({ name }) => name).filter((name) => visited.has(name)));
}

function referencesIn(syntax: string): string[] {
  const references: string[] = [];
  definitionSyntax.walk(parse(syntax), (node: SyntaxNode) => {
    if (node.type === "Type") references.push(node.name);
    if (node.type === "Property") references.push(`'${node.name}'`);
    if (node.type === "Function") references.push(`${node.name}()`);
  });
  return references;
}
