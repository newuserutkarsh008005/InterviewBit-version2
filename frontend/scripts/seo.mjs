// Writes the public, crawlable pages (roadmaps, robots.txt, sitemap.xml) into public/. Run: npm run seo
// SITE_URL must be the real address, e.g. SITE_URL=https://example.com npm run seo
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pub = join(here, "..", "public");
const data = join(here, "..", "..", "docs", "roadmap");
const fromVercel = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : ""; // set by Vercel at build
const site = (process.env.SITE_URL || fromVercel).replace(/\/+$/, "");
if (!site) console.warn("SITE_URL is not set: no canonical links or sitemap.xml were written. Set it before deploying.");
const abs = (path) => `${site}${path}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const roadmaps = [
  { file: "fullstack", slug: "full-stack-developer-roadmap", name: "Full Stack Developer Roadmap", lead: "From JavaScript basics to system design, AI and industry-level capstones, with Hindi and English videos for every topic." },
  { file: "cloud", slug: "cloud-engineering-devops-roadmap", name: "Cloud and DevOps Engineering Roadmap", lead: "Linux, networking, AWS, Docker, Kubernetes, Terraform, CI/CD, serverless and observability, stage by stage." },
  { file: "ml", slug: "machine-learning-roadmap", name: "Machine Learning Roadmap", lead: "Python, maths, classical ML, deep learning, NLP, LLMs, RAG and MLOps, with projects reviewed from your GitHub link." },
  { file: "cloud-ml", slug: "cloud-machine-learning-roadmap", name: "Cloud and Machine Learning Roadmap", lead: "Train, serve and operate ML and LLM systems on the cloud: SageMaker, GPUs, vector stores and AI reliability." }
];

const css = "body{font:16px/1.6 system-ui,sans-serif;max-width:860px;margin:0 auto;padding:24px;color:#14181f}a{color:#0b6b82}h1{line-height:1.2}li{margin:2px 0}.cta{display:inline-block;margin:12px 0;padding:10px 18px;background:#0b6b82;color:#fff;border-radius:8px;text-decoration:none}nav a{margin-right:14px}";
const page = ({ title, description, path, body, ld }) => `<!doctype html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title><meta name="description" content="${esc(description)}">
${site ? `<link rel="canonical" href="${esc(abs(path))}">` : ""}
<meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">${site ? `<meta property="og:url" content="${esc(abs(path))}">` : ""}
<meta name="twitter:card" content="summary">
${ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>` : ""}
<style>${css}</style></head><body>
<nav><a href="/">InterviewBit OS</a><a href="/roadmaps">Roadmaps</a></nav>
${body}
</body></html>
`;

mkdirSync(join(pub, "roadmaps"), { recursive: true });
const urls = ["/", "/roadmaps"];

for (const r of roadmaps) {
  let d;
  try { d = JSON.parse(readFileSync(join(data, `${r.file}.json`), "utf8")); } catch { console.warn(`${r.file}.json not found: keeping the page already in public/`); urls.push(`/roadmaps/${r.slug}`); continue; }
  const stages = d.sections.flatMap((s) => s.stages);
  const topics = stages.flatMap((s) => s.topics);
  const path = `/roadmaps/${r.slug}`;
  const body = `<h1>${esc(r.name)}</h1><p>${esc(r.lead)}</p>
<p>${d.sections.length} sections, ${stages.length} stages and ${topics.length} major topics. Each stage has learning videos and notes, a project reviewed by AI from a public GitHub link, and a short test to unlock the next stage.</p>
<a class="cta" href="/">Start this roadmap free</a>
${d.sections.map((s) => `<h2>${esc(s.title)}</h2><p>${esc(s.objective)}</p>${s.milestone ? `<p><strong>Milestone:</strong> ${esc(s.milestone)}</p>` : ""}
${s.stages.map((st) => `<h3>${esc(st.title)}</h3><ul>${st.topics.map((t) => `<li><strong>${esc(t.title)}</strong>${t.video ? ` (video: ${esc(t.video.title)}${t.video.language === "hi" ? ", Hindi" : ""})` : ""}${t.subtopics?.length ? `<ul>${t.subtopics.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</li>`).join("")}</ul>`).join("")}`).join("\n")}`;
  writeFileSync(join(pub, `${path}.html`), page({
    title: `${r.name} (with Hindi videos and projects)`,
    description: `${r.lead} ${stages.length} stages, ${topics.length} topics.`.slice(0, 300),
    path, body,
    ld: { "@context": "https://schema.org", "@type": "Course", name: r.name, description: r.lead, provider: { "@type": "Organization", name: "InterviewBit OS", ...(site ? { url: site } : {}) }, hasCourseInstance: { "@type": "CourseInstance", courseMode: "online" } }
  }));
  urls.push(path);
}

writeFileSync(join(pub, "roadmaps.html"), page({
  title: "Free developer roadmaps: Full Stack, Cloud, DevOps, Machine Learning",
  description: "Guided roadmaps with Hindi and English videos, projects reviewed by AI from your GitHub link, and tests that unlock each stage.",
  path: "/roadmaps",
  body: `<h1>Developer roadmaps</h1><p>Pick a path. Each stage has videos and notes, a project reviewed by AI, and a test to move on.</p><ul>${roadmaps.map((r) => `<li><a href="/roadmaps/${r.slug}">${esc(r.name)}</a>: ${esc(r.lead)}</li>`).join("")}</ul><a class="cta" href="/">Open the app</a>`
}));

writeFileSync(join(pub, "robots.txt"), `User-agent: *\nAllow: /\nDisallow: /api/\n${site ? `\nSitemap: ${abs("/sitemap.xml")}\n` : ""}`);
const day = new Date().toISOString().slice(0, 10);
if (site) writeFileSync(join(pub, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(abs(u))}</loc><lastmod>${day}</lastmod></url>`).join("\n")}\n</urlset>\n`);
console.log(`wrote ${urls.length} pages`);
