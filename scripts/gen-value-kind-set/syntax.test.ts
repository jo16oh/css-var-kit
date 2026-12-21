import assert from "node:assert/strict";
import { test } from "node:test";

import { collectValueTypes, standaloneKeywords, standaloneTypes } from "./syntax.ts";

const cases: [name: string, syntax: string, keywords: string[]][] = [
  ["alternatives", "a | b | <c>", ["a", "b"]],
  ["any-order options", "a || b", ["a", "b"]],
  ["a sequence of required terms", "a b", []],
  ["a sequence with one required term", "<x>? a b?", ["a"]],
  ["a sequence of optional terms", "a? b?", ["a", "b"]],
  ["required terms in any order", "a && b", []],
  ["an optional term in any order", "[ first | last ]? && baseline", ["baseline"]],
  ["a group that an optional option makes optional", "[ a? || b ] c", ["c"]],
  ["a group followed by a keyword", "[ shorter | longer ] hue", []],
  ["a multiplier that allows one", "[ <length> | auto ]{1,2}", ["auto"]],
  ["a multiplier that needs two", "[ start | end ]{2}", []],
  ["function arguments", "a | foo( b | c ) | foo(d)", ["a"]],
  ["quoted symbols", "'~' | a", ["a"]],
  ["an elision in the spec", "a | ...", ["a"]],
];

for (const [name, syntax, keywords] of cases) {
  void test(`standalone keywords of ${name}`, () => {
    assert.deepEqual(standaloneKeywords(syntax), keywords);
  });
}

void test("standalone types skip functions' arguments and incomplete parts", () => {
  assert.deepEqual(standaloneTypes("<a> | <b> <c> | foo( <d> ) | <e>?"), ["a", "e"]);
});

void test("value types are those reachable from a property", () => {
  const types = collectValueTypes({
    properties: [
      { name: "p", syntax: "<direct> | <'q'>" },
      { name: "q", syntax: "<f()> | <attr()>" },
    ],
    types: [
      { name: "direct", syntax: "<nested>" },
      { name: "nested", syntax: "a | <direct>" },
      { name: "argument", syntax: "b" },
      { name: "attribute", syntax: "c" },
      { name: "selector", syntax: "d" },
    ],
    functions: [
      { name: "f()", syntax: "f( <argument> )" },
      { name: "attr()", syntax: "attr( <attribute> )" },
    ],
  });
  assert.deepEqual([...types], ["direct", "nested", "argument"]);
});
