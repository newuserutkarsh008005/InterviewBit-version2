import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { listCompanies } from "../services/learning.ts";
import { EmptyState } from "../ui";
import { useResource } from "./data.ts";
import { App, Resource, Unavailable } from "./parts.tsx";
import { CompanyDetail } from "./company/CompanyDetail.tsx";
import { CompanySidebar } from "./company/CompanySidebar.tsx";
import { visibleCompanies, type CompanySort } from "./company/model.ts";
import "./company/company.css";

export default function CompanyLab() {
  const { slug } = useParams();
  const companies = useResource("companies", listCompanies, 5 * 60_000);
  const [needle, setNeedle] = useState("");
  const [sort, setSort] = useState<CompanySort>("name");
  return (
    <App name="company" title="Company Lab" meta="Built only from company tags on stored questions. No frequency figures or interview experiences are published.">
      <Resource state={companies} label="companies">{(rows) => rows.length === 0 ? (
        <Unavailable icon="company" title="Company preparation is not available yet" missing="No question in the bank carries a company tag, so there is nothing honest to show per company. This page fills in by itself when tagged questions are published.">
          <Link className="os-button" to="/questions">Browse the whole question bank</Link>
        </Unavailable>
      ) : <Lab rows={rows} slug={slug} needle={needle} setNeedle={setNeedle} sort={sort} setSort={setSort} />}</Resource>
    </App>
  );
}

function Lab({ rows, slug, needle, setNeedle, sort, setSort }: { rows: Array<{ slug: string; name?: string; questionCount: number }>; slug: string | undefined; needle: string; setNeedle: (v: string) => void; sort: CompanySort; setSort: (v: CompanySort) => void }) {
  const shown = useMemo(() => visibleCompanies(rows, needle, sort), [rows, needle, sort]);
  return (
    <div className="co" data-selected={slug ? "true" : undefined}>
      <CompanySidebar rows={rows} shown={shown} selected={slug} needle={needle} setNeedle={setNeedle} sort={sort} setSort={setSort} />
      {slug ? <CompanyDetail key={slug} slug={slug} fallbackName={rows.find((c) => c.slug === slug)?.name} /> : <div className="co-empty"><EmptyState icon="company" title="Choose a company" description="See how many tagged problems exist and how ready you are." /></div>}
    </div>
  );
}
