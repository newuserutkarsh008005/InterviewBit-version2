/*
 * Algorithm engine for the visualizer. Each algorithm below is the real algorithm, written once, with a recorder
 * call at every point where its state changes. The player replays the recorded steps; it never invents a state.
 * Frames are snapshots, so stepping backwards is exact.
 */
export type Mark = "compare" | "swap" | "found" | "sorted" | "active" | "muted" | "pivot";
export type ArrayFrame = { kind: "array"; values: number[]; marks: Record<number, Mark>; pointers: Record<string, number>; aux?: number[]; auxMarks?: Record<number, Mark> };
export type ListNode = { id: number; value: number; next: number | null };
export type ListFrame = { kind: "list"; nodes: ListNode[]; head: number | null; pointers: Record<string, number | null>; marks: Record<number, Mark> };
export type LinearFrame = { kind: "stack" | "queue"; items: Array<string | number>; marks: Record<number, Mark>; output: string };
export type TreeNode = { id: number; value: number; left: number | null; right: number | null };
export type TreeFrame = { kind: "tree"; nodes: TreeNode[]; root: number | null; marks: Record<number, Mark>; output: number[]; queue: number[]; stack: number[] };
export type Frame = ArrayFrame | ListFrame | LinearFrame | TreeFrame;
export type Step = { frame: Frame; line: number; note: string };
export type Run = { steps: Step[]; truncated: boolean; result: string };

export const MAX_STEPS = 2000;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

class Recorder {
  steps: Step[] = [];
  truncated = false;
  add(frame: Frame, line: number, note: string) {
    if (this.steps.length >= MAX_STEPS) { this.truncated = true; return; }
    this.steps.push({ frame: clone(frame), line, note });
  }
}
const arrayFrame = (values: number[], marks: Record<number, Mark> = {}, pointers: Record<string, number> = {}, extra: Partial<ArrayFrame> = {}): ArrayFrame => ({ kind: "array", values: [...values], marks, pointers, ...extra });

/* ---------- input ---------- */
export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
export function parseNumbers(text: string, { min = 1, max = 16, low = -99, high = 99 } = {}): Parsed<number[]> {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (parts.length < min) return { ok: false, error: `Enter at least ${min} number${min === 1 ? "" : "s"}, separated by commas or spaces.` };
  if (parts.length > max) return { ok: false, error: `Use at most ${max} numbers so every step stays readable.` };
  const values = parts.map(Number);
  if (values.some((v) => !Number.isInteger(v))) return { ok: false, error: "Use whole numbers only." };
  if (values.some((v) => v < low || v > high)) return { ok: false, error: `Keep each number between ${low} and ${high}.` };
  return { ok: true, value: values };
}
export type Op = { name: string; arg?: number };
export function parseOps(text: string, names: string[], withArg: string): Parsed<Op[]> {
  const ops: Op[] = [];
  for (const raw of text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)) {
    const [name, arg, ...rest] = raw.toLowerCase().split(/\s+/);
    if (!name || !names.includes(name) || rest.length) return { ok: false, error: `"${raw}" is not an operation. Use: ${names.join(", ")}.` };
    if (name === withArg) { const n = Number(arg); if (arg === undefined || !Number.isInteger(n) || Math.abs(n) > 99) return { ok: false, error: `"${raw}" needs a whole number, for example "${name} 4".` }; ops.push({ name, arg: n }); }
    else if (arg !== undefined) return { ok: false, error: `"${name}" takes no value.` };
    else ops.push({ name });
  }
  if (ops.length === 0) return { ok: false, error: "Enter at least one operation." };
  if (ops.length > 24) return { ok: false, error: "Use at most 24 operations." };
  return { ok: true, value: ops };
}
export function parseBrackets(text: string): Parsed<string> {
  const s = text.replace(/\s+/g, "");
  if (!s) return { ok: false, error: "Enter some brackets, for example ([]{})." };
  if (s.length > 24) return { ok: false, error: "Use at most 24 characters." };
  if (/[^()[\]{}]/.test(s)) return { ok: false, error: "Use only ( ) [ ] { } characters." };
  return { ok: true, value: s };
}

/* ---------- arrays ---------- */
export function linearSearch(input: number[], target: number): Run {
  const r = new Recorder(); const a = [...input]; let found = -1;
  r.add(arrayFrame(a), 0, `Looking for ${target} from the left.`);
  for (let i = 0; i < a.length; i++) {
    r.add(arrayFrame(a, { [i]: "compare" }, { i }), 1, `Is a[${i}] = ${a[i]} equal to ${target}?`);
    if (a[i] === target) { found = i; r.add(arrayFrame(a, { [i]: "found" }, { i }), 2, `Yes: ${target} is at index ${i}.`); break; }
  }
  if (found < 0) r.add(arrayFrame(a, Object.fromEntries(a.map((_, i) => [i, "muted" as Mark]))), 3, `${target} is not in the array. Return -1.`);
  return { steps: r.steps, truncated: r.truncated, result: found < 0 ? "-1" : `index ${found}` };
}

export function binarySearch(input: number[], target: number): Run {
  const r = new Recorder(); const a = [...input].sort((x, y) => x - y);
  const outside = (lo: number, hi: number): Record<number, Mark> => Object.fromEntries(a.flatMap((_, i) => (i < lo || i > hi ? [[i, "muted" as Mark]] : [])));
  let lo = 0, hi = a.length - 1, found = -1;
  r.add(arrayFrame(a, {}, { lo, hi }), 0, `Binary search needs sorted input, so the array is sorted first. Search the whole range 0 to ${hi}.`);
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    r.add(arrayFrame(a, { ...outside(lo, hi), [mid]: "compare" }, { lo, mid, hi }), 2, `Middle of ${lo}..${hi} is index ${mid}, value ${a[mid]}.`);
    if (a[mid] === target) { found = mid; r.add(arrayFrame(a, { ...outside(lo, hi), [mid]: "found" }, { lo, mid, hi }), 3, `${a[mid]} equals ${target}: found at index ${mid}.`); break; }
    if (a[mid]! < target) { lo = mid + 1; r.add(arrayFrame(a, outside(lo, hi), { lo, hi }), 4, `${a[mid]} < ${target}: the target can only be to the right. lo = ${lo}.`); }
    else { hi = mid - 1; r.add(arrayFrame(a, outside(lo, hi), { lo, hi }), 5, `${a[mid]} > ${target}: the target can only be to the left. hi = ${hi}.`); }
  }
  if (found < 0) r.add(arrayFrame(a, Object.fromEntries(a.map((_, i) => [i, "muted" as Mark]))), 6, `The range is empty (lo ${lo} > hi ${hi}). ${target} is not present.`);
  return { steps: r.steps, truncated: r.truncated, result: found < 0 ? "-1" : `index ${found} of the sorted array` };
}

const doneMarks = (from: number, to: number): Record<number, Mark> => Object.fromEntries(Array.from({ length: Math.max(0, to - from + 1) }, (_, k) => [from + k, "sorted" as Mark]));

export function bubbleSort(input: number[]): Run {
  const r = new Recorder(); const a = [...input]; const n = a.length;
  r.add(arrayFrame(a), 0, "Repeatedly swap neighbours that are out of order; each pass settles the largest value at the end.");
  for (let pass = 1; pass < n; pass++) {
    let swapped = false;
    for (let j = 0; j < n - pass; j++) {
      r.add(arrayFrame(a, { ...doneMarks(n - pass + 1, n - 1), [j]: "compare", [j + 1]: "compare" }, { j }), 2, `Compare a[${j}] = ${a[j]} with a[${j + 1}] = ${a[j + 1]}.`);
      if (a[j]! > a[j + 1]!) { [a[j], a[j + 1]] = [a[j + 1]!, a[j]!]; swapped = true; r.add(arrayFrame(a, { ...doneMarks(n - pass + 1, n - 1), [j]: "swap", [j + 1]: "swap" }, { j }), 3, `${a[j + 1]} > ${a[j]}, so swap them.`); }
    }
    r.add(arrayFrame(a, doneMarks(n - pass, n - 1)), 4, `Pass ${pass} done: index ${n - pass} holds its final value.`);
    if (!swapped) { r.add(arrayFrame(a, doneMarks(0, n - 1)), 5, "No swaps in this pass: the array is sorted. Stop early."); return { steps: r.steps, truncated: r.truncated, result: a.join(", ") }; }
  }
  r.add(arrayFrame(a, doneMarks(0, n - 1)), 5, "Sorted.");
  return { steps: r.steps, truncated: r.truncated, result: a.join(", ") };
}

export function selectionSort(input: number[]): Run {
  const r = new Recorder(); const a = [...input]; const n = a.length;
  r.add(arrayFrame(a), 0, "Find the smallest remaining value and put it at the front of the unsorted part.");
  for (let i = 0; i < n - 1; i++) {
    let min = i;
    r.add(arrayFrame(a, { ...doneMarks(0, i - 1), [i]: "pivot" }, { i, min }), 1, `Start with index ${i} as the smallest so far (${a[i]}).`);
    for (let j = i + 1; j < n; j++) {
      r.add(arrayFrame(a, { ...doneMarks(0, i - 1), [min]: "pivot", [j]: "compare" }, { i, min, j }), 3, `Is a[${j}] = ${a[j]} smaller than the current smallest ${a[min]}?`);
      if (a[j]! < a[min]!) { min = j; r.add(arrayFrame(a, { ...doneMarks(0, i - 1), [min]: "pivot" }, { i, min }), 3, `Yes: the smallest is now ${a[min]} at index ${min}.`); }
    }
    if (min !== i) { [a[i], a[min]] = [a[min]!, a[i]!]; r.add(arrayFrame(a, { ...doneMarks(0, i - 1), [i]: "swap", [min]: "swap" }, { i }), 4, `Swap the smallest (${a[i]}) into index ${i}.`); }
    r.add(arrayFrame(a, doneMarks(0, i)), 4, `Index ${i} is final.`);
  }
  r.add(arrayFrame(a, doneMarks(0, n - 1)), 4, "Sorted.");
  return { steps: r.steps, truncated: r.truncated, result: a.join(", ") };
}

export function insertionSort(input: number[]): Run {
  const r = new Recorder(); const a = [...input]; const n = a.length;
  r.add(arrayFrame(a, doneMarks(0, 0)), 0, "Grow a sorted prefix: take the next value and slide it left into place.");
  for (let i = 1; i < n; i++) {
    const key = a[i]!; let j = i - 1;
    r.add(arrayFrame(a, { ...doneMarks(0, i - 1), [i]: "pivot" }, { i }, { aux: [key] }), 1, `Pick up ${key} (index ${i}) and insert it into the sorted prefix.`);
    while (j >= 0 && a[j]! > key) {
      r.add(arrayFrame(a, { ...doneMarks(0, i - 1), [j]: "compare" }, { j }, { aux: [key] }), 2, `${a[j]} > ${key}: shift ${a[j]} one place right.`);
      a[j + 1] = a[j]!; j--;
      r.add(arrayFrame(a, { ...doneMarks(0, i), [j + 1]: "swap" }, { j }, { aux: [key] }), 3, `Shifted. The gap is now at index ${j + 1}.`);
    }
    a[j + 1] = key;
    r.add(arrayFrame(a, { ...doneMarks(0, i), [j + 1]: "found" }, { j: j + 1 }), 4, `Place ${key} at index ${j + 1}. The first ${i + 1} values are sorted.`);
  }
  r.add(arrayFrame(a, doneMarks(0, n - 1)), 4, "Sorted.");
  return { steps: r.steps, truncated: r.truncated, result: a.join(", ") };
}

export function mergeSort(input: number[]): Run {
  const r = new Recorder(); const a = [...input];
  r.add(arrayFrame(a), 0, "Split the array in halves, sort each half, then merge the sorted halves.");
  const range = (lo: number, hi: number): Record<number, Mark> => Object.fromEntries(Array.from({ length: hi - lo + 1 }, (_, k) => [lo + k, "active" as Mark]));
  function sort(lo: number, hi: number) {
    if (hi - lo < 1) return;
    const mid = Math.floor((lo + hi) / 2);
    r.add(arrayFrame(a, range(lo, hi), { lo, mid, hi }), 2, `Split ${lo}..${hi} at ${mid}.`);
    sort(lo, mid); sort(mid + 1, hi);
    const buffer = a.slice(lo, hi + 1); const left = mid - lo + 1;
    let i = 0, j = left, k = lo;
    r.add(arrayFrame(a, range(lo, hi), { lo, mid, hi }, { aux: [...buffer] }), 4, `Merge the sorted halves ${lo}..${mid} and ${mid + 1}..${hi}. A copy is kept on the side.`);
    while (i < left || j < buffer.length) {
      const takeLeft = j >= buffer.length || (i < left && buffer[i]! <= buffer[j]!);
      r.add(arrayFrame(a, { ...range(lo, hi), [k]: "compare" }, { k }, { aux: [...buffer], auxMarks: Object.fromEntries([i < left ? [i, "compare"] : null, j < buffer.length ? [j, "compare"] : null].filter(Boolean) as Array<[number, Mark]>) }), 4,
        i >= left ? `Left half is used up: take ${buffer[j]} from the right.` : j >= buffer.length ? `Right half is used up: take ${buffer[i]} from the left.` : `Smaller of ${buffer[i]} and ${buffer[j]} is ${takeLeft ? buffer[i] : buffer[j]}.`);
      a[k] = takeLeft ? buffer[i++]! : buffer[j++]!;
      r.add(arrayFrame(a, { ...range(lo, hi), [k]: "swap" }, { k }, { aux: [...buffer], auxMarks: { [takeLeft ? i - 1 : j - 1]: "muted" } }), 4, `Write ${a[k]} to index ${k}.`);
      k++;
    }
    r.add(arrayFrame(a, doneMarks(lo, hi)), 4, `${lo}..${hi} is merged and sorted.`);
  }
  sort(0, a.length - 1);
  r.add(arrayFrame(a, doneMarks(0, a.length - 1)), 4, "Sorted.");
  return { steps: r.steps, truncated: r.truncated, result: a.join(", ") };
}

export function quickSort(input: number[]): Run {
  const r = new Recorder(); const a = [...input]; const fixed: number[] = [];
  const done = () => Object.fromEntries(fixed.map((i) => [i, "sorted" as Mark]));
  r.add(arrayFrame(a), 0, "Pick a pivot, move smaller values left of it, then sort each side.");
  function sort(lo: number, hi: number) {
    if (lo > hi) return;
    if (lo === hi) { fixed.push(lo); r.add(arrayFrame(a, done()), 1, `A single value at index ${lo} is already in place.`); return; }
    const pivot = a[hi]!; let i = lo;
    r.add(arrayFrame(a, { ...done(), [hi]: "pivot" }, { lo, hi }), 2, `Sort ${lo}..${hi}. Pivot is the last value, ${pivot}.`);
    for (let j = lo; j < hi; j++) {
      r.add(arrayFrame(a, { ...done(), [hi]: "pivot", [j]: "compare" }, { i, j }), 3, `Is a[${j}] = ${a[j]} smaller than the pivot ${pivot}?`);
      if (a[j]! < pivot) {
        if (i !== j) { [a[i], a[j]] = [a[j]!, a[i]!]; r.add(arrayFrame(a, { ...done(), [hi]: "pivot", [i]: "swap", [j]: "swap" }, { i, j }), 3, `Yes: swap it to index ${i}, into the smaller side.`); }
        i++;
      }
    }
    [a[i], a[hi]] = [a[hi]!, a[i]!]; fixed.push(i);
    r.add(arrayFrame(a, { ...done(), [i]: "found" }, { i }), 4, `Put the pivot ${pivot} at index ${i}: everything left is smaller, everything right is not.`);
    sort(lo, i - 1); sort(i + 1, hi);
  }
  sort(0, a.length - 1);
  r.add(arrayFrame(a, doneMarks(0, a.length - 1)), 5, "Sorted.");
  return { steps: r.steps, truncated: r.truncated, result: a.join(", ") };
}

/* ---------- linked lists ---------- */
const listOf = (values: number[]): ListNode[] => values.map((value, id) => ({ id, value, next: id + 1 < values.length ? id + 1 : null }));
const listFrame = (nodes: ListNode[], head: number | null, pointers: Record<string, number | null>, marks: Record<number, Mark> = {}): ListFrame => ({ kind: "list", nodes: nodes.map((n) => ({ ...n })), head, pointers, marks });
/** Follows `next` from `head`; stops on a repeat so a broken list cannot loop forever. */
export function walk(nodes: ListNode[], head: number | null): number[] {
  const seen = new Set<number>(); const out: number[] = [];
  for (let at = head; at !== null && !seen.has(at); at = nodes[at]!.next) { seen.add(at); out.push(nodes[at]!.value); }
  return out;
}

export function reverseList(values: number[]): Run {
  const r = new Recorder(); const nodes = listOf(values); let prev: number | null = null, curr: number | null = 0, head: number | null = 0;
  r.add(listFrame(nodes, head, { prev, curr }), 0, "Walk the list once, turning each node's next pointer around.");
  while (curr !== null) {
    r.add(listFrame(nodes, head, { prev, curr }, { [curr]: "active" }), 1, `curr is node ${nodes[curr]!.value}.`);
    const next: number | null = nodes[curr]!.next;
    r.add(listFrame(nodes, head, { prev, curr, next }, { [curr]: "active" }), 2, `Remember the next node (${next === null ? "none" : nodes[next]!.value}) before changing the link.`);
    nodes[curr]!.next = prev;
    r.add(listFrame(nodes, head, { prev, curr, next }, { [curr]: "swap" }), 3, `Point ${nodes[curr]!.value} back at ${prev === null ? "null" : nodes[prev]!.value}.`);
    prev = curr; curr = next;
    r.add(listFrame(nodes, head, { prev, curr }), 4, "Move prev and curr one node forward.");
  }
  head = prev;
  r.add(listFrame(nodes, head, { prev }, Object.fromEntries(nodes.map((n) => [n.id, "sorted" as Mark]))), 5, `curr is null: prev is the new head. The list now reads ${walk(nodes, head).join(" → ")}.`);
  return { steps: r.steps, truncated: r.truncated, result: walk(nodes, head).join(" → ") };
}

export function middleOfList(values: number[]): Run {
  const r = new Recorder(); const nodes = listOf(values); let slow: number | null = 0, fast: number | null = 0;
  r.add(listFrame(nodes, 0, { slow, fast }), 0, "slow moves one node at a time and fast moves two, so when fast ends, slow is in the middle.");
  while (fast !== null && nodes[fast]!.next !== null) {
    r.add(listFrame(nodes, 0, { slow, fast }, { [fast]: "compare" }), 1, "fast and fast.next both exist: keep going.");
    slow = nodes[slow!]!.next; fast = nodes[nodes[fast]!.next!]!.next;
    r.add(listFrame(nodes, 0, { slow, fast }, { ...(slow !== null && { [slow]: "active" as Mark }) }), 3, `slow moves 1 to ${nodes[slow!]!.value}; fast moves 2${fast === null ? ", off the end" : ` to ${nodes[fast]!.value}`}.`);
  }
  r.add(listFrame(nodes, 0, { slow, fast }, { [slow!]: "found" }), 4, `fast cannot move further. The middle is ${nodes[slow!]!.value}${values.length % 2 === 0 ? " (the second of the two middle nodes)" : ""}.`);
  return { steps: r.steps, truncated: r.truncated, result: String(nodes[slow!]!.value) };
}

/* ---------- stacks and queues ---------- */
const linear = (kind: "stack" | "queue", items: Array<string | number>, marks: Record<number, Mark>, output = ""): LinearFrame => ({ kind, items: [...items], marks, output });

export function stackOps(ops: Op[]): Run {
  const r = new Recorder(); const items: number[] = [];
  r.add(linear("stack", items, {}), 0, "An empty stack. The last item pushed is the first one popped.");
  for (const op of ops) {
    if (op.name === "push") { items.push(op.arg!); r.add(linear("stack", items, { [items.length - 1]: "found" }), 0, `push ${op.arg}: it goes on top.`); }
    else if (op.name === "pop") {
      if (!items.length) r.add(linear("stack", items, {}), 1, "pop on an empty stack: underflow. Nothing changes.");
      else { const top = items.length - 1; r.add(linear("stack", items, { [top]: "swap" }), 1, `pop: remove the top item, ${items[top]}.`); items.pop(); r.add(linear("stack", items, {}), 1, "Removed."); }
    } else r.add(linear("stack", items, items.length ? { [items.length - 1]: "compare" } : {}), 2, items.length ? `peek: the top is ${items.at(-1)}. It stays on the stack.` : "peek on an empty stack: there is no top.");
  }
  return { steps: r.steps, truncated: r.truncated, result: items.length ? `[${items.join(", ")}] (top is ${items.at(-1)})` : "empty" };
}

export function queueOps(ops: Op[]): Run {
  const r = new Recorder(); const items: number[] = [];
  r.add(linear("queue", items, {}), 0, "An empty queue. The first item added is the first one removed.");
  for (const op of ops) {
    if (op.name === "enqueue") { items.push(op.arg!); r.add(linear("queue", items, { [items.length - 1]: "found" }), 0, `enqueue ${op.arg}: it joins the back.`); }
    else if (op.name === "dequeue") {
      if (!items.length) r.add(linear("queue", items, {}), 1, "dequeue on an empty queue: underflow. Nothing changes.");
      else { r.add(linear("queue", items, { 0: "swap" }), 1, `dequeue: remove the front item, ${items[0]}.`); items.shift(); r.add(linear("queue", items, {}), 1, "Removed."); }
    } else r.add(linear("queue", items, items.length ? { 0: "compare" } : {}), 2, items.length ? `front: the next item out is ${items[0]}. It stays in the queue.` : "front on an empty queue: there is nothing at the front.");
  }
  return { steps: r.steps, truncated: r.truncated, result: items.length ? `[${items.join(", ")}] (front is ${items[0]})` : "empty" };
}

const PAIRS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
export function balancedBrackets(text: string): Run {
  const r = new Recorder(); const stack: string[] = []; let ok = true;
  r.add(linear("stack", stack, {}, ""), 0, "Scan left to right. Openers wait on the stack; each closer must match the newest opener.");
  for (let i = 0; i < text.length && ok; i++) {
    const ch = text[i]!; const seen = text.slice(0, i + 1);
    if (!PAIRS[ch]) { stack.push(ch); r.add(linear("stack", stack, { [stack.length - 1]: "found" }, seen), 1, `${ch} opens a group: push it.`); continue; }
    if (!stack.length) { ok = false; r.add(linear("stack", stack, {}, seen), 4, `${ch} closes a group but the stack is empty: nothing to match. Not balanced.`); break; }
    const top = stack[stack.length - 1]!;
    r.add(linear("stack", stack, { [stack.length - 1]: "compare" }, seen), 3, `${ch} must match the top, ${top}.`);
    if (top !== PAIRS[ch]) { ok = false; r.add(linear("stack", stack, { [stack.length - 1]: "swap" }, seen), 4, `${top} does not match ${ch}. Not balanced.`); break; }
    stack.pop(); r.add(linear("stack", stack, {}, seen), 5, `${top}${ch} match: pop.`);
  }
  if (ok) { ok = stack.length === 0; r.add(linear("stack", stack, {}, text), 6, ok ? "Everything matched and the stack is empty: balanced." : `${stack.length} opener${stack.length === 1 ? " is" : "s are"} never closed. Not balanced.`); }
  return { steps: r.steps, truncated: r.truncated, result: ok ? "balanced" : "not balanced" };
}

/* ---------- trees ---------- */
export function buildBst(values: number[]) {
  const nodes: TreeNode[] = []; let root: number | null = null;
  for (const value of values) {
    if (root === null) { nodes.push({ id: 0, value, left: null, right: null }); root = 0; continue; }
    let at: number = root;
    for (;;) {
      const node: TreeNode = nodes[at]!;
      if (value === node.value) break;
      const side: "left" | "right" = value < node.value ? "left" : "right";
      if (node[side] === null) { nodes.push({ id: nodes.length, value, left: null, right: null }); node[side] = nodes.length - 1; break; }
      at = node[side]!;
    }
  }
  return { nodes, root };
}
const treeFrame = (nodes: TreeNode[], root: number | null, marks: Record<number, Mark> = {}, output: number[] = [], queue: number[] = [], stack: number[] = []): TreeFrame => ({ kind: "tree", nodes: nodes.map((n) => ({ ...n })), root, marks, output: [...output], queue: [...queue], stack: [...stack] });

export function bstInsert(values: number[]): Run {
  const r = new Recorder(); const nodes: TreeNode[] = []; let root: number | null = null;
  r.add(treeFrame(nodes, root), 0, "Insert values one by one. Smaller goes left, larger goes right.");
  for (const value of values) {
    if (root === null) { nodes.push({ id: 0, value, left: null, right: null }); root = 0; r.add(treeFrame(nodes, root, { 0: "found" }), 1, `${value} becomes the root.`); continue; }
    let at: number = root;
    for (;;) {
      const node: TreeNode = nodes[at]!;
      r.add(treeFrame(nodes, root, { [at]: "compare" }), 3, `Insert ${value}: compare with ${node.value}.`);
      if (value === node.value) { r.add(treeFrame(nodes, root, { [at]: "muted" }), 3, `${value} is already in the tree. Duplicates are skipped.`); break; }
      const side: "left" | "right" = value < node.value ? "left" : "right";
      r.add(treeFrame(nodes, root, { [at]: "active" }), 4, `${value} ${side === "left" ? "<" : ">"} ${node.value}: go ${side}.`);
      if (node[side] === null) { nodes.push({ id: nodes.length, value, left: null, right: null }); node[side] = nodes.length - 1; r.add(treeFrame(nodes, root, { [nodes.length - 1]: "found" }), 5, `The ${side} spot is empty: ${value} goes here.`); break; }
      at = node[side]!;
    }
  }
  return { steps: r.steps, truncated: r.truncated, result: `${nodes.length} nodes` };
}

export function bstSearch(values: number[], target: number): Run {
  const r = new Recorder(); const { nodes, root } = buildBst(values);
  r.add(treeFrame(nodes, root), 0, `Search a binary search tree built from ${values.join(", ")} for ${target}.`);
  let at: number | null = root, found = false;
  while (at !== null) {
    const node = nodes[at]!;
    r.add(treeFrame(nodes, root, { [at]: "compare" }), 1, `Compare ${target} with ${node.value}.`);
    if (target === node.value) { found = true; r.add(treeFrame(nodes, root, { [at]: "found" }), 2, `Equal: found ${target}.`); break; }
    at = target < node.value ? node.left : node.right;
    r.add(treeFrame(nodes, root, { [node.id]: "active" }), target < node.value ? 3 : 4, `${target} ${target < node.value ? "<" : ">"} ${node.value}: ${at === null ? "no child that way" : `go ${target < node.value ? "left" : "right"}`}.`);
  }
  if (!found) r.add(treeFrame(nodes, root), 5, `Reached an empty spot: ${target} is not in the tree.`);
  return { steps: r.steps, truncated: r.truncated, result: found ? "found" : "not found" };
}

export function traversal(values: number[], order: "inorder" | "preorder" | "postorder"): Run {
  const r = new Recorder(); const { nodes, root } = buildBst(values); const out: number[] = []; const path: number[] = [];
  const visited: Record<number, Mark> = {};
  const lineOf = { inorder: [0, 1, 2, 3], preorder: [0, 2, 1, 3], postorder: [0, 1, 3, 2] }[order];
  r.add(treeFrame(nodes, root), 0, `${order} traversal of the tree built from ${values.join(", ")}.`);
  function go(at: number | null) {
    if (at === null) return;
    const node = nodes[at]!; path.push(at);
    r.add(treeFrame(nodes, root, { ...visited, [at]: "active" }, out, [], path), 0, `Enter ${node.value}.`);
    const visit = () => { out.push(node.value); visited[at] = "sorted"; r.add(treeFrame(nodes, root, { ...visited, [at]: "found" }, out, [], path), lineOf[order === "inorder" ? 2 : order === "preorder" ? 1 : 3]!, `Visit ${node.value}. Output so far: ${out.join(", ")}.`); };
    if (order === "preorder") visit();
    go(node.left);
    if (order === "inorder") visit();
    go(node.right);
    if (order === "postorder") visit();
    path.pop();
  }
  go(root);
  r.add(treeFrame(nodes, root, visited, out), 4, `Done: ${out.join(", ") || "empty tree"}.`);
  return { steps: r.steps, truncated: r.truncated, result: out.join(", ") };
}

export function levelOrder(values: number[]): Run {
  const r = new Recorder(); const { nodes, root } = buildBst(values); const out: number[] = []; const queue: number[] = root === null ? [] : [root]; const visited: Record<number, Mark> = {};
  r.add(treeFrame(nodes, root, {}, out, queue), 0, "Breadth-first: visit the tree level by level using a queue.");
  while (queue.length) {
    const at = queue.shift()!; const node = nodes[at]!;
    r.add(treeFrame(nodes, root, { ...visited, [at]: "active" }, out, queue), 2, `Dequeue ${node.value}.`);
    out.push(node.value); visited[at] = "sorted";
    r.add(treeFrame(nodes, root, { ...visited, [at]: "found" }, out, queue), 3, `Visit ${node.value}.`);
    for (const child of [node.left, node.right]) if (child !== null) queue.push(child);
    r.add(treeFrame(nodes, root, visited, out, queue), 4, node.left === null && node.right === null ? `${node.value} has no children to add.` : `Add ${node.value}'s children to the back of the queue.`);
  }
  r.add(treeFrame(nodes, root, visited, out), 5, `Done: ${out.join(", ") || "empty tree"}.`);
  return { steps: r.steps, truncated: r.truncated, result: out.join(", ") };
}

/** Tidy layout: x follows the in-order position, y follows depth. Coordinates are in node units. */
export function layoutTree(nodes: TreeNode[], root: number | null): Record<number, { x: number; y: number }> {
  const at: Record<number, { x: number; y: number }> = {}; let column = 0;
  (function place(id: number | null, depth: number) { if (id === null) return; place(nodes[id]!.left, depth + 1); at[id] = { x: column++, y: depth }; place(nodes[id]!.right, depth + 1); })(root, 0);
  return at;
}

/* ---------- catalogue ---------- */
export type InputKind = "numbers" | "numbers+target" | "stack-ops" | "queue-ops" | "brackets";
export type Algorithm = {
  id: string; group: "Arrays" | "Sorting" | "Linked lists" | "Stacks" | "Queues" | "Trees"; name: string; summary: string; time: string; space: string; code: string[];
  input: InputKind; defaults: { numbers?: string; target?: string; ops?: string; text?: string }; sortedInput?: boolean;
};
export const ALGORITHMS: Algorithm[] = [
  { id: "linear-search", group: "Arrays", name: "Linear search", summary: "Check each element in turn until the target is found.", time: "O(n)", space: "O(1)", input: "numbers+target", defaults: { numbers: "7, 3, 9, 4, 1, 8", target: "4" }, code: ["for i in 0 .. n-1:", "  if a[i] == target:", "    return i", "return -1"] },
  { id: "binary-search", group: "Arrays", name: "Binary search", summary: "Halve a sorted range until the target is found or the range is empty.", time: "O(log n)", space: "O(1)", input: "numbers+target", sortedInput: true, defaults: { numbers: "2, 5, 8, 12, 16, 23, 38, 56", target: "23" }, code: ["lo = 0; hi = n - 1", "while lo <= hi:", "  mid = (lo + hi) // 2", "  if a[mid] == target: return mid", "  if a[mid] < target: lo = mid + 1", "  else: hi = mid - 1", "return -1"] },
  { id: "bubble-sort", group: "Sorting", name: "Bubble sort", summary: "Swap out-of-order neighbours; the largest value settles at the end each pass.", time: "O(n²)", space: "O(1)", input: "numbers", defaults: { numbers: "5, 2, 9, 1, 6, 3" }, code: ["for pass in 1 .. n-1:", "  for j in 0 .. n-pass-1:", "    if a[j] > a[j+1]:", "      swap a[j], a[j+1]", "  # a[n-pass] is now final", "  if no swaps: stop"] },
  { id: "selection-sort", group: "Sorting", name: "Selection sort", summary: "Repeatedly move the smallest remaining value to the front.", time: "O(n²)", space: "O(1)", input: "numbers", defaults: { numbers: "64, 25, 12, 22, 11" }, code: ["for i in 0 .. n-2:", "  min = i", "  for j in i+1 .. n-1:", "    if a[j] < a[min]: min = j", "  swap a[i], a[min]"] },
  { id: "insertion-sort", group: "Sorting", name: "Insertion sort", summary: "Slide each value left into a growing sorted prefix.", time: "O(n²)", space: "O(1)", input: "numbers", defaults: { numbers: "12, 11, 13, 5, 6" }, code: ["for i in 1 .. n-1:", "  key = a[i]; j = i - 1", "  while j >= 0 and a[j] > key:", "    a[j+1] = a[j]; j -= 1", "  a[j+1] = key"] },
  { id: "merge-sort", group: "Sorting", name: "Merge sort", summary: "Sort each half, then merge the two sorted halves.", time: "O(n log n)", space: "O(n)", input: "numbers", defaults: { numbers: "38, 27, 43, 3, 9, 82, 10" }, code: ["mergeSort(lo, hi):", "  if hi - lo < 1: return", "  mid = (lo + hi) // 2", "  mergeSort(lo, mid); mergeSort(mid+1, hi)", "  merge a[lo..mid] and a[mid+1..hi]", "return a"] },
  { id: "quick-sort", group: "Sorting", name: "Quick sort", summary: "Partition around a pivot, then sort each side.", time: "O(n log n) average, O(n²) worst", space: "O(log n)", input: "numbers", defaults: { numbers: "10, 80, 30, 90, 40, 50, 70" }, code: ["quickSort(lo, hi):", "  if lo >= hi: return", "  pivot = a[hi]; i = lo", "  for j in lo .. hi-1: if a[j] < pivot: swap a[i], a[j]; i += 1", "  swap a[i], a[hi]   # pivot is final", "return a"] },
  { id: "reverse-list", group: "Linked lists", name: "Reverse a linked list", summary: "Turn every next pointer around in one pass.", time: "O(n)", space: "O(1)", input: "numbers", defaults: { numbers: "1, 2, 3, 4, 5" }, code: ["prev = null; curr = head", "while curr:", "  next = curr.next", "  curr.next = prev", "  prev = curr; curr = next", "return prev"] },
  { id: "middle-list", group: "Linked lists", name: "Middle of a list", summary: "Slow and fast pointers find the middle in one pass.", time: "O(n)", space: "O(1)", input: "numbers", defaults: { numbers: "1, 2, 3, 4, 5, 6" }, code: ["slow = fast = head", "while fast and fast.next:", "  # keep going", "  slow = slow.next; fast = fast.next.next", "return slow"] },
  { id: "stack-ops", group: "Stacks", name: "Stack operations", summary: "Push, pop and peek on a last-in, first-out stack.", time: "O(1) each", space: "O(n)", input: "stack-ops", defaults: { ops: "push 4, push 7, push 2, pop, peek, pop, pop, pop" }, code: ["push(x): items.append(x)", "pop(): items.pop()   # underflow if empty", "peek(): items[-1]"] },
  { id: "balanced-brackets", group: "Stacks", name: "Balanced brackets", summary: "Use a stack to check that every bracket closes in order.", time: "O(n)", space: "O(n)", input: "brackets", defaults: { text: "{[()]}" }, code: ["for ch in s:", "  if ch is an opener: push ch", "  else:", "    if stack empty or top does not match: return false", "    (not balanced)", "    pop", "return stack is empty"] },
  { id: "queue-ops", group: "Queues", name: "Queue operations", summary: "Enqueue, dequeue and front on a first-in, first-out queue.", time: "O(1) each", space: "O(n)", input: "queue-ops", defaults: { ops: "enqueue 4, enqueue 7, enqueue 2, dequeue, front, dequeue, dequeue, dequeue" }, code: ["enqueue(x): items.append(x)", "dequeue(): items.pop(0)   # underflow if empty", "front(): items[0]"] },
  { id: "bst-insert", group: "Trees", name: "BST insert", summary: "Build a binary search tree one value at a time.", time: "O(h) per insert", space: "O(n)", input: "numbers", defaults: { numbers: "8, 3, 10, 1, 6, 14, 4" }, code: ["insert(value):", "  if root is null: root = Node(value); return", "  node = root", "  compare value with node.value", "  go left if smaller, right if larger", "  empty child: attach here"] },
  { id: "bst-search", group: "Trees", name: "BST search", summary: "Follow one path down a binary search tree.", time: "O(h)", space: "O(1)", input: "numbers+target", defaults: { numbers: "8, 3, 10, 1, 6, 14, 4", target: "6" }, code: ["node = root; while node:", "  compare target with node.value", "  equal: return node", "  smaller: node = node.left", "  larger: node = node.right", "return null"] },
  { id: "inorder", group: "Trees", name: "Inorder traversal", summary: "Left, node, right: a binary search tree comes out sorted.", time: "O(n)", space: "O(h)", input: "numbers", defaults: { numbers: "8, 3, 10, 1, 6, 14, 4" }, code: ["inorder(node):", "  inorder(node.left)", "  visit(node)", "  inorder(node.right)", "done"] },
  { id: "preorder", group: "Trees", name: "Preorder traversal", summary: "Node, left, right: visit a node before its children.", time: "O(n)", space: "O(h)", input: "numbers", defaults: { numbers: "8, 3, 10, 1, 6, 14, 4" }, code: ["preorder(node):", "  visit(node)", "  preorder(node.left)", "  preorder(node.right)", "done"] },
  { id: "postorder", group: "Trees", name: "Postorder traversal", summary: "Left, right, node: visit a node after its children.", time: "O(n)", space: "O(h)", input: "numbers", defaults: { numbers: "8, 3, 10, 1, 6, 14, 4" }, code: ["postorder(node):", "  postorder(node.left)", "  postorder(node.right)", "  visit(node)", "done"] },
  { id: "level-order", group: "Trees", name: "Level-order (BFS)", summary: "Visit the tree one level at a time with a queue.", time: "O(n)", space: "O(w)", input: "numbers", defaults: { numbers: "8, 3, 10, 1, 6, 14, 4" }, code: ["queue = [root]", "while queue:", "  node = queue.dequeue()", "  visit(node)", "  enqueue node.left, node.right", "done"] },
];

export type Inputs = { numbers: string; target: string; ops: string; text: string };
/** Validates the inputs for an algorithm and runs it. Errors are text for the user. */
export function execute(algorithm: Algorithm, inputs: Inputs): Parsed<Run> {
  const id = algorithm.id;
  if (algorithm.input === "stack-ops" || algorithm.input === "queue-ops") {
    const stack = algorithm.input === "stack-ops";
    const ops = parseOps(inputs.ops, stack ? ["push", "pop", "peek"] : ["enqueue", "dequeue", "front"], stack ? "push" : "enqueue");
    return ops.ok ? { ok: true, value: stack ? stackOps(ops.value) : queueOps(ops.value) } : ops;
  }
  if (algorithm.input === "brackets") { const s = parseBrackets(inputs.text); return s.ok ? { ok: true, value: balancedBrackets(s.value) } : s; }
  const nums = parseNumbers(inputs.numbers, { max: id.startsWith("bst") || ["inorder", "preorder", "postorder", "level-order"].includes(id) ? 12 : 16 });
  if (!nums.ok) return nums;
  let target = 0;
  if (algorithm.input === "numbers+target") { const t = parseNumbers(inputs.target, { min: 1, max: 1 }); if (!t.ok) return { ok: false, error: `Target: ${t.error}` }; target = t.value[0]!; }
  const v = nums.value;
  const run = { "linear-search": () => linearSearch(v, target), "binary-search": () => binarySearch(v, target), "bubble-sort": () => bubbleSort(v), "selection-sort": () => selectionSort(v), "insertion-sort": () => insertionSort(v),
    "merge-sort": () => mergeSort(v), "quick-sort": () => quickSort(v), "reverse-list": () => reverseList(v), "middle-list": () => middleOfList(v), "bst-insert": () => bstInsert(v), "bst-search": () => bstSearch(v, target),
    inorder: () => traversal(v, "inorder"), preorder: () => traversal(v, "preorder"), postorder: () => traversal(v, "postorder"), "level-order": () => levelOrder(v) }[id as string];
  return run ? { ok: true, value: run() } : { ok: false, error: `No runner for ${id}` };
}
