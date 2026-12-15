import { describe, expect, it } from "vitest";
import { ALGORITHMS, balancedBrackets, binarySearch, bubbleSort, buildBst, bstInsert, bstSearch, execute, insertionSort, layoutTree, levelOrder, linearSearch, MAX_STEPS, mergeSort, middleOfList, parseBrackets, parseNumbers, parseOps, queueOps, quickSort, reverseList, selectionSort, stackOps, traversal, walk, type ArrayFrame, type ListFrame, type TreeFrame } from "./engine.ts";

const inputs = [[5, 2, 9, 1, 6, 3], [1], [3, 3, 1, 1], [9, 8, 7, 6, 5, 4, 3, 2, 1], [-4, 0, 7, -4, 2], [1, 2, 3, 4, 5], [10, 80, 30, 90, 40, 50, 70, 5, 5, 6, 1, 0, 2, 99, -99, 42]];
const asc = (a: number[]) => [...a].sort((x, y) => x - y);
const last = <T,>(run: { steps: Array<{ frame: T }> }) => run.steps.at(-1)!.frame;

describe("sorting is actually executed", () => {
  for (const [name, sort] of [["bubble", bubbleSort], ["selection", selectionSort], ["insertion", insertionSort], ["merge", mergeSort], ["quick", quickSort]] as const) {
    it(`${name} sort ends sorted for every input, and every step keeps the array length`, () => {
      for (const input of inputs) {
        const run = sort(input);
        expect((last(run) as ArrayFrame).values).toEqual(asc(input));
        expect(run.result).toBe(asc(input).join(", "));
        for (const step of run.steps) expect((step.frame as ArrayFrame).values).toHaveLength(input.length);
        expect(run.truncated).toBe(false);
      }
    });
  }
  it("bubble, selection and quick sort only ever permute the same values", () => {
    for (const sort of [bubbleSort, selectionSort, quickSort]) for (const step of sort(inputs[0]!).steps) expect(asc((step.frame as ArrayFrame).values)).toEqual(asc(inputs[0]!));
  });
  it("insertion sort holds one picked-up value aside, and it is a value from the input", () => {
    const input = [12, 11, 13, 5, 6];
    const held = insertionSort(input).steps.map((s) => (s.frame as ArrayFrame).aux).filter(Boolean) as number[][];
    expect(held.length).toBeGreaterThan(0);
    for (const h of held) { expect(h).toHaveLength(1); expect(input).toContain(h[0]); }
  });
  it("an already sorted array makes bubble sort stop after one pass", () => {
    const run = bubbleSort([1, 2, 3, 4]);
    expect(run.steps.some((s) => s.note.includes("Stop early"))).toBe(true);
    expect(run.steps.filter((s) => s.note.startsWith("Compare")).length).toBe(3);
  });
  it("marks never point outside the array", () => {
    for (const step of quickSort(inputs[0]!).steps) for (const k of Object.keys((step.frame as ArrayFrame).marks)) expect(+k).toBeLessThan(6);
  });
});

describe("searching", () => {
  it("linear search finds the first match, or reports -1", () => {
    expect(linearSearch([7, 3, 9, 4, 1], 4).result).toBe("index 3");
    expect(linearSearch([4, 4], 4).result).toBe("index 0");
    expect(linearSearch([1, 2], 9).result).toBe("-1");
    expect(linearSearch([7, 3, 9, 4, 1], 4).steps).toHaveLength(6); // start + 4 compares + found
  });
  it("binary search sorts first, halves the range, and needs at most log2(n)+1 probes", () => {
    const run = binarySearch([56, 2, 23, 8, 5, 38, 12, 16], 23);
    expect(run.result).toBe("index 5 of the sorted array");
    const probes = run.steps.filter((s) => s.note.startsWith("Middle")).length;
    expect(probes).toBeLessThanOrEqual(4);
    expect((run.steps[0]!.frame as ArrayFrame).values).toEqual([2, 5, 8, 12, 16, 23, 38, 56]);
    expect(binarySearch([1, 3, 5], 4).result).toBe("-1");
  });
  it("binary search probes shrink the live range every time", () => {
    const widths = binarySearch([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 12).steps.filter((s) => s.note.startsWith("Middle")).map((s) => { const p = (s.frame as ArrayFrame).pointers; return p.hi! - p.lo!; });
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeLessThan(widths[i - 1]!);
  });
});

describe("linked lists", () => {
  it("reverse rewires the real next pointers", () => {
    const run = reverseList([1, 2, 3, 4]);
    const f = last(run) as ListFrame;
    expect(walk(f.nodes, f.head)).toEqual([4, 3, 2, 1]);
    expect(walk((run.steps[0]!.frame as ListFrame).nodes, (run.steps[0]!.frame as ListFrame).head)).toEqual([1, 2, 3, 4]);
    expect(run.result).toBe("4 → 3 → 2 → 1");
    expect(reverseList([7]).result).toBe("7");
  });
  it("slow and fast pointers land on the middle (second of two for even length)", () => {
    expect(middleOfList([1, 2, 3, 4, 5]).result).toBe("3");
    expect(middleOfList([1, 2, 3, 4, 5, 6]).result).toBe("4");
    expect(middleOfList([9]).result).toBe("9");
  });
  it("walk stops on a cycle instead of looping", () => {
    expect(walk([{ id: 0, value: 1, next: 1 }, { id: 1, value: 2, next: 0 }], 0)).toEqual([1, 2]);
  });
});

describe("stacks and queues", () => {
  it("a stack is last in, first out and reports underflow without changing", () => {
    const ops = parseOps("push 1, push 2, pop, pop, pop", ["push", "pop", "peek"], "push");
    if (!ops.ok) throw new Error(ops.error);
    const run = stackOps(ops.value);
    expect(run.steps.some((s) => s.note.includes("underflow"))).toBe(true);
    expect(run.result).toBe("empty");
    const popped = run.steps.filter((s) => s.note.startsWith("pop: remove")).map((s) => s.note);
    expect(popped).toEqual(["pop: remove the top item, 2.", "pop: remove the top item, 1."]);
  });
  it("a queue is first in, first out", () => {
    const ops = parseOps("enqueue 1, enqueue 2, dequeue, front", ["enqueue", "dequeue", "front"], "enqueue");
    if (!ops.ok) throw new Error(ops.error);
    const run = queueOps(ops.value);
    expect(run.steps.find((s) => s.note.startsWith("dequeue: remove"))!.note).toContain("1");
    expect(run.result).toBe("[2] (front is 2)");
  });
  it("brackets are matched with a real stack", () => {
    expect(balancedBrackets("{[()]}").result).toBe("balanced");
    expect(balancedBrackets("([)]").result).toBe("not balanced");
    expect(balancedBrackets("((").result).toBe("not balanced");
    expect(balancedBrackets("())").result).toBe("not balanced");
  });
});

describe("trees", () => {
  const values = [8, 3, 10, 1, 6, 14, 4];
  it("builds a valid binary search tree and skips duplicates", () => {
    const { nodes, root } = buildBst([...values, 6]);
    expect(nodes).toHaveLength(7);
    expect(traversal([...values, 6], "inorder").result).toBe("1, 3, 4, 6, 8, 10, 14");
    expect(nodes[root!]!.value).toBe(8);
  });
  it("traversals visit in the right order", () => {
    expect(traversal(values, "inorder").result).toBe("1, 3, 4, 6, 8, 10, 14");
    expect(traversal(values, "preorder").result).toBe("8, 3, 1, 6, 4, 10, 14");
    expect(traversal(values, "postorder").result).toBe("1, 4, 6, 3, 14, 10, 8");
    expect(levelOrder(values).result).toBe("8, 3, 10, 1, 6, 14, 4");
    expect(((last(levelOrder(values)) as TreeFrame).queue)).toEqual([]);
  });
  it("insert and search take the path a BST requires", () => {
    expect(bstInsert(values).result).toBe("7 nodes");
    expect((last(bstInsert(values)) as TreeFrame).nodes).toHaveLength(7);
    expect(bstSearch(values, 4).result).toBe("found");
    expect(bstSearch(values, 5).result).toBe("not found");
    expect(bstSearch(values, 4).steps.filter((s) => s.note.startsWith("Compare"))).toHaveLength(4); // 8, 3, 6, 4
  });
  it("lays nodes out so left is left of right and depth grows downwards", () => {
    const { nodes, root } = buildBst(values); const at = layoutTree(nodes, root);
    expect(at[root!]!.y).toBe(0);
    for (const n of nodes) { if (n.left !== null) { expect(at[n.left]!.x).toBeLessThan(at[n.id]!.x); expect(at[n.left]!.y).toBe(at[n.id]!.y + 1); } if (n.right !== null) expect(at[n.right]!.x).toBeGreaterThan(at[n.id]!.x); }
    expect(layoutTree([], null)).toEqual({});
  });
});

describe("input validation", () => {
  it("rejects bad numbers with a reason", () => {
    expect(parseNumbers("")).toMatchObject({ ok: false });
    expect(parseNumbers("1, 2.5")).toMatchObject({ ok: false, error: "Use whole numbers only." });
    expect(parseNumbers("1, x")).toMatchObject({ ok: false });
    expect(parseNumbers("500")).toMatchObject({ ok: false });
    expect(parseNumbers(Array(17).fill(1).join(","))).toMatchObject({ ok: false });
    expect(parseNumbers("3 1,2")).toEqual({ ok: true, value: [3, 1, 2] });
  });
  it("rejects bad operations and brackets", () => {
    expect(parseOps("push", ["push", "pop"], "push")).toMatchObject({ ok: false });
    expect(parseOps("pop 3", ["push", "pop"], "push")).toMatchObject({ ok: false });
    expect(parseOps("jump", ["push", "pop"], "push")).toMatchObject({ ok: false });
    expect(parseBrackets("(a)")).toMatchObject({ ok: false });
    expect(parseBrackets(" ( ) ")).toEqual({ ok: true, value: "()" });
  });
  it("runs every catalogued algorithm on its own default input", () => {
    for (const a of ALGORITHMS) {
      const run = execute(a, { numbers: a.defaults.numbers ?? "", target: a.defaults.target ?? "", ops: a.defaults.ops ?? "", text: a.defaults.text ?? "" });
      expect(run.ok, a.id).toBe(true);
      if (run.ok) {
        expect(run.value.steps.length).toBeGreaterThan(1);
        for (const step of run.value.steps) { expect(step.line).toBeGreaterThanOrEqual(0); expect(step.line, `${a.id}: "${step.note}"`).toBeLessThan(a.code.length); expect(step.note).not.toBe(""); }
      }
    }
  });
  it("never records more than the step cap", () => { expect(MAX_STEPS).toBeGreaterThan(500); expect(bubbleSort(Array.from({ length: 16 }, (_, i) => 16 - i)).truncated).toBe(false); });
});
