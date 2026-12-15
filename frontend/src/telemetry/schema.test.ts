import { describe, expect, it } from "vitest";
import { apiTemplate, cleanMessage, fingerprint, FEATURES, isFeature, referrerHostOf, routeTemplate, screenClass, stackKey, utmFrom } from "./schema.ts";

describe("page routes become templates", () => {
  it("never keeps a slug, an id, a query or a hash", () => {
    expect(routeTemplate("/studio/two-sum")).toBe("/studio/:slug"); expect(routeTemplate("/questions/two-sum?x=1#y")).toBe("/questions/:slug");
    expect(routeTemplate("/questions/by/topic/arrays")).toBe("/questions/by/:kind/:slug"); expect(routeTemplate("/interviews/9f2c7a1e-0000-4000-8000-000000000000")).toBe("/interviews/:id");
    expect(routeTemplate("/company/accenture54")).toBe("/company/:slug");
  });
  it("keeps plain app paths and fixed panes and sections", () => {
    expect(routeTemplate("/")).toBe("/"); expect(routeTemplate("/voice")).toBe("/voice"); expect(routeTemplate("/settings/privacy")).toBe("/settings/privacy"); expect(routeTemplate("/admin/users")).toBe("/admin/users");
    expect(routeTemplate("/admin/site/errors")).toBe("/admin/site/:param");
  });
  it("hides the second part of any unknown path by default", () => { expect(routeTemplate("/something/jane.doe@example.com")).toBe("/something/:param"); expect(routeTemplate("/unknown/anything/else")).toBe("/unknown/:param"); expect(routeTemplate("/x/")).toBe("/x"); });
});

describe("API paths become templates", () => {
  it("replaces ids and slugs so endpoints group together and nothing identifying remains", () => {
    expect(apiTemplate("/questions/two-sum/attempts?page=2")).toBe("/questions/:slug/attempts");
    expect(apiTemplate("/voice-interviews/9f2c7a1e-0000-4000-8000-000000000000/turns")).toBe("/voice-interviews/:id/turns");
    expect(apiTemplate("/admin/users/12345")).toBe("/admin/users/:id"); expect(apiTemplate("/practice/revision/two-sum")).toBe("/practice/revision/:slug");
    expect(apiTemplate("/companies/acme/readiness")).toBe("/companies/:slug/readiness"); expect(apiTemplate("/users/me@example.com")).toBe("/users/:id");
  });
  it("keeps fixed words after a collection", () => { expect(apiTemplate("/contests/upcoming")).toBe("/contests/upcoming"); expect(apiTemplate("/questions/metadata")).toBe("/questions/metadata"); expect(apiTemplate("/auth/me")).toBe("/auth/me"); });
});

describe("error messages are made safe", () => {
  it("removes emails, addresses and long numbers, and shortens", () => {
    const out = cleanMessage("Failed for jane@example.com at https://x.test/a?token=abc id 12345678"); expect(out).not.toMatch(/jane|x\.test|token|12345678/); expect(out).toContain("[email]"); expect(out).toContain("[url]");
    expect(cleanMessage("x".repeat(500))).toHaveLength(160); expect(cleanMessage(undefined)).toBe("Unknown error"); expect(cleanMessage(new TypeError("bad"))).toBe("TypeError: bad");
  });
  it("groups the same bug together whatever the address or line", () => {
    const a = "TypeError: x\n    at f (https://a.test/app.js?v=1:10:5)\n    at g (https://a.test/app.js?v=1:20:7)"; const b = "TypeError: x\n    at f (https://b.test/app.js?v=2:99:1)\n    at g (https://b.test/app.js?v=2:3:3)";
    expect(stackKey(a)).toBe(stackKey(b)); expect(fingerprint("js", "m", stackKey(a))).toBe(fingerprint("js", "m", stackKey(b))); expect(fingerprint("js", "m", "")).not.toBe(fingerprint("js", "n", ""));
    expect(fingerprint("a")).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("approved features", () => {
  it("accepts only names on the list", () => { for (const f of FEATURES) expect(isFeature(f)).toBe(true); expect(isFeature("search_text")).toBe(false); expect(isFeature(undefined)).toBe(false); expect(isFeature("interview_started ")).toBe(false); });
});

describe("visit context", () => {
  it("classes the screen", () => { expect(screenClass(390)).toBe("phone"); expect(screenClass(800)).toBe("tablet"); expect(screenClass(1440)).toBe("desktop"); });
  it("keeps only the five standard campaign fields, and only plain values", () => {
    expect(utmFrom("?utm_source=news&utm_medium=email&q=secret&utm_campaign=<script>")).toEqual({ utm_source: "news", utm_medium: "email" }); expect(utmFrom("?q=secret")).toBeUndefined();
  });
  it("reports only another site's host, never a path or its own", () => {
    expect(referrerHostOf("https://news.example.com/a/b?c=d", "app.test")).toBe("news.example.com"); expect(referrerHostOf("https://app.test/x", "app.test")).toBeUndefined(); expect(referrerHostOf("", "app.test")).toBeUndefined(); expect(referrerHostOf("not a url", "a")).toBeUndefined();
  });
});
