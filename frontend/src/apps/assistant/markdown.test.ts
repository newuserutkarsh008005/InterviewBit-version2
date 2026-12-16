import { describe, expect, it } from "vitest";
import { inline, parseMarkdown, texToText } from "./markdown.ts";

describe("assistant markdown", () => {
  it("reads bold, code, italic and math runs, and leaves stray markers alone", () => {
    expect(inline("Use **two** `pointers` and *care*: $O(n)$")).toEqual([
      { kind: "text", text: "Use " }, { kind: "bold", text: "two" }, { kind: "text", text: " " }, { kind: "code", text: "pointers" },
      { kind: "text", text: " and " }, { kind: "italic", text: "care" }, { kind: "text", text: ": " }, { kind: "math", text: "O(n)" }
    ]);
    expect(inline("2 * 3 and a lone ** here")).toEqual([{ kind: "text", text: "2 * 3 and a lone ** here" }]);
    expect(inline("costs $5 and $10 each")).toEqual([{ kind: "text", text: "costs $5 and $10 each" }]);   // money is not math
  });

  it("nests an indented bullet under its numbered item and joins a wrapped line into the item", () => {
    const blocks = parseMarkdown("1. **Goal:** sum\n2. **Approach:**\n   - Iterate from the second element\n(`index 1` to `n-1`).\n   - Add the previous value\n3. **Why:** fast");
    expect(blocks).toHaveLength(1);
    const list = (blocks[0] as { kind: "list"; list: any }).list;
    expect(list.ordered).toBe(true);
    expect(list.items).toHaveLength(3);
    const child = list.items[1].children;
    expect(child.ordered).toBe(false);
    expect(child.items).toHaveLength(2);
    expect(child.items[0].inline.map((p: any) => p.text).join("")).toContain("(");   // the wrapped line joined the bullet
    expect(list.items[2].children).toBeNull();
  });

  it("turns LaTeX into readable text, in math runs and when written bare", () => {
    expect(texToText("\\mathcal{O}(N)")).toBe("O(N)");
    expect(texToText("O(n \\log n)")).toBe("O(n log n)");
    expect(texToText("n^{2} \\times m")).toBe("n² × m");
    expect(inline("Time is $\\mathcal{O}(N)$ here")).toEqual([{ kind: "text", text: "Time is " }, { kind: "math", text: "O(N)" }, { kind: "text", text: " here" }]);
    expect(inline("Space \\mathcal{O}(1) only")).toEqual([{ kind: "text", text: "Space O(1) only" }]);
    expect(inline("so \\(O(n)\\) works")[1]).toEqual({ kind: "math", text: "O(n)" });
  });

  it("makes headings and paragraphs, and a blank line ends a list", () => {
    const blocks = parseMarkdown("## Idea\nFirst line\nsecond line\n\n- one\n- two\n\nAfter");
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "paragraph", "list", "paragraph"]);
    expect((blocks[1] as any).inline[0].text).toBe("First line second line");
    expect((blocks[2] as any).list.items).toHaveLength(2);
  });

  it("never produces markup: angle brackets stay plain text", () => {
    expect(inline("<img src=x onerror=alert(1)> **b**")[0]).toEqual({ kind: "text", text: "<img src=x onerror=alert(1)> " });
  });
});
