import { Markdown } from "../assistant/Markdown.tsx";
import { inline } from "../assistant/markdown.ts";
import { EXAMS, type OppeQuestion } from "./attempt.ts";

const cell = (text: string) => inline(text).map((part, i) => part.kind === "code" ? <code key={i}>{part.text}</code> : part.text);
const cells = (row: string) => row.trim().slice(1, -1).split("|").map((c) => c.trim());

/** Prose with the two things the shared Markdown reader leaves out: fenced code and tables. */
function Prose({ text }: { text: string }) {
  return <>{text.split(/```[a-z]*\n([\s\S]*?)```/).map((part, i) => {
    if (i % 2) return <pre key={i}>{part.trimEnd()}</pre>;
    return part.split(/((?:^\|.*\|[ \t]*(?:\n|$))+)/m).map((chunk, j) => {
      if (!(j % 2)) return <Markdown key={`${i}.${j}`} text={chunk} />;
      const [head, , ...rows] = chunk.trim().split("\n");
      return (
        <table key={`${i}.${j}`}>
          <thead><tr>{cells(head!).map((c, k) => <th key={k}>{cell(c)}</th>)}</tr></thead>
          <tbody>{rows.map((row, r) => <tr key={r}>{cells(row).map((c, k) => <td key={k}>{cell(c)}</td>)}</tr>)}</tbody>
        </table>
      );
    });
  })}</>;
}

export function Statement({ question }: { question: OppeQuestion }) {
  return (
    <div className="oppe-statement">
      <h2>{question.title}</h2>
      <p className="app-muted">{question.exam === "ADMIN" ? "" : `${EXAMS[question.exam] ?? question.exam} · Section ${question.section}, problem ${question.problem}`}</p>
      <Prose text={question.statement} />
      <h2>Examples</h2>
      {question.examples.map((example, i) => (
        <div key={i}>
          <p className="app-muted">Input</p><pre>{example.input}</pre>
          <p className="app-muted">Output</p><pre>{example.output}</pre>
          {example.explanation && <p className="app-muted">{example.explanation}</p>}
        </div>
      ))}
    </div>
  );
}
