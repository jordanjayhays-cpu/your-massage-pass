import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";
import { requestFlowHref, requestFlowTarget } from "../requestFlowRedirect";

const HOST = "book.massageclub.io";

const target = (url: string, opts: { host?: string; session?: boolean } = {}) => {
  const u = new URL(url, "https://" + (opts.host ?? HOST));
  return requestFlowTarget(u.pathname, u.search, u.hash, opts.host ?? HOST, !!opts.session);
};

describe("requestFlowTarget", () => {
  it("leaves / to the landing page (Jordan, 17 Dec), whatever the query", () => {
    expect(target("/")).toBeNull();
    expect(target("/?lang=es&utm_source=ig")).toBeNull();
    expect(target("/?gclid=x")).toBeNull();
    expect(target("/?src=wa")).toBeNull();
    expect(target("/", { host: "localhost" })).toBeNull();
    expect(target("/", { host: "book.localhost" })).toBeNull();
  });

  it("keeps every query parameter and adds src", () => {
    const t = target("/start?lang=es&utm_source=ig");
    expect(t).toBe("/reserve?lang=es&utm_source=ig&src=start");
    const p = new URLSearchParams(t!.split("?")[1]);
    expect(p.get("lang")).toBe("es");
    expect(p.get("utm_source")).toBe("ig");
  });

  it("keeps lang and nt in order", () => {
    expect(target("/book?lang=es&nt=1")).toBe("/reserve?lang=es&nt=1&src=book");
  });

  it("labels Google Ads clicks src=google", () => {
    expect(target("/start?gclid=x")).toBe("/reserve?gclid=x&src=google");
    expect(target("/start?gbraid=y")).toBe("/reserve?gbraid=y&src=google");
    expect(target("/book?wbraid=z")).toBe("/reserve?wbraid=z&src=google");
  });

  it("never overwrites an existing src", () => {
    expect(target("/start?src=wa")).toBe("/reserve?src=wa");
  });

  it("maps /start, /book and /booking, with or without a trailing slash", () => {
    expect(target("/start")).toBe("/reserve?src=start");
    expect(target("/start/")).toBe("/reserve?src=start");
    expect(target("/book")).toBe("/reserve?src=book");
    expect(target("/book/")).toBe("/reserve?src=book");
    expect(target("/booking")).toBe("/reserve?src=book");
  });

  it("drops the hash", () => {
    expect(target("/start#top")).toBe("/reserve?src=start");
  });

  it("leaves Supabase sign-in links on / to Login", () => {
    expect(target("/#access_token=x")).toBeNull();
    expect(target("/#refresh_token=x")).toBeNull();
    expect(target("/#error_description=expired")).toBeNull();
    expect(target("/#type=recovery")).toBeNull();
    expect(target("/?code=abc")).toBeNull();
    expect(target("/?token_hash=abc&type=magiclink")).toBeNull();
    expect(target("/?error=access_denied")).toBeNull();
  });

  it("the old wizard pages leave even for a signed-in visitor", () => {
    expect(target("/", { session: true })).toBeNull();
    expect(target("/book", { session: true })).toBe("/reserve?src=book");
  });

  it("does nothing on other paths", () => {
    expect(target("/login")).toBeNull();
    expect(target("/studios")).toBeNull();
    expect(target("/spa-calma")).toBeNull();
    expect(target("/book/spa-calma")).toBeNull();
    expect(target("/reserve")).toBeNull();
  });

  it("stays with ?stay=1", () => {
    expect(target("/start?stay=1")).toBeNull();
    expect(target("/book?stay=1")).toBeNull();
  });

  it("only leaves on the booking host and local previews", () => {
    expect(target("/book", { host: "your-massage-pass.vercel.app" })).toBeNull();
    expect(target("/start", { host: "massageclub.io" })).toBeNull();
    expect(target("/start", { host: "localhost" })).toBe("/reserve?src=start");
    expect(target("/book", { host: "book.localhost" })).toBe("/reserve?src=book");
  });

  it("cleans a hand-typed src and replaces an invalid one", () => {
    expect(target("/start?src=IG")).toBe("/reserve?src=ig");
    expect(target("/start?src=ig_bio&lang=es")).toBe("/reserve?src=ig-bio&lang=es");
    expect(target("/start?src=not%20valid")).toBe("/reserve?src=start");
    expect(target("/book?src=x.y&gclid=1")).toBe("/reserve?src=google&gclid=1");
  });

  it("stays on Lovable previews", () => {
    expect(target("/book", { host: "abc.lovableproject.com" })).toBeNull();
    expect(target("/start", { host: "id-preview--abc.lovable.app" })).toBeNull();
  });
});

/** The landing's Book button (Login.tsx) on "/" and /login. */
describe("requestFlowHref", () => {
  it("opens /reserve with src=home", () => {
    expect(requestFlowHref("", "home")).toBe("/reserve?src=home");
    expect(requestFlowHref("?", "login")).toBe("/reserve?src=login");
  });

  it("carries lang, nt and utm_* through", () => {
    expect(requestFlowHref("?lang=es&nt=1", "home")).toBe("/reserve?lang=es&nt=1&src=home");
    expect(requestFlowHref("?utm_source=ig&utm_campaign=dec", "home")).toBe("/reserve?utm_source=ig&utm_campaign=dec&src=home");
  });

  it("a Google Ads visitor who landed on / still counts as src=google", () => {
    expect(requestFlowHref("?gclid=x", "home")).toBe("/reserve?gclid=x&src=google");
    expect(requestFlowHref("?gbraid=y&utm_source=google", "home")).toBe("/reserve?gbraid=y&utm_source=google&src=google");
    expect(requestFlowHref("?wbraid=z", "home")).toBe("/reserve?wbraid=z&src=google");
  });

  it("keeps a valid src and cleans a hand-typed one", () => {
    expect(requestFlowHref("?src=wa", "home")).toBe("/reserve?src=wa");
    expect(requestFlowHref("?src=IG", "home")).toBe("/reserve?src=ig");
    expect(requestFlowHref("?src=ig_bio", "home")).toBe("/reserve?src=ig-bio");
    expect(requestFlowHref("?src=x.y", "home")).toBe("/reserve?src=home");
    expect(requestFlowHref("?src=x.y&gclid=1", "home")).toBe("/reserve?src=google&gclid=1");
  });

  it("leaves sign-in tokens and the page's own switches behind", () => {
    expect(requestFlowHref("?code=abc&lang=es", "home")).toBe("/reserve?lang=es&src=home");
    expect(requestFlowHref("?token=a&token_hash=b&error=c", "home")).toBe("/reserve?src=home");
    expect(requestFlowHref("?create=1&stay=1&lang=es", "login")).toBe("/reserve?lang=es&src=login");
  });

  it("carries the outside site the visitor came from as ref=<host>, host only", () => {
    expect(requestFlowHref("", "home", "https://l.instagram.com/?u=abc&e=xyz", HOST)).toBe("/reserve?src=home&ref=l.instagram.com");
    expect(requestFlowHref("?lang=es", "home", "https://www.Google.com/", HOST)).toBe("/reserve?lang=es&src=home&ref=www.google.com");
  });

  it("no ref for our own pages, a direct visit, a bad referrer or an existing ref", () => {
    expect(requestFlowHref("", "home", "https://book.massageclub.io/studios", HOST)).toBe("/reserve?src=home");
    expect(requestFlowHref("", "home", "", HOST)).toBe("/reserve?src=home");
    expect(requestFlowHref("", "home", "not a url", HOST)).toBe("/reserve?src=home");
    expect(requestFlowHref("?ref=letter.example", "home", "https://www.google.com/", HOST)).toBe("/reserve?ref=letter.example&src=home");
  });
});

/**
 * The inline script in index.html must make the same decision as
 * requestFlowTarget. Run it in a sandbox with a fake location and compare.
 */
describe("index.html inline redirect matches requestFlowTarget", () => {
  const html = readFileSync(resolve(__dirname, "../../../index.html"), "utf8");
  const m = html.match(/KEEP IN SYNC[\s\S]*?<script>([\s\S]*?)<\/script>/);
  const code = m ? m[1] : "";

  const runInline = (url: string, opts: { host?: string; session?: boolean } = {}) => {
    const host = opts.host ?? HOST;
    const u = new URL(url, "https://" + host);
    let replaced: string | null = null;
    const store: Record<string, string> = opts.session ? { "sb-jglftdstrowwckwqmpue-auth-token": "{}" } : { mc_lang: "es" };
    const keys = Object.keys(store);
    const localStorage = {
      get length() { return keys.length; },
      key: (i: number) => keys[i] ?? null,
      getItem: (k: string) => store[k] ?? null,
    };
    const location = {
      pathname: u.pathname,
      search: u.search,
      hash: u.hash,
      hostname: host,
      replace: (to: string) => { replaced = to; },
    };
    vm.runInNewContext(code, { window: { location }, localStorage, URLSearchParams });
    return replaced;
  };

  it("finds the script", () => {
    expect(code).toContain("l.replace('/reserve?'");
    expect(code).toContain("/reserve?");
  });

  const cases: Array<[string, { host?: string; session?: boolean }?]> = [
    ["/"],
    ["/?lang=es&utm_source=ig"],
    ["/?lang=es&nt=1"],
    ["/?gclid=x"],
    ["/?src=wa"],
    ["/start?lang=es&utm_source=ig"],
    ["/book?lang=es&nt=1"],
    ["/start?gclid=x"],
    ["/book?gbraid=y"],
    ["/booking?src=wa"],
    ["/start"],
    ["/book/"],
    ["/booking"],
    ["/start#top"],
    ["/#access_token=x"],
    ["/#type=signup"],
    ["/?code=abc"],
    ["/?token=abc"],
    ["/", { session: true }],
    ["/book", { session: true }],
    ["/login"],
    ["/studios"],
    ["/spa-calma"],
    ["/?stay=1"],
    ["/", { host: "abc.lovableproject.com" }],
    ["/", { host: "your-massage-pass.vercel.app" }],
    ["/", { host: "localhost" }],
    ["/start", { host: "localhost" }],
    ["/book", { host: "book.localhost" }],
    ["/start", { host: "abc.lovableproject.com" }],
    ["/book", { host: "your-massage-pass.vercel.app" }],
    ["/book?stay=1"],
    ["/?src=IG"],
    ["/start?src=IG"],
    ["/start?src=ig_bio&lang=es"],
    ["/start?src=not%20valid"],
    ["/book?src=x.y&gclid=1"],
  ];

  it.each(cases)("%s", (url, opts = {}) => {
    expect(runInline(url, opts)).toBe(target(url, opts));
  });

  it("keeps the outside referrer and the landing path for go.html", () => {
    const saved: Record<string, string> = {};
    const u = new URL("/start?utm_source=ig", "https://" + HOST);
    let replaced: string | null = null;
    const location = { pathname: u.pathname, search: u.search, hash: "", hostname: HOST, replace: (to: string) => { replaced = to; } };
    const localStorage = { length: 0, key: () => null, getItem: () => null };
    const sessionStorage = { setItem: (k: string, v: string) => { saved[k] = v; } };
    vm.runInNewContext(code, { window: { location }, localStorage, sessionStorage, document: { referrer: "https://l.instagram.com/" }, URLSearchParams, JSON, Date, String });
    expect(replaced).toBe("/reserve?utm_source=ig&src=start");
    const hop = JSON.parse(saved.mc_hop);
    expect(hop.ref).toBe("https://l.instagram.com/");
    expect(hop.path).toBe("/start");
    expect(typeof hop.t).toBe("number");
  });
});
