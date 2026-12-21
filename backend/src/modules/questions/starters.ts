/*
 * Starter code for C, C++ and Java, derived from the stored signature. Python and JavaScript starters are stored in the database and
 * always win; this only fills languages that have none. A type is used only when it is stored (signature.params) or can be read off
 * every stored test input. When a type cannot be established the language is left out for that question, never guessed.
 */
type Param = { name: string; type: string };

const shapeOf = (value: unknown): string | null => {
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "float";
  if (typeof value === "string") return "string";
  if (Array.isArray(value)) {
    const inner = new Set(value.map(shapeOf));
    return inner.size === 1 && !inner.has(null) ? `${[...inner][0]}[]` : null;
  }
  return null;
};

/** Parameters with types: stored `params`, or the `parameters` name list typed from the test inputs when they agree. */
export function typedParameters(signature: any, tests: any[]): Param[] | null {
  if (Array.isArray(signature?.params) && signature.params.every((p: any) => p?.name && p?.type)) return signature.params.map((p: any) => ({ name: String(p.name), type: String(p.type) }));
  const names = typeof signature?.parameters === "string" ? signature.parameters.split(",").map((n: string) => n.trim()).filter(Boolean) : [];
  if (!names.length || !tests.length) return null;
  const types: string[] = [];
  for (const [index, name] of names.entries()) {
    const seen = new Set(tests.map((test) => {
      const args = test.args ?? test.input;
      const value = Array.isArray(args) ? args[index] : args?.[name];
      // An empty array shows no element type, so it says nothing either way; every other value must agree.
      return Array.isArray(value) && value.length === 0 ? "empty" : shapeOf(value);
    }));
    seen.delete("empty");
    if (seen.size !== 1 || seen.has(null)) return null;
    types.push([...seen][0]!);
  }
  return names.map((name: string, index: number) => ({ name, type: types[index]! }));
}

const SCALAR = {
  integer: { cpp: "int", java: "int", c: "int" }, number: { cpp: "int", java: "int", c: "int" }, float: { cpp: "double", java: "double", c: "double" },
  boolean: { cpp: "bool", java: "boolean", c: "bool" }, string: { cpp: "string", java: "String", c: "char*" }, character: { cpp: "char", java: "char", c: "char" }
} as const;
export type Lang = "cpp" | "java" | "c";
/** A binary tree. Stored tests give it in level order with null for a missing child, for example [1,null,2]. */
export const TREE = "TreeNode";
const TREE_TYPE = { cpp: "TreeNode*", java: "TreeNode", c: "struct TreeNode*" } as const;

export const usesTrees = (types: { params: Array<{ type: string }>; returns: string }) => types.returns === TREE || types.params.some((param) => param.type === TREE);

/** The node class every program with a tree in its signature is given, so the candidate never declares it. */
export const TREE_DEFINITION = {
  python: `class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right
`,
  javascript: `function TreeNode(val, left, right) {
  this.val = val === undefined ? 0 : val;
  this.left = left === undefined ? null : left;
  this.right = right === undefined ? null : right;
}
`,
  cpp: `struct TreeNode {
    int val;
    TreeNode* left;
    TreeNode* right;
    TreeNode() : val(0), left(nullptr), right(nullptr) {}
    TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
    TreeNode(int x, TreeNode* l, TreeNode* r) : val(x), left(l), right(r) {}
};
`,
  java: `class TreeNode {
    int val;
    TreeNode left;
    TreeNode right;
    TreeNode() {}
    TreeNode(int val) { this.val = val; }
    TreeNode(int val, TreeNode left, TreeNode right) { this.val = val; this.left = left; this.right = right; }
}
`,
  c: `struct TreeNode {
    int val;
    struct TreeNode* left;
    struct TreeNode* right;
};
`
} as const;
/** The same definition as a comment at the top of a starter, so the candidate can see the fields. */
export const treeComment = (language: keyof typeof TREE_DEFINITION) => {
  const mark = language === "python" ? "#" : "//";
  return `${mark} TreeNode is already defined:\n${TREE_DEFINITION[language].trimEnd().split("\n").map((line) => `${mark} ${line}`).join("\n")}\n\n`;
};
const WIDE = { cpp: "long long", java: "long", c: "long long" } as const;

/** True when any stored integer does not fit in 32 bits, so the stubs must use a 64-bit integer. */
export function needsWideIntegers(tests: any[]): boolean {
  const wide = (value: unknown): boolean => typeof value === "number" ? Number.isInteger(value) && Math.abs(value) > 2 ** 31 - 1 : Array.isArray(value) ? value.some(wide) : value && typeof value === "object" ? Object.values(value).some(wide) : false;
  return tests.some((test) => wide(test.args ?? test.input) || wide(test.expected ?? test.expectedOutput));
}

/** The element types of the stored signature, or null when they cannot be established. Shared by the starters and the judge. */
export function resolveTypes(question: { signature?: any; testCases?: any[] }): { params: Param[]; returns: string; wide: boolean } | null {
  const tests = question.testCases ?? [];
  const params = typedParameters(question.signature, tests);
  let returns = question.signature?.returns;
  // "mixed[]" names no element type; read it from the expected outputs only when they all agree.
  if (returns === "mixed[]") {
    const seen = new Set(tests.map((test) => { const value = test.expected ?? test.expectedOutput; return Array.isArray(value) && value.length === 0 ? "empty" : shapeOf(value); }));
    seen.delete("empty");
    returns = seen.size === 1 && !seen.has(null) ? [...seen][0] : undefined;
  }
  return params && returns ? { params, returns: String(returns), wide: needsWideIntegers(tests) } : null;
}

export function render(type: string, lang: Lang, wide = false): string | null {
  // Only a single tree is supported, not an array of trees.
  if (type === TREE) return TREE_TYPE[lang];
  const depth = (type.match(/\[\]/g) ?? []).length;
  const name = type.replace(/\[\]/g, "");
  const base = (wide && (name === "integer" || name === "number") ? WIDE[lang] : undefined) ?? SCALAR[name as keyof typeof SCALAR]?.[lang];
  if (!base) return null;
  if (lang === "cpp") return "vector<".repeat(depth) + base + ">".repeat(depth);
  if (lang === "java") return base + "[]".repeat(depth);
  // C arrays are pointers; their lengths are passed alongside (see generatedStarters), and only two levels are supported.
  return depth <= 2 ? base + "*".repeat(depth) : null;
}

export function generatedStarters(question: { functionName?: string; signature?: any; testCases?: any[] }): Record<string, string> {
  const name = question.functionName;
  const types = resolveTypes(question);
  if (!name || !/^[A-Za-z_]\w*$/.test(name) || !types) return {};
  const { params, returns, wide } = types;
  const out: Record<string, string> = {};

  const cppRet = render(returns, "cpp", wide), javaRet = render(returns, "java", wide), cRet = render(returns, "c", wide);
  const cppParams = params.map((p) => render(p.type, "cpp", wide)), javaParams = params.map((p) => render(p.type, "java", wide)), cParams = params.map((p) => render(p.type, "c", wide));

  if (cppRet && cppParams.every(Boolean)) {
    out.cpp = `#include <vector>\n#include <string>\nusing namespace std;\n\n${cppRet} ${name}(${params.map((p, i) => `${cppParams[i]!.startsWith("vector") ? "const " + cppParams[i] + "&" : cppParams[i]} ${p.name}`).join(", ")}) {\n    // Write your solution\n}\n`;
  }
  if (javaRet && javaParams.every(Boolean)) {
    out.java = `class Solution {\n    public ${javaRet} ${name}(${params.map((p, i) => `${javaParams[i]} ${p.name}`).join(", ")}) {\n        // Write your solution\n    }\n}\n`;
  }
  // C has no lengths for arrays, so each array parameter is followed by its size (and row sizes when nested), and an array result by out-parameters.
  if (cRet && cParams.every(Boolean)) {
    const depthOf = (type: string) => (type.match(/\[\]/g) ?? []).length;
    const list = params.map((p, i) => {
      const depth = depthOf(p.type);
      return `${cParams[i]} ${p.name}` + (depth ? `, int ${p.name}Size` : "") + (depth === 2 ? `, int* ${p.name}ColSize` : "");
    });
    if (depthOf(returns)) list.push("int* returnSize");
    if (depthOf(returns) === 2) list.push("int** returnColumnSizes");
    out.c = `#include <stdbool.h>\n#include <stdlib.h>\n#include <string.h>\n\n${cRet} ${name}(${list.join(", ")}) {\n    // Write your solution\n}\n`;
  }
  if (usesTrees(types)) for (const language of Object.keys(out) as Lang[]) out[language] = treeComment(language) + out[language];
  return out;
}
