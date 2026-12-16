import type { Block, Inline, List } from "./markdown.ts";
import { parseMarkdown } from "./markdown.ts";

const run = (parts: Inline[]) => parts.map((p, i) => p.kind === "bold" ? <strong key={i}>{p.text}</strong> : p.kind === "italic" ? <em key={i}>{p.text}</em> : p.kind === "code" ? <code key={i}>{p.text}</code> : p.kind === "math" ? <span key={i} className="md-math">{p.text}</span> : p.text);

function Lists({ list }: { list: List }) {
  const Tag = list.ordered ? "ol" : "ul";
  return <Tag start={list.ordered && list.start !== 1 ? list.start : undefined}>{list.items.map((item, i) => <li key={i}>{run(item.inline)}{item.children && <Lists list={item.children} />}</li>)}</Tag>;
}

/** An assistant reply's prose, laid out as real paragraphs and lists instead of raw Markdown symbols. */
export function Markdown({ text }: { text: string }) {
  return <>{parseMarkdown(text).map((b: Block, i) => b.kind === "heading" ? <h4 key={i} className="md-heading">{run(b.inline)}</h4> : b.kind === "list" ? <Lists key={i} list={b.list} /> : <p key={i}>{run(b.inline)}</p>)}</>;
}
