import { isDeepStrictEqual } from "node:util";

/*
 * How a returned value is compared with the stored answer. Both are parsed JSON, never text.
 * A question is listed here only when its statement leaves the order or the choice open.
 */

const canonical = (value: unknown) => JSON.stringify(value);
const sorted = (values: unknown[]) => [...values].sort((a, b) => (canonical(a) < canonical(b) ? -1 : canonical(a) > canonical(b) ? 1 : 0));
const isList = Array.isArray;

type Rule = (actual: unknown, expected: unknown, args: unknown[]) => boolean;

const anyOrder: Rule = (actual, expected) => isList(actual) && isList(expected) && isDeepStrictEqual(sorted(actual), sorted(expected));

/** Both the rows and the values inside each row may be in any order. */
const anyOrderNested: Rule = (actual, expected) => {
  if (!isList(actual) || !isList(expected) || !actual.every(isList) || !expected.every(isList)) return false;
  return anyOrder(actual.map((row) => sorted(row as unknown[])), expected.map((row) => sorted(row as unknown[])), []);
};

const RULES: Record<string, Rule> = {
  "two-sum": anyOrder,
  "two-sum-hashing": anyOrder,
  "intersection-of-two-arrays": anyOrder,
  "top-k-frequent-elements": anyOrder,
  "subdomain-visit-count": anyOrder,
  "3sum": anyOrderNested,
  "4sum": anyOrderNested,
  "group-anagrams": anyOrderNested,
  // Two separate lists, in this order; the values inside each may be in any order.
  "find-the-difference-of-two-arrays": (actual, expected) =>
    isList(actual) && isList(expected) && actual.length === expected.length && expected.every((row, i) => anyOrder(actual[i], row, [])),
  // Any arrangement with every even value before every odd value.
  "sort-array-by-parity": (actual, expected) =>
    anyOrder(actual, expected, []) && (actual as number[]).every((value, i, all) => i === 0 || Math.abs(all[i - 1]! % 2) <= Math.abs(value % 2)),
  // Any palindromic substring of the maximum length.
  "longest-palindromic-substring": (actual, expected, args) =>
    typeof actual === "string" && typeof expected === "string" && actual.length === expected.length
    && String(args[0]).includes(actual) && actual === [...actual].reverse().join("")
};

const FLOAT_TOLERANCE = 1e-5;

export function matches(options: { slug: string; returns?: string; actual: unknown; expected: unknown; args: unknown[] }): boolean {
  const { actual, expected } = options;
  const rule = RULES[options.slug];
  if (rule) return rule(actual, expected, options.args);
  if (options.returns === "float") {
    return typeof actual === "number" && typeof expected === "number" && Math.abs(actual - expected) <= FLOAT_TOLERANCE;
  }
  return isDeepStrictEqual(actual, expected);
}
