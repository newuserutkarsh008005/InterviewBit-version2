/* A small, safe reader for the Markdown an AI reply usually contains. It returns data, never HTML, so nothing in a reply can inject markup.
 * Covers headings, paragraphs, nested bulleted and numbered lists, **bold**, *italic*, `code` and $math$. Fenced code is split off earlier. */

export type Inline = { kind: "text" | "bold" | "italic" | "code" | "math"; text: string };
export type Item = { inline: Inline[]; children: List | null };
export type List = { ordered: boolean; start: number; items: Item[] };
export type Block = { kind: "heading"; level: number; inline: Inline[] } | { kind: "paragraph"; inline: Inline[] } | { kind: "list"; list: List };

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(\$(?=\S)[^$\n]*?\S\$(?!\d)|\\\([^\n]+?\\\))|(\*[^*\s][^*\n]*?\*)/g;

const SYMBOLS: Record<string, string> = { cdot: "·", times: "×", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈", infty: "∞", to: "→", rightarrow: "→", Rightarrow: "⇒", log: "log", ln: "ln", max: "max", min: "min", sum: "Σ", pm: "±", ldots: "…", dots: "…", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉" };
const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", n: "ⁿ" };

/** Turns the common LaTeX an AI writes into plain readable text: \mathcal{O}(n) becomes O(n), \times becomes ×, n^{2} becomes n². */
export function texToText(tex: string): string {
  let out = tex;
  for (let i = 0; i < 4; i++) out = out.replace(/\\(?:mathcal|mathrm|mathbf|text|textbf|operatorname)\s*\{([^{}]*)\}/g, "$1");
  out = out.replace(/\\sqrt\s*\{([^{}]*)\}/g, "√($1)").replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "($1)/($2)");
  out = out.replace(/\\([a-zA-Z]+)/g, (_m, name: string) => SYMBOLS[name] ?? name);
  out = out.replace(/\\[,;! ]/g, " ").replace(/\\([{}%&#_$])/g, "$1");
  out = out.replace(/\^\{?([0-9n])\}?/g, (_m, d: string) => SUP[d] ?? `^${d}`).replace(/\^\{([^{}]*)\}/g, "^($1)").replace(/_\{([^{}]*)\}/g, "_$1");
  return out.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}
const HAS_TEX = /\\[a-zA-Z]+|\^\{|_\{/;
const plain = (text: string): Inline => ({ kind: "text", text: HAS_TEX.test(text) ? texToText(text) : text });

/** Splits one line of text into plain, bold, italic, code and math runs. Unmatched markers stay as plain text. */
export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push(plain(text.slice(last, m.index)));
    const raw = m[0];
    if (m[1]) out.push({ kind: "code", text: raw.slice(1, -1) });
    else if (m[2]) out.push({ kind: "bold", text: raw.slice(2, -2) });
    else if (m[3]) out.push({ kind: "math", text: texToText(raw.startsWith("\\(") ? raw.slice(2, -2) : raw.slice(1, -1)) });
    else out.push({ kind: "italic", text: raw.slice(1, -1) });
    last = m.index! + raw.length;
  }
  if (last < text.length) out.push(plain(text.slice(last)));
  return out;
}

const MARKER = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/;
const HEADING = /^\s{0,3}(#{1,4})\s+(.*)$/;

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  const lines = source.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  let paragraph: string[] = [];
  // Open lists, innermost last, each with the column its markers start at.
  let stack: Array<{ list: List; indent: number; owner: Item | null }> = [];
  let tail: Item | null = null;

  const closeParagraph = () => { if (paragraph.length) blocks.push({ kind: "paragraph", inline: inline(paragraph.join(" ")) }); paragraph = []; };
  const closeLists = () => { stack = []; tail = null; };

  for (const line of lines) {
    if (!line.trim()) { closeParagraph(); closeLists(); continue; }
    const heading = HEADING.exec(line);
    if (heading) { closeParagraph(); closeLists(); blocks.push({ kind: "heading", level: heading[1]!.length, inline: inline(heading[2]!.trim()) }); continue; }
    const marker = MARKER.exec(line);
    if (marker) {
      closeParagraph();
      const indent = marker[1]!.length, ordered = Boolean(marker[3]);
      const item: Item = { inline: inline(marker[4]!), children: null };
      while (stack.length && indent < stack.at(-1)!.indent) stack.pop();
      const top = stack.at(-1);
      const make = (): List => ({ ordered, start: marker[3] ? Number(marker[3]) : 1, items: [item] });
      if (top && indent >= top.indent + 2 && tail) {
        // Deeper than the current list: it belongs under the item just written.
        const child = make();
        tail.children = child;
        stack.push({ list: child, indent, owner: tail });
      } else if (top && top.list.ordered === ordered) {
        top.list.items.push(item);
      } else {
        // A different kind of list at the same depth starts a new one next to it (or under the same parent item).
        const list = make();
        stack.pop();
        if (top?.owner) top.owner.children = list; else blocks.push({ kind: "list", list });
        stack.push({ list, indent, owner: top?.owner ?? null });
      }
      tail = item;
      continue;
    }
    if (tail && stack.length) { tail.inline.push({ kind: "text", text: " " }, ...inline(line.trim())); continue; }   // a wrapped line of the same item
    closeLists();
    paragraph.push(line.trim());
  }
  closeParagraph();
  return blocks;
}
