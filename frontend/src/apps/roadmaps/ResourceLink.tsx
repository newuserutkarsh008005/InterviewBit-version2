import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { inAppPath } from "./links.ts";

/** A video opens in the Video Player window and a notes page in the Reader window. Anything else falls back to the browser. */
export function ResourceLink({ url, className, title, children }: { url: string; className?: string; title?: string; children: ReactNode }) {
  const path = inAppPath(url);
  return path
    ? <Link to={path} className={className} title={title}>{children}</Link>
    : <a href={url} target="_blank" rel="noopener noreferrer" className={className} title={title}>{children}</a>;
}
