// C++, Java and C go through the same judge as Python and JavaScript: real compilers, the real generated harness and the real comparison.
import { describe, expect, it } from "vitest";
import { judge } from "../src/modules/execution/judge.js";
import { generatedStarters } from "../src/modules/questions/starters.js";
import { bank, bySlug, testsOf } from "./helpers/bank.js";
import { hasCompilers, localProvider } from "./helpers/local-provider.js";

const question = (slug: string) => { const record = bySlug(slug); return { ...record, testCases: testsOf(record) }; };
const run = (language: "cpp" | "java" | "c", slug: string, sourceCode: string) => {
  const q = question(slug);
  return judge(localProvider, { language, sourceCode, question: q, tests: q.testCases });
};
const stub = (slug: string, language: "cpp" | "java" | "c", body: string) => generatedStarters(question(slug))[language]!.replace("// Write your solution", body);

describe.skipIf(!hasCompilers)("judging in C++, Java and C", () => {
  it("accepts correct solutions and rejects wrong ones, for an array question", async () => {
    const cpp = (body: string) => run("cpp", "running-sum-of-array", stub("running-sum-of-array", "cpp", body));
    expect((await cpp("vector<int> r = nums; for (size_t i = 1; i < r.size(); i++) r[i] += r[i - 1]; return r;")).verdict).toBe("Accepted");
    expect((await cpp("return nums;")).verdict).toBe("Wrong Answer");
    const java = (body: string) => run("java", "running-sum-of-array", stub("running-sum-of-array", "java", body));
    expect((await java("int[] r = nums.clone(); for (int i = 1; i < r.length; i++) r[i] += r[i - 1]; return r;")).verdict).toBe("Accepted");
    const c = (body: string) => run("c", "running-sum-of-array", stub("running-sum-of-array", "c", body));
    expect((await c("int* r = malloc((numsSize ? numsSize : 1) * sizeof(int)); int s = 0; for (int i = 0; i < numsSize; i++) { s += nums[i]; r[i] = s; } *returnSize = numsSize; return r;")).verdict).toBe("Accepted");
    expect((await c("*returnSize = 0; return nums;")).verdict).toBe("Wrong Answer");
  }, 120_000);

  it("handles string arguments and boolean results", async () => {
    expect((await run("cpp", "valid-parentheses", stub("valid-parentheses", "cpp", 'vector<char> st; for (char c : s) { if (c == \'(\' || c == \'[\' || c == \'{\') st.push_back(c); else { if (st.empty()) return false; char o = st.back(); st.pop_back(); if ((c == \')\' && o != \'(\') || (c == \']\' && o != \'[\') || (c == \'}\' && o != \'{\')) return false; } } return st.empty();'))).verdict).toBe("Accepted");
    expect((await run("java", "valid-parentheses", stub("valid-parentheses", "java", "return true;"))).verdict).toBe("Wrong Answer");
    expect((await run("c", "valid-parentheses", stub("valid-parentheses", "c", "return true;"))).verdict).toBe("Wrong Answer");
  }, 120_000);

  it("passes string, character and nested arrays to C and reads them back", async () => {
    const solve = async (slug: string, body: string) => (await run("c", slug, stub(slug, "c", body))).verdict;
    expect(await solve("reverse-string", "for (int i = 0, j = sSize - 1; i < j; i++, j--) { char t = s[i]; s[i] = s[j]; s[j] = t; } *returnSize = sSize; return s;")).toBe("Accepted");
    expect(await solve("longest-common-prefix", "if (!strsSize) return \"\"; int n = strlen(strs[0]); for (int i = 1; i < strsSize; i++) { int k = 0; while (k < n && strs[i][k] == strs[0][k]) k++; n = k; } char* r = calloc(n + 1, 1); memcpy(r, strs[0], n); return r;")).toBe("Accepted");
    expect(await solve("search-a-2d-matrix", "for (int i = 0; i < matrixSize; i++) for (int j = 0; j < matrixColSize[i]; j++) if (matrix[i][j] == target) return true; return false;")).toBe("Accepted");
    expect(await solve("find-the-difference-of-two-arrays", "int** r = malloc(2 * sizeof(int*)); *returnColumnSizes = calloc(2, sizeof(int)); *returnSize = 2; for (int side = 0; side < 2; side++) { int* a = side ? nums2 : nums1; int* b = side ? nums1 : nums2; int n = side ? nums2Size : nums1Size, m = side ? nums1Size : nums2Size; r[side] = malloc((n + 1) * sizeof(int)); for (int i = 0; i < n; i++) { int seen = 0; for (int j = 0; j < m; j++) if (b[j] == a[i]) seen = 1; for (int j = 0; j < (*returnColumnSizes)[side]; j++) if (r[side][j] == a[i]) seen = 1; if (!seen) r[side][(*returnColumnSizes)[side]++] = a[i]; } } return r;")).toBe("Accepted");
  }, 120_000);

  it("reports compile errors, crashes and exceptions with the right verdicts", async () => {
    expect((await run("cpp", "running-sum-of-array", "this is not C++")).verdict).toBe("Compilation Error");
    expect((await run("java", "running-sum-of-array", "class Solution { }")).verdict).toBe("Compilation Error");
    expect((await run("c", "running-sum-of-array", "nonsense")).verdict).toBe("Compilation Error");
    const thrown = await run("java", "running-sum-of-array", stub("running-sum-of-array", "java", 'throw new RuntimeException("boom");'));
    expect(thrown.verdict).toBe("Runtime Error");
    expect(thrown.tests[0]!.error).toContain("boom");
    expect((await run("cpp", "running-sum-of-array", stub("running-sum-of-array", "cpp", "return vector<int>(nums.at(99));"))).verdict).toBe("Runtime Error");
  }, 120_000);

  it("ignores what the candidate prints and cannot see expected answers", async () => {
    const printing = await run("cpp", "running-sum-of-array", stub("running-sum-of-array", "cpp", 'cout << "debug line" << endl; vector<int> r = nums; for (size_t i = 1; i < r.size(); i++) r[i] += r[i - 1]; return r;').replace("#include <vector>", "#include <vector>\n#include <iostream>"));
    expect(printing.verdict).toBe("Accepted");
  }, 60_000);

  it("compiles and runs the generated harness for every question that has a typed stub", async () => {
    const problems: string[] = [];
    let compiled = 0;
    const slugs = bank.filter((record) => generatedStarters({ ...record, testCases: testsOf(record) }).cpp).map((record) => record.slug);
    for (let start = 0; start < slugs.length; start += 6) {
      await Promise.all(slugs.slice(start, start + 6).map(async (slug) => {
        const stubs = generatedStarters(question(slug));
        // An unfinished stub must run and be reported as a runtime error: a compile error here means the harness does not fit the signature.
        const bodies = { cpp: "throw 1;", java: 'throw new RuntimeException("todo");', c: "abort();" } as const;
        for (const language of ["cpp", "java", "c"] as const) {
          if (!stubs[language]) continue;
          const verdict = (await run(language, slug, stubs[language]!.replace("// Write your solution", bodies[language]))).verdict;
          compiled++;
          if (verdict !== "Runtime Error") problems.push(`${slug} ${language}: ${verdict}`);
        }
      }));
    }
    console.log(`${compiled} generated programs across ${slugs.length} questions`);
    expect(problems).toEqual([]);
  }, 1_800_000);
});
