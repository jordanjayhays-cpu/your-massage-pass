import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isNoTagPath } from "@/lib/clarity";
import { needsChoice } from "@/components/ConsentBanner";

// The privacy page (section 9) promises that neither the Google tag nor
// Clarity loads before "Accept", and the review asked that addresses carrying
// a person's token or contact never reach either (19 Nov 2026).
const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");

describe("tags load only after Accept, and never on token pages", () => {
  it("index.html loads gtag.js only inside __mcLoadGtag, which checks the choice and the path", () => {
    const html = read("index.html");
    const fn = html.slice(html.indexOf("window.__mcLoadGtag = function"));
    expect(fn.length).toBeGreaterThan(0);
    const body = fn.slice(0, fn.indexOf("};"));
    expect(body).toMatch(/!granted\(\)/);
    expect(body).toMatch(/noTagPath\(\)/);
    expect(body).toMatch(/googletagmanager\.com\/gtag\/js/);
    // The only place the script is added.
    expect(html.split("googletagmanager.com/gtag/js").length - 1).toBe(1);
    for (const p of ["/unsubscribe", "/review", "/r/", "/offers-permission"]) expect(html).toContain(`'${p}'`);
  });

  it("public/go.html loads gtag.js and Clarity only with the choice granted", () => {
    const html = read("public/go.html");
    const g = html.slice(html.indexOf("function loadGtag()"));
    expect(g.slice(0, g.indexOf("}"))).toMatch(/!consentGranted\(\)/);
    const c = html.slice(html.indexOf("function loadClarity()"));
    expect(c.slice(0, c.indexOf("\n"))).toBeTruthy();
    expect(c.slice(0, 200)).toMatch(/!consentGranted\(\)/);
  });

  it("the permission page loads nothing from another host: its postcard images are this site's own files", () => {
    const page = read("src/pages/OffersPermission.tsx") + read("src/pages/OffersPermission.css");
    expect(page).not.toMatch(/https?:\/\//);
    for (const f of ["wordmark-terracotta.png", "stamp.png", "stamp-es.png"]) {
      expect(read("src/pages/OffersPermission.tsx") + read("src/lib/marketingOptIn.ts")).toContain(`/email/permission-postcard/${f}`);
      expect(readFileSync(resolve(__dirname, "../../public/email/permission-postcard", f)).length).toBeGreaterThan(1000);
    }
  });

  it("the cookie bar never shows on the permission page (a second yes/no beside the answer), and still does elsewhere", () => {
    const at = (p: string) => window.history.replaceState({}, "", p);
    try {
      localStorage.removeItem("mc_consent");
      localStorage.removeItem("mc_nt");
      at("/offers-permission?lang=en");
      expect(needsChoice()).toBe(false);
      at("/");
      expect(needsChoice()).toBe(true);
      at("/unsubscribe");
      expect(needsChoice()).toBe(true);
    } finally {
      at("/");
    }
  });

  it("Clarity never runs on a page whose address carries a token or a contact", () => {
    for (const p of ["/unsubscribe", "/review", "/r/abc123", "/offers-permission"]) expect(isNoTagPath(p), p).toBe(true);
    for (const p of ["/", "/privacy", "/reviews", "/studios", "/rio"]) expect(isNoTagPath(p), p).toBe(false);
  });
});
