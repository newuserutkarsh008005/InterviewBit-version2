import { useParams } from "react-router-dom";
import { EmptyState } from "../ui";
import { fromReaderId } from "./roadmaps/links.ts";

/** Shows a notes page inside its own window. Some sites refuse to be shown inside another page, so the address and a button to open it in the browser are always there. */
export default function Reader() {
  const { id } = useParams();
  const url = id ? fromReaderId(id) : null;
  if (!url) return <EmptyState icon="notebook" title="Nothing to read" description="Open a notes link from a roadmap and it shows here." />;
  const host = new URL(url).hostname.replace(/^www\./, "");
  return (
    <div className="reader">
      <div className="reader-bar">
        <span className="reader-host" title={url}>{host}</span>
        <a className="reader-open" href={url} target="_blank" rel="noopener noreferrer">Open in browser</a>
      </div>
      <iframe key={url} className="reader-frame" title={`Notes from ${host}`} src={url} sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms" referrerPolicy="no-referrer" />
    </div>
  );
}
