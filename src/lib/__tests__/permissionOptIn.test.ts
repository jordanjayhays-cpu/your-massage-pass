import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/siteVisit", () => ({ trackEvent: vi.fn() }));

import { trackEvent } from "@/lib/siteVisit";
import { CONSENT_COPY, CONSENT_URL, PERMISSION_COPY, savePermission } from "@/lib/marketingOptIn";

// The one permission email (the Kelly rule's one exception, Jordan, 1 Dec 2026).
const TOKEN = "y" + "abcdefghijklmnop".repeat(10);
const dashProblem = (t: string) => (/[–—]/.test(t) || /\p{L} - \p{L}/u.test(t) ? "dash" : null);
function res(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

describe("the permission page's contract with the consent function", () => {
  beforeEach(() => vi.mocked(trackEvent).mockClear());
  afterEach(() => vi.restoreAllMocks());

  it("sends the token, the exact words and the language, and nothing personal", async () => {
    const f = vi.fn().mockResolvedValue(res(200, { ok: true }));
    const r = await savePermission({ choice: "yes", lang: "en", p: TOKEN }, { fetchImpl: f as unknown as typeof fetch });
    expect(r).toEqual({ ok: true });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(CONSENT_URL);
    expect(JSON.parse(String(init.body))).toEqual({ choice: "yes", source: "permission_email", wording: PERMISSION_COPY.en.notice, lang: "en", p: TOKEN });
    expect(vi.mocked(trackEvent)).toHaveBeenCalledWith("consent_saved", { meta: { source: "permission_email", choice: "yes" } });
  });

  it("passes a preview through, so the page never says Saved for a preview", async () => {
    const f = vi.fn().mockResolvedValue(res(200, { ok: true, preview: true }));
    expect(await savePermission({ choice: "no", lang: "es", p: TOKEN }, { fetchImpl: f as unknown as typeof fetch })).toEqual({ ok: true, preview: true });
    expect(JSON.parse(String(f.mock.calls[0][1].body)).wording).toBe(PERMISSION_COPY.es.notice);
  });

  it("a malformed link is refused here, before any request", async () => {
    const f = vi.fn();
    expect(await savePermission({ choice: "yes", lang: "en", p: "z" + "a".repeat(100) }, { fetchImpl: f as unknown as typeof fetch })).toEqual({ ok: false, error: "bad_link" });
    expect(f).not.toHaveBeenCalled();
  });

  it("an expired yes and a refusal are not retried; a server failure is, once", async () => {
    const f410 = vi.fn().mockResolvedValue(res(410, { ok: false, error: "expired" }));
    expect(await savePermission({ choice: "yes", lang: "en", p: TOKEN }, { fetchImpl: f410 as unknown as typeof fetch })).toEqual({ ok: false, error: "http_410:expired" });
    expect(f410).toHaveBeenCalledTimes(1);
    const f500 = vi.fn().mockResolvedValue(res(500, { ok: false }));
    const r = await savePermission({ choice: "yes", lang: "en", p: TOKEN }, { fetchImpl: f500 as unknown as typeof fetch, retryDelayMs: 0 });
    expect([r.ok, f500.mock.calls.length]).toEqual([false, 2]);
    expect(vi.mocked(trackEvent)).toHaveBeenCalledWith("consent_save_error", expect.anything());
  });

  it("the page's words are the consent function's PERMISSION_WORDING, letter for letter", () => {
    const src = readFileSync(resolve(__dirname, "../../../supabase/functions/consent/index.ts"), "utf8");
    const block = src.slice(src.indexOf("export const PERMISSION_WORDING"));
    const en = /\n\s*en: "([^"]+)"/.exec(block)?.[1];
    const es = /\n\s*es: "([^"]+)"/.exec(block)?.[1];
    expect(PERMISSION_COPY.en.notice).toBe(en);
    expect(PERMISSION_COPY.es.notice).toBe(es);
  });

  it("the same two buttons as every other booking path, and no dashes anywhere", () => {
    expect([PERMISSION_COPY.en.yes, PERMISSION_COPY.en.no, PERMISSION_COPY.es.yes, PERMISSION_COPY.es.no]).toEqual([CONSENT_COPY.en.yes, CONSENT_COPY.en.no, CONSENT_COPY.es.yes, CONSENT_COPY.es.no]);
    for (const lang of ["en", "es"] as const) for (const [k, v] of Object.entries(PERMISSION_COPY[lang])) expect(dashProblem(v), `${lang}.${k}`).toBeNull();
  });

  it("never promises not to ask again (every booking path asks: the Kelly rule), only that this email does not repeat", () => {
    for (const lang of ["en", "es"] as const) {
      const all = Object.values(PERMISSION_COPY[lang]).join(" ");
      expect(all).not.toMatch(/ask again|volveremos a preguntar/i);
    }
    expect(PERMISSION_COPY.en.savedNo).toContain("we will not email you about this again");
  });

  it("asks about email only, and promises nothing", () => {
    for (const lang of ["en", "es"] as const) {
      const all = Object.values(PERMISSION_COPY[lang]).join(" ");
      expect(all).not.toMatch(/WhatsApp/);
      expect(all).not.toMatch(/€|%|\bfree\b|gratis/i);
    }
  });
});
