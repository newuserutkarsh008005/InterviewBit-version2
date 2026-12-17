import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button, Icon, Loading } from "../../ui";
import type { Range } from "../../services/admin.ts";
import { useShell } from "../context.ts";
import { App } from "../parts.tsx";
import { AdminContext } from "./AdminContext.tsx";
import { GROUPS, sectionOf, type SectionId } from "./logic.ts";
import { AccessDenied } from "./ui/States.tsx";
import { DateRange } from "./ui/DateRange.tsx";
import { SearchBox } from "./ui/Filters.tsx";
import "./admin.css";

const SCREENS: Record<SectionId, React.LazyExoticComponent<() => ReactNode>> = {
  overview: lazy(() => import("./sections/Overview.tsx")),
  site: lazy(() => import("./sections/SiteAnalytics.tsx")),
  contests: lazy(() => import("./sections/Contests.tsx")),
  questions: lazy(() => import("./sections/Questions.tsx")),
  users: lazy(() => import("./sections/Users.tsx")),
  companies: lazy(() => import("./sections/Companies.tsx")),
  content: lazy(() => import("./sections/Content.tsx")),
  ai: lazy(() => import("./sections/AiVoice.tsx")),
  announcements: lazy(() => import("./sections/Announcements.tsx")),
  failures: lazy(() => import("./sections/Failures.tsx")),
  audit: lazy(() => import("./sections/AuditLog.tsx")),
};

/**
 * The Admin Console. It is shown only to a signed-in ADMIN, and a direct visit by anyone else lands on a plain "not available" screen.
 * That is a convenience, not security: every request below is checked by the server, which refuses anyone who is not an admin.
 */
export default function AdminConsole() {
  const { user, session } = useShell();
  if (session.status === "loading") return <App name="admin" title="Admin Console"><Loading label="Checking your session" /></App>;
  if (!user) return <App name="admin" title="Admin Console"><AccessDenied title="Sign in to continue" description="The Admin Console is for signed-in administrators." /></App>;
  if (user.role !== "ADMIN") return <App name="admin" title="Admin Console"><AccessDenied /></App>;
  return <Console />;
}

type Drawer = { key: string; title: string; content: ReactNode };

function Console() {
  const { section: routed } = useParams();
  const navigate = useNavigate();
  const section = sectionOf(routed);
  const [range, setRange] = useState<Range>({ preset: "7d" });
  const [search, setSearch] = useState("");
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const opener = useRef<Element | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  // A different section starts clean: its own search, and no drawer from the last one.
  useEffect(() => { setSearch(""); setDrawer(null); }, [section.id]);
  useEffect(() => { if (drawer) heading.current?.focus(); }, [drawer?.key]);

  const openDrawer = useCallback((d: Drawer) => { opener.current = document.activeElement; setDrawer(d); }, []);
  const closeDrawer = useCallback(() => { setDrawer(null); (opener.current as HTMLElement | null)?.focus?.(); }, []);
  const value = useMemo(() => ({ range, search, openDrawer, closeDrawer, drawerKey: drawer?.key ?? null }), [range, search, openDrawer, closeDrawer, drawer?.key]);
  const Screen = SCREENS[section.id];

  return (
    <AdminContext value={value}>
      <App name="admin" title="Admin Console">
        <div className="adm" data-drawer={drawer ? "open" : undefined}>
          <nav className="adm-side" aria-label="Admin sections">
            {GROUPS.map((g) => (
              <div key={g.group} className="adm-group">
                <h2>{g.group}</h2>
                <ul>{g.sections.map((s) => (
                  <li key={s.id}><button type="button" aria-current={s.id === section.id ? "page" : undefined} onClick={() => navigate(`/admin/${s.id}`)}>{s.label}</button></li>
                ))}</ul>
              </div>
            ))}
          </nav>
          <div className="adm-main">
            <div className="adm-top" role="toolbar" aria-label={`${section.label} controls`}>
              <h2 className="adm-title">{section.label}</h2>
              {section.range && <DateRange value={range} onChange={setRange} />}
              {section.search ? <SearchBox value={search} onChange={setSearch} placeholder={section.search} /> : <span className="adm-nosearch app-muted">No search in this section</span>}
            </div>
            <div className="adm-work">
              <Suspense fallback={<Loading label={`Loading ${section.label}`} />}><Screen key={section.id} /></Suspense>
            </div>
          </div>
          {drawer && (
            <aside className="adm-drawer" aria-labelledby="adm-drawer-title">
              <header>
                <h2 id="adm-drawer-title" tabIndex={-1} ref={heading}>{drawer.title}</h2>
                <Button variant="quiet" onClick={closeDrawer} aria-label="Close details"><Icon name="close" /></Button>
              </header>
              <div className="adm-drawer-body" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); closeDrawer(); } }}>{drawer.content}</div>
            </aside>
          )}
        </div>
      </App>
    </AdminContext>
  );
}
