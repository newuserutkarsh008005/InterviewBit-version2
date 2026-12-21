// Binary trees through the real harness in all five languages: arguments are built into nodes and returned trees are written back level by level.
import { describe, expect, it } from "vitest";
import { judge } from "../src/modules/execution/judge.js";
import { generatedStarters } from "../src/modules/questions/starters.js";
import { bySlug, testsOf } from "./helpers/bank.js";
import { hasCompilers, hasRuntimes, localProvider } from "./helpers/local-provider.js";

type Language = "python" | "javascript" | "cpp" | "java" | "c";
const question = (slug: string) => { const record = bySlug(slug); return { ...record, testCases: testsOf(record) }; };
const run = (language: Language, slug: string, sourceCode: string) => judge(localProvider, { language, sourceCode, question: question(slug), tests: testsOf(bySlug(slug)) });
const native = (language: "cpp" | "java" | "c", slug: string, body: string) => run(language, slug, generatedStarters(question(slug))[language]!.replace("// Write your solution", body));

describe.skipIf(!hasCompilers)("binary trees in C++, Java and C", () => {
  it("returns a tree", async () => {
    expect((await native("cpp", "invert-binary-tree", "if (root) { auto l = root->left; root->left = invertTree(root->right); root->right = invertTree(l); } return root;")).verdict).toBe("Accepted");
    expect((await native("java", "invert-binary-tree", "if (root != null) { TreeNode l = root.left; root.left = invertTree(root.right); root.right = invertTree(l); } return root;")).verdict).toBe("Accepted");
    expect((await native("c", "invert-binary-tree", "if (root) { struct TreeNode* l = root->left; root->left = invertTree(root->right); root->right = invertTree(l); } return root;")).verdict).toBe("Accepted");
    expect((await native("cpp", "invert-binary-tree", "return root;")).verdict).toBe("Wrong Answer");
  }, 120_000);

  it("takes two trees", async () => {
    expect((await native("cpp", "same-tree", "if (!p || !q) return p == q; return p->val == q->val && isSameTree(p->left, q->left) && isSameTree(p->right, q->right);")).verdict).toBe("Accepted");
    expect((await native("java", "same-tree", "if (p == null || q == null) return p == q; return p.val == q.val && isSameTree(p.left, q.left) && isSameTree(p.right, q.right);")).verdict).toBe("Accepted");
    expect((await native("c", "same-tree", "if (!p || !q) return p == q; return p->val == q->val && isSameTree(p->left, q->left) && isSameTree(p->right, q->right);")).verdict).toBe("Accepted");
  }, 120_000);

  it("reports a returned cycle instead of walking it for ever", async () => {
    for (const [language, body] of [["cpp", "if (root) root->left = root; return root;"], ["java", "if (root != null) root.left = root; return root;"], ["c", "if (root) root->left = root; return root;"]] as const) {
      const result = await native(language, "invert-binary-tree", body);
      expect(result.tests.find((test) => test.verdict !== "Accepted")!.error).toContain("cycle");
    }
  }, 120_000);
});

describe.skipIf(!hasRuntimes)("binary trees in Python and JavaScript", () => {
  it("reports a returned cycle instead of walking it for ever", async () => {
    for (const [language, code] of [["python", "def invertTree(root):\n    if root: root.left = root\n    return root"], ["javascript", "function invertTree(root) { if (root) root.left = root; return root; }"]] as const) {
      const result = await run(language, "invert-binary-tree", code);
      expect(result.tests.find((test) => test.verdict !== "Accepted")!.error).toContain("cycle");
    }
  }, 60_000);
});
