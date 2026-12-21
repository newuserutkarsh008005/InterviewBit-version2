/*
 * Judging for C, C++ and Java. The candidate's function is followed by a generated main() that reads every test's arguments from stdin,
 * calls the function once per test and prints each result. Both sides use one plain token format, so no JSON library is needed in the
 * candidate's language: integers and floats as text, booleans as 0/1, strings as hex of their UTF-8 bytes ("-" when empty), arrays as
 * a count followed by their elements, and binary trees as a count followed by their level-order values with "N" for a missing child. Types come from the stored signature (see questions/starters.ts). Expected answers never leave
 * this server: the results are decoded here and compared by compare.ts exactly as for Python and JavaScript.
 */
import { UnjudgeableQuestionError } from "./errors.js";
import { render, TREE, TREE_DEFINITION, usesTrees, type Lang } from "../questions/starters.js";

type Param = { name: string; type: string };
export type NativeTypes = { params: Param[]; returns: string; wide: boolean };
export type NativeLanguage = Lang;
export const isNativeLanguage = (language: string): language is NativeLanguage => language === "c" || language === "cpp" || language === "java";

const split = (type: string) => ({ base: type.replace(/\[\]/g, ""), depth: (type.match(/\[\]/g) ?? []).length });
const unjudgeable = (message: string) => new UnjudgeableQuestionError(message);
const hex = (text: string) => Buffer.from(text, "utf8").toString("hex") || "-";
const unhex = (token: string) => (token === "-" ? "" : Buffer.from(token, "hex").toString("utf8"));
/** The most entries a returned tree may have; a tree with a cycle stops here. */
export const MAX_TREE_ENTRIES = 100_000;
const TREE_TOO_LARGE = "Returned a tree that is too large or contains a cycle";

/* ---------- arguments: server -> program ---------- */

function encode(value: unknown, type: string, out: string[]) {
  if (type.endsWith("[]")) {
    if (!Array.isArray(value)) throw unjudgeable("A test argument is not an array");
    out.push(String(value.length));
    for (const item of value) encode(item, type.slice(0, -2), out);
    return;
  }
  const bad = () => unjudgeable(`A test argument does not match the type ${type}`);
  switch (type) {
    case TREE:
      if (!Array.isArray(value) || !value.every((v) => v === null || Number.isInteger(v))) throw bad();
      out.push(String(value.length), ...value.map((v) => (v === null ? "N" : String(v))));
      return;
    case "integer": case "number": if (typeof value !== "number" || !Number.isInteger(value)) throw bad(); out.push(String(value)); return;
    case "float": if (typeof value !== "number" || !Number.isFinite(value)) throw bad(); out.push(String(value)); return;
    case "boolean": if (typeof value !== "boolean") throw bad(); out.push(value ? "1" : "0"); return;
    case "string": if (typeof value !== "string") throw bad(); out.push(hex(value)); return;
    case "character": if (typeof value !== "string" || value.length !== 1) throw bad(); out.push(String(value.charCodeAt(0))); return;
    default: throw bad();
  }
}

export function encodeCases(params: Param[], cases: unknown[][]): string {
  const out = [String(cases.length)];
  for (const args of cases) {
    if (args.length !== params.length) throw unjudgeable("Test arguments do not match the function signature");
    params.forEach((param, index) => encode(args[index], param.type, out));
  }
  return out.join(" ");
}

/* ---------- results: program -> server ---------- */

function decode(tokens: string[], at: { i: number }, type: string): unknown {
  const token = () => { const t = tokens[at.i++]; if (t === undefined) throw new Error("short"); return t; };
  if (type.endsWith("[]")) {
    const count = Number(token());
    if (!Number.isInteger(count) || count < 0 || count > 5_000_000) throw new Error("count");
    return Array.from({ length: count }, () => decode(tokens, at, type.slice(0, -2)));
  }
  switch (type) {
    case TREE: {
      const count = Number(token());
      if (!Number.isInteger(count) || count < 0) throw new Error("count");
      if (count > MAX_TREE_ENTRIES) throw new Error(TREE_TOO_LARGE);
      return Array.from({ length: count }, () => { const t = token(); if (t === "N") return null; const n = Number(t); if (!Number.isInteger(n)) throw new Error("int"); return n; });
    }
    case "integer": case "number": { const n = Number(token()); if (!Number.isInteger(n)) throw new Error("int"); return n; }
    case "float": { const n = Number(token()); if (!Number.isFinite(n)) throw new Error("Returned a non-finite number"); return n; }
    case "boolean": return token() === "1";
    case "string": return unhex(token());
    case "character": return String.fromCharCode(Number(token()));
    default: throw new Error("type");
  }
}

export type NativeCaseResult = { ok: boolean; value?: unknown; error?: string };

export function readNativeResults(output: string, marker: string, returns: string): NativeCaseResult[] | null {
  const line = output.split("\n").reverse().find((text) => text.startsWith(marker));
  if (!line) return null;
  return line.slice(marker.length).split(";").filter((part) => part.length).map((part) => {
    const [status, ...tokens] = part.trim().split(" ");
    if (status === "ER") return { ok: false, error: unhex(tokens[0] ?? "-").slice(0, 500) };
    try {
      const at = { i: 0 };
      const value = decode(tokens, at, returns);
      return at.i === tokens.length ? { ok: true, value } : { ok: false, error: "The returned value has the wrong shape" };
    } catch (error) {
      return { ok: false, error: error instanceof Error && error.message.startsWith("Returned") ? error.message : "The returned value could not be read as " + returns };
    }
  });
}

/* ---------- generated programs ---------- */

const typeOf = (type: string, lang: Lang, wide: boolean) => {
  const rendered = render(type, lang, wide);
  if (!rendered) throw unjudgeable(`${type} cannot be used in ${lang}`);
  return rendered;
};

// Trees are read and written level by level; trailing missing children are not written, matching how tests store them.
const cppTree = () => `static void rd(TreeNode*& root) { size_t n; std::cin >> n; std::vector<TreeNode*> a(n, nullptr); for (size_t i = 0; i < n; i++) { std::string t; std::cin >> t; if (t != "N") a[i] = new TreeNode(std::stoi(t)); } size_t c = 1; for (size_t i = 0; i < n && c < n; i++) { if (!a[i]) continue; a[i]->left = a[c++]; if (c < n) a[i]->right = a[c++]; } root = n ? a[0] : nullptr; }
static void wr(std::ostringstream& o, TreeNode* root) { std::vector<TreeNode*> q{root}; size_t last = 0; for (size_t i = 0; i < q.size() && q.size() <= ${2 * MAX_TREE_ENTRIES + 1}; i++) if (q[i]) { last = i + 1; q.push_back(q[i]->left); q.push_back(q[i]->right); } if (q.size() > ${2 * MAX_TREE_ENTRIES + 1}) { o << ${MAX_TREE_ENTRIES + 1}; return; } o << last; for (size_t i = 0; i < last; i++) { if (q[i]) o << ' ' << q[i]->val; else o << " N"; } }
`;

function cppProgram(user: string, name: string, types: NativeTypes, marker: string) {
  const decls = types.params.map((p, i) => `${typeOf(p.type, "cpp", types.wide)} a${i}; ibh::rd(a${i});`).join("\n    ");
  const call = types.params.map((_, i) => `a${i}`).join(", ");
  const trees = usesTrees(types);
  return `${trees ? TREE_DEFINITION.cpp : ""}${user}

#include <iostream>
#include <sstream>
#include <string>
#include <vector>
#include <exception>
#include <type_traits>
namespace ibh {
static std::string enc(const std::string& s) { static const char* d = "0123456789abcdef"; if (s.empty()) return "-"; std::string o; for (unsigned char c : s) { o += d[c >> 4]; o += d[c & 15]; } return o; }
static std::string dec(const std::string& h) { std::string o; if (h == "-") return o; auto v = [](char c) { return c <= '9' ? c - '0' : c - 'a' + 10; }; for (size_t i = 0; i + 1 < h.size(); i += 2) o += (char)(v(h[i]) * 16 + v(h[i + 1])); return o; }
template <class T> void rd(T& v) { if constexpr (std::is_same_v<T, bool> || std::is_same_v<T, char>) { int x; std::cin >> x; v = (T)x; } else { std::cin >> v; } }
inline void rd(std::string& v) { std::string h; std::cin >> h; v = dec(h); }
template <class T> void rd(std::vector<T>& v) { size_t n; std::cin >> n; v.assign(n, T()); for (size_t i = 0; i < n; i++) rd(v[i]); }
template <class T> void wr(std::ostringstream& o, const T& v) { if constexpr (std::is_same_v<T, bool>) o << (v ? 1 : 0); else if constexpr (std::is_same_v<T, char>) o << (int)v; else if constexpr (std::is_floating_point_v<T>) { o.precision(17); o << v; } else o << v; }
inline void wr(std::ostringstream& o, const std::string& v) { o << enc(v); }
template <class T> void wr(std::ostringstream& o, const std::vector<T>& v) { o << v.size(); for (const auto& e : v) { o << ' '; wr(o, e); } }
${trees ? cppTree() : ""}}
int main() {
  int n; std::cin >> n;
  std::ostringstream o;
  for (int i = 0; i < n; i++) {
    ${decls}
    try { auto r = ${name}(${call}); o << "OK "; ibh::wr(o, r); }
    catch (const std::exception& e) { o << "ER " << ibh::enc(e.what()); }
    catch (...) { o << "ER " << ibh::enc("exception"); }
    o << ';';
  }
  std::cout << "\\n" << "${marker}" << o.str() << "\\n" << std::flush;
  return 0;
}
`;
}

function javaMethods(types: NativeTypes) {
  const wanted = new Set<string>();
  const want = (type: string) => { wanted.add(type); if (type.endsWith("[]")) want(type.slice(0, -2)); };
  types.params.forEach((p) => want(p.type)); want(types.returns);
  const id = (type: string) => { const { base, depth } = split(type); return base + "_a".repeat(depth); };
  const java = (type: string) => typeOf(type, "java", types.wide);
  let code = "";
  for (const type of wanted) {
    const { base, depth } = split(type);
    const name = id(type);
    if (type === TREE) {
      code += `  static TreeNode r_${name}() { int n = Integer.parseInt(next()); TreeNode[] a = new TreeNode[n]; for (int i = 0; i < n; i++) { String t = next(); if (!t.equals("N")) a[i] = new TreeNode(Integer.parseInt(t)); } for (int i = 0, c = 1; i < n && c < n; i++) { if (a[i] == null) continue; a[i].left = a[c++]; if (c < n) a[i].right = a[c++]; } return n == 0 ? null : a[0]; }\n`;
      code += `  static void w_${name}(StringBuilder sb, TreeNode root) { ArrayList<TreeNode> q = new ArrayList<>(); q.add(root); int last = 0; for (int i = 0; i < q.size() && q.size() <= ${2 * MAX_TREE_ENTRIES + 1}; i++) { TreeNode x = q.get(i); if (x != null) { last = i + 1; q.add(x.left); q.add(x.right); } } if (q.size() > ${2 * MAX_TREE_ENTRIES + 1}) { sb.append(${MAX_TREE_ENTRIES + 1}); return; } sb.append(last); for (int i = 0; i < last; i++) { sb.append(' '); if (q.get(i) == null) sb.append('N'); else sb.append(q.get(i).val); } }\n`;
    } else if (depth === 0) {
      const read = { integer: types.wide ? "Long.parseLong(next())" : "(int) Long.parseLong(next())", number: types.wide ? "Long.parseLong(next())" : "(int) Long.parseLong(next())", float: "Double.parseDouble(next())", boolean: 'next().equals("1")', string: "dec(next())", character: "(char) Integer.parseInt(next())" }[base];
      const write = { integer: "sb.append(v)", number: "sb.append(v)", float: "sb.append(v)", boolean: 'sb.append(v ? "1" : "0")', string: "sb.append(enc(v))", character: "sb.append((int) v)" }[base];
      if (!read || !write) throw unjudgeable(`${type} cannot be used in java`);
      code += `  static ${java(type)} r_${name}() { return ${read}; }\n  static void w_${name}(StringBuilder sb, ${java(type)} v) { ${write}; }\n`;
    } else {
      const element = type.slice(0, -2);
      code += `  static ${java(type)} r_${name}() { int n = Integer.parseInt(next()); ${java(type)} a = new ${java(base)}[n]${"[]".repeat(depth - 1)}; for (int i = 0; i < n; i++) a[i] = r_${id(element)}(); return a; }\n`;
      code += `  static void w_${name}(StringBuilder sb, ${java(type)} v) { sb.append(v.length); for (int i = 0; i < v.length; i++) { sb.append(' '); w_${id(element)}(sb, v[i]); } }\n`;
    }
  }
  return { code, id, java };
}

function javaProgram(user: string, name: string, types: NativeTypes, marker: string) {
  const { code, id, java } = javaMethods(types);
  const decls = types.params.map((p, i) => `${java(p.type)} a${i} = r_${id(p.type)}();`).join(" ");
  const call = types.params.map((_, i) => `a${i}`).join(", ");
  return `import java.util.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
${usesTrees(types) ? TREE_DEFINITION.java : ""}${user}

public class Main {
  static String[] T; static int P = 0;
  static String next() { return T[P++]; }
  static String dec(String h) { if (h.equals("-")) return ""; byte[] b = new byte[h.length() / 2]; for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16); return new String(b, StandardCharsets.UTF_8); }
  static String enc(String s) { if (s.isEmpty()) return "-"; StringBuilder sb = new StringBuilder(); for (byte x : s.getBytes(StandardCharsets.UTF_8)) sb.append(String.format("%02x", x & 0xff)); return sb.toString(); }
${code}  public static void main(String[] args) throws Exception {
    String all = new String(System.in.readAllBytes(), StandardCharsets.UTF_8).trim();
    T = all.isEmpty() ? new String[0] : all.split("\\\\s+");
    int n = Integer.parseInt(next());
    StringBuilder o = new StringBuilder();
    for (int i = 0; i < n; i++) {
      ${decls}
      try { ${java(types.returns)} r = new Solution().${name}(${call}); o.append("OK "); w_${id(types.returns)}(o, r); }
      catch (Throwable e) { o.append("ER ").append(enc(String.valueOf(e))); }
      o.append(';');
    }
    System.out.print("\\n" + "${marker}" + o + "\\n");
    System.out.flush();
  }
}
`;
}

const cTree = () => `static struct TreeNode* ib_tree(void) { int n = (int) ib_ll(); struct TreeNode** a = (struct TreeNode**) calloc((size_t) n + 1, sizeof(struct TreeNode*)); for (int i = 0; i < n; i++) { char* t = ib_tok(); if (strcmp(t, "N")) { a[i] = (struct TreeNode*) calloc(1, sizeof(struct TreeNode)); a[i]->val = atoi(t); } free(t); } for (int i = 0, c = 1; i < n && c < n; i++) { if (!a[i]) continue; a[i]->left = a[c++]; if (c < n) a[i]->right = a[c++]; } struct TreeNode* root = n ? a[0] : NULL; free(a); return root; }
static void ib_put_tree(struct TreeNode* root) { size_t max = ${2 * MAX_TREE_ENTRIES + 3}, len = 1, last = 0; struct TreeNode** q = (struct TreeNode**) malloc(max * sizeof(struct TreeNode*)); q[0] = root; for (size_t i = 0; i < len && len + 2 <= max; i++) if (q[i]) { last = i + 1; q[len++] = q[i]->left; q[len++] = q[i]->right; } if (len + 2 > max) { ib_put("%d", ${MAX_TREE_ENTRIES + 1}); free(q); return; } ib_put("%zu", last); for (size_t i = 0; i < last; i++) { if (q[i]) ib_put(" %d", q[i]->val); else ib_put(" N"); } free(q); }
`;

function cProgram(user: string, name: string, types: NativeTypes, marker: string) {
  const scalar = (type: string) => typeOf(type, "c", types.wide);
  const read = (base: string) => base === "string" ? "ib_str()" : base === "float" ? "ib_dbl()" : base === "boolean" ? "(ib_ll() != 0)" : `(${scalar(base)}) ib_ll()`;
  // malloc(0) may return NULL, and the spare slot keeps a character array terminated.
  const alloc = (target: string, type: string, size: string) => `${target} = (${type}*) calloc((size_t) ${size} + 1, sizeof(${type}));`;
  const decls = types.params.map((p, i) => {
    const { base, depth } = split(p.type);
    if (depth > 2) throw unjudgeable(`${p.type} cannot be used in c`);
    const t = scalar(base);
    if (base === TREE) return `${t} a${i} = ib_tree();`;
    if (depth === 0) return `${t} a${i} = ${read(base)};`;
    const size = `int a${i}Size = (int) ib_ll();`;
    if (depth === 1) return `${size} ${alloc(`${t}* a${i}`, t, `a${i}Size`)} for (int k = 0; k < a${i}Size; k++) a${i}[k] = ${read(base)};`;
    return `${size} ${alloc(`${t}** a${i}`, `${t}*`, `a${i}Size`)} ${alloc(`int* a${i}ColSize`, "int", `a${i}Size`)} for (int k = 0; k < a${i}Size; k++) { a${i}ColSize[k] = (int) ib_ll(); ${alloc(`a${i}[k]`, t, `a${i}ColSize[k]`)} for (int j = 0; j < a${i}ColSize[k]; j++) a${i}[k][j] = ${read(base)}; }`;
  }).join("\n    ");
  const args = types.params.map((p, i) => [`a${i}`, `a${i}Size`, `a${i}ColSize`].slice(0, split(p.type).depth + 1).join(", "));
  const ret = split(types.returns);
  if (ret.depth > 2) throw unjudgeable(`${types.returns} cannot be used in c`);
  const put = (value: string) => ret.base === "string" ? `ib_hex(${value});` : ret.base === "float" ? `ib_put("%.17g", (double) ${value});` : ret.base === "boolean" || ret.base === "character" ? `ib_put("%d", (int) ${value});` : `ib_put("%lld", (long long) ${value});`;
  const t = scalar(ret.base);
  const call = types.returns === TREE
    ? `${t} r = ${name}(${args.join(", ")}); ib_put("OK "); ib_put_tree(r);`
    : ret.depth === 0
    ? `${t} r = ${name}(${args.join(", ")}); ib_put("OK "); ${put("r")}`
    : ret.depth === 1
      ? `int rs = 0; ${t}* r = ${name}(${[...args, "&rs"].join(", ")}); ib_put("OK %d", rs); for (int k = 0; k < rs; k++) { ib_put(" "); ${put("r[k]")} }`
      : `int rs = 0; int* rc = NULL; ${t}** r = ${name}(${[...args, "&rs", "&rc"].join(", ")}); ib_put("OK %d", rs); for (int k = 0; k < rs; k++) { ib_put(" %d", rc[k]); for (int j = 0; j < rc[k]; j++) { ib_put(" "); ${put("r[k][j]")} } }`;
  const trees = usesTrees(types);
  return `${trees ? TREE_DEFINITION.c : ""}${user}

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <stdbool.h>
static char* ib_tok(void) { size_t cap = 64, len = 0; char* b = (char*) malloc(cap); int c; while ((c = getchar()) != EOF && (c == ' ' || c == '\\n' || c == '\\r' || c == '\\t')); while (c != EOF && !(c == ' ' || c == '\\n' || c == '\\r' || c == '\\t')) { if (len + 1 >= cap) { cap *= 2; b = (char*) realloc(b, cap); } b[len++] = (char) c; c = getchar(); } b[len] = 0; return b; }
static long long ib_ll(void) { char* t = ib_tok(); long long v = strtoll(t, NULL, 10); free(t); return v; }
static double ib_dbl(void) { char* t = ib_tok(); double v = strtod(t, NULL); free(t); return v; }
static int ib_nib(char c) { return c <= '9' ? c - '0' : c - 'a' + 10; }
static char* ib_str(void) { char* t = ib_tok(); size_t n = strlen(t); char* o; if (n == 1 && t[0] == '-') { o = (char*) malloc(1); o[0] = 0; free(t); return o; } o = (char*) malloc(n / 2 + 1); for (size_t i = 0; i + 1 < n; i += 2) o[i / 2] = (char) (ib_nib(t[i]) * 16 + ib_nib(t[i + 1])); o[n / 2] = 0; free(t); return o; }
static char* ib_buf; static size_t ib_len, ib_cap;
static void ib_put(const char* f, ...) { char tmp[512]; va_list a; va_start(a, f); int n = vsnprintf(tmp, sizeof tmp, f, a); va_end(a); if (n < 0) return; if (ib_len + (size_t) n + 1 > ib_cap) { ib_cap = (ib_len + (size_t) n + 1) * 2; ib_buf = (char*) realloc(ib_buf, ib_cap); } memcpy(ib_buf + ib_len, tmp, (size_t) n); ib_len += (size_t) n; ib_buf[ib_len] = 0; }
static void ib_hex(const char* s) { size_t n = strlen(s); if (!n) { ib_put("-"); return; } for (size_t i = 0; i < n; i++) ib_put("%02x", (unsigned char) s[i]); }
${trees ? cTree() : ""}int main(void) {
  int n = (int) ib_ll();
  for (int i = 0; i < n; i++) {
    ${decls}
    ${call}
    ib_put(";");
  }
  printf("\\n${marker}%s\\n", ib_buf ? ib_buf : "");
  fflush(stdout);
  return 0;
}
`;
}

export function buildNativeProgram(language: NativeLanguage, userCode: string, functionName: string, types: NativeTypes, marker: string): string {
  if (!/^[A-Za-z_]\w*$/.test(functionName)) throw unjudgeable("Invalid function name");
  if (language === "cpp") return cppProgram(userCode, functionName, types, marker);
  if (language === "java") return javaProgram(userCode, functionName, types, marker);
  return cProgram(userCode, functionName, types, marker);
}
