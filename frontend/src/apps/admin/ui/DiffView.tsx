import { diffJson, show } from "../logic.ts";

const WORD = { added: "Added", removed: "Removed", changed: "Changed" } as const;

/** Before and after of an audited change, field by field. The kind is written out, so colour is never the only cue. */
export function DiffView({ before, after }: { before: unknown; after: unknown }) {
  const changes = diffJson(before, after);
  if (changes.length === 0) return <p className="app-muted">No field-level changes were recorded.</p>;
  return (
    <table className="adm-diff">
      <caption className="os-sr-only">Changes</caption>
      <thead><tr><th scope="col">Field</th><th scope="col">Change</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
      <tbody>{changes.map((c) => (
        <tr key={c.path} data-kind={c.kind}>
          <th scope="row"><code>{c.path}</code></th><td>{WORD[c.kind]}</td>
          <td><code>{c.kind === "added" ? "—" : show(c.before)}</code></td><td><code>{c.kind === "removed" ? "—" : show(c.after)}</code></td>
        </tr>
      ))}</tbody>
    </table>
  );
}
