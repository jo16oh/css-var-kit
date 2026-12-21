import { writeFile } from "node:fs/promises";

import { generateKindDoc, generateValueKindSchema } from "./gen-kind-doc.ts";
import { COMPOSITE_KINDS, loadKindData, SYNTAX_COMPONENT_KINDS } from "./kind-data.ts";

function kindToConstName(kind: string): string {
  return kind.replaceAll("-", "_").replaceAll("+", "_plus_").toUpperCase();
}

function assertUniqueConstNames(kinds: string[]): void {
  const collisions = [...Map.groupBy(kinds, kindToConstName)].filter(
    ([, group]) => group.length > 1,
  );
  if (collisions.length > 0) {
    const details = collisions.map(([constName, group]) => `${constName} (${group.join(", ")})`);
    throw new Error(`Kinds sharing a const name: ${details.join("; ")}`);
  }
}

function generateBitflags(allKinds: string[]): string {
  const lines: string[] = [];
  lines.push("bitflags::bitflags! {");
  lines.push("    #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]");
  lines.push("    pub struct ValueKindSet: u128 {");

  for (const [i, kind] of allKinds.entries()) {
    lines.push(`        const ${kindToConstName(kind)} = 1 << ${i};`);
  }

  lines.push("");
  lines.push("        // Composite kinds: unions of the kinds above");
  for (const { kind, members } of COMPOSITE_KINDS) {
    const bits = members.map((member) => `ValueKindSet::${kindToConstName(member)}.bits()`);
    lines.push(`        const ${kindToConstName(kind)} = ${bits.join(" | ")};`);
  }

  lines.push("    }");
  lines.push("}");
  return lines.join("\n");
}

function generateFromSyntaxComponentKind(): string {
  const lines: string[] = [];
  lines.push(
    "pub fn from_syntax_component_kind(kind: &lightningcss::values::syntax::SyntaxComponentKind) -> ValueKindSet {",
  );
  lines.push("    use lightningcss::values::syntax::SyntaxComponentKind;");
  lines.push("    match kind {");

  for (const { variant, kind } of [...SYNTAX_COMPONENT_KINDS, ...COMPOSITE_KINDS]) {
    if (kind === "custom-ident" || kind === "string") continue;
    const constName = kindToConstName(kind);
    lines.push(`        SyntaxComponentKind::${variant} => ValueKindSet::${constName},`);
  }
  lines.push("        _ => ValueKindSet::empty(),");
  lines.push("    }");
  lines.push("}");
  return lines.join("\n");
}

function generateKindNames(allKinds: string[]): string {
  const lines: string[] = [];
  lines.push("const KIND_NAMES: &[(ValueKindSet, &str)] = &[");
  for (const kind of allKinds) {
    const constName = kindToConstName(kind);
    lines.push(`    (ValueKindSet::${constName}, "${kind}"),`);
  }
  lines.push("];");
  lines.push("");
  lines.push("impl ValueKindSet {");
  lines.push("    pub fn iter_kind_names(self) -> impl Iterator<Item = &'static str> {");
  lines.push("        KIND_NAMES.iter()");
  lines.push("            .filter(move |(flag, _)| self.contains(*flag))");
  lines.push("            .map(|(_, name)| *name)");
  lines.push("    }");
  lines.push("}");
  return lines.join("\n");
}

function generateLookupKindByName(allKinds: string[]): string {
  const lines: string[] = [];
  lines.push("pub fn lookup_kind_by_name(name: &str) -> Option<ValueKindSet> {");
  lines.push("    match &*name.to_ascii_lowercase() {");

  for (const kind of [...allKinds, ...COMPOSITE_KINDS.map(({ kind }) => kind)]) {
    const constName = kindToConstName(kind);
    lines.push(`        "${kind}" => Some(ValueKindSet::${constName}),`);
  }

  lines.push("        _ => None,");
  lines.push("    }");
  lines.push("}");
  return lines.join("\n");
}

function generateLookupFn(fnName: string, map: Record<string, string[]>): string {
  // CSS keywords and function names are ASCII case-insensitive per spec.
  // Merge entries that collide after lowercasing (e.g. "menu" and "Menu").
  const merged: Record<string, string[]> = {};
  for (const [name, kinds] of Object.entries(map)) {
    const lower = name.toLowerCase();
    if (merged[lower]) {
      for (const k of kinds) {
        if (!merged[lower].includes(k)) merged[lower].push(k);
      }
    } else {
      merged[lower] = [...kinds];
    }
  }
  const entries = Object.entries(merged).sort(([a], [b]) => a.localeCompare(b));

  const lines: string[] = [];
  lines.push(`pub fn ${fnName}(name: &str) -> Option<ValueKindSet> {`);
  lines.push("    match &*name.to_ascii_lowercase() {");

  for (const [name, kinds] of entries) {
    const consts = kinds.map((k) => `ValueKindSet::${kindToConstName(k)}`);
    const combined = consts.join(" | ");
    const escaped = name.replaceAll("\\", "\\\\").replaceAll('"', '\\"');
    lines.push(`        "${escaped}" => Some(${combined}),`);
  }

  lines.push("        _ => None,");
  lines.push("    }");
  lines.push("}");
  return lines.join("\n");
}

async function main() {
  const args = process.argv.slice(2);

  const genDocIndex = args.indexOf("--gen-doc");
  if (genDocIndex !== -1) {
    const docPath = args[genDocIndex + 1];
    if (!docPath) {
      console.error("Usage: deno run main.ts --gen-doc <output-path>");
      process.exit(1);
    }
    const data = await loadKindData();
    const doc = generateKindDoc(data);
    await writeFile(docPath, doc);
    console.log(`Written value kind doc to ${docPath}`);
    return;
  }

  const genSchemaIndex = args.indexOf("--gen-schema");
  if (genSchemaIndex !== -1) {
    const schemaPath = args[genSchemaIndex + 1];
    if (!schemaPath) {
      console.error("Usage: deno run main.ts --gen-schema <output-path>");
      process.exit(1);
    }
    const data = await loadKindData();
    const schema = generateValueKindSchema(data);
    await writeFile(schemaPath, schema);
    console.log(`Written value kind schema to ${schemaPath}`);
    return;
  }

  const outPath = args[0];
  if (!outPath) {
    console.error("Usage: deno run main.ts <output-path>");
    console.error("       deno run main.ts --gen-doc <output-path>");
    process.exit(1);
  }

  const { allKinds, keywordMap, functionMap, dimensionUnitMap } = await loadKindData();

  if (allKinds.length > 128) {
    console.error(`Error: too many kinds (${allKinds.length}) for u128 bitflags`);
    process.exit(1);
  }

  assertUniqueConstNames([...allKinds, ...COMPOSITE_KINDS.map(({ kind }) => kind)]);

  const sections = [
    "// Generated by scripts/gen-value-kind-set/main.ts",
    "// Do not edit manually.",
    "",
    generateBitflags(allKinds),
    "",
    generateKindNames(allKinds),
    "",
    generateFromSyntaxComponentKind(),
    "",
    generateLookupKindByName(allKinds),
    "",
    generateLookupFn("lookup_keyword_kinds", keywordMap),
    "",
    generateLookupFn("lookup_function_kinds", functionMap),
    "",
    generateLookupFn("lookup_dimension_unit_kinds", dimensionUnitMap),
    "",
  ];

  const code = sections.join("\n");
  await writeFile(outPath, code);
  console.log(`Written ValueKindSet (${allKinds.length} kinds) + lookup functions to ${outPath}`);
}

if (import.meta.main) {
  await main();
}
