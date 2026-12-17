import { useEffect, type ReactElement, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

/**
 * The old wizard pages "/start", "/book" and "/booking" open the request flow
 * at /reserve (public/go.html through the vercel.json rewrite).
 *
 * "/" is the landing page again (Login.tsx, Jordan, 17 Dec): it is not
 * redirected, and its Book button opens /reserve through requestFlowHref()
 * below, with src=home and the visitor's query (gclid, utm_*, lang). From
 * 2 Nov to 17 Dec "/" was redirected here too.
 *
 * KEEP IN SYNC with the inline redirect script in index.html (right after the
 * viewport meta). That script runs before the bundle on a full page load; this
 * module covers client-side navigations, which never reach index.html.
 * Same rules in both places.
 */

/** Path (without trailing slash) to the `src` value go.html reports. */
const PATH_SRC: Record<string, string> = {
  "/start": "start",
  "/book": "book",
  "/booking": "book",
};

/** Supabase auth redirects land on "/" with these in the hash: Login must handle them. */
const AUTH_HASH = /access_token|refresh_token|error_description|type=(signup|magiclink|recovery|invite)/;

/** Supabase auth redirects (PKCE, OTP links) land on "/" with these in the query. */
const AUTH_QUERY_KEYS = ["code", "token", "token_hash", "error"];

/** Google Ads click ids: a visitor carrying one is counted as src=google. */
const AD_CLICK_KEYS = ["gclid", "gbraid", "wbraid"];

const SESSION_KEY = /^sb-.*-auth-token$/;

/** The src values go.html accepts. */
const SRC_RE = /^[a-z0-9-]{1,20}$/;

/** True when the browser holds a Supabase session (a signed-in visitor keeps Login on "/"). */
export function hasStoredSession(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && SESSION_KEY.test(k)) return true;
    }
  } catch {
    /* storage blocked: treat as signed out */
  }
  return false;
}

/**
 * Where a visit to `pathname` should go instead, or null to render the page
 * that is routed there today. Pure, so it is unit tested.
 */
export function requestFlowTarget(
  pathname: string,
  search: string,
  hash: string,
  hostname: string,
  hasSession: boolean,
): string | null {
  const p = (pathname || "/").replace(/\/+$/, "") || "/";
  const mapped = PATH_SRC[p];
  if (!mapped) return null;

  // Jordan's Lovable editor previews keep the React pages.
  if ((hostname || "").indexOf("lovable") !== -1) return null;
  // Only the booking host and local previews: on any other host "/" is the
  // marketing Home (App.tsx routes it there).
  const h = hostname || "";
  if (!h.startsWith("book.") && h !== "localhost" && h !== "127.0.0.1") return null;

  const params = new URLSearchParams(search || "");
  if (params.get("stay") === "1") return null;

  // Only while "/" is in PATH_SRC (2 Nov to 17 Dec): sign-in links and
  // signed-in visitors kept Login. Kept so "/" can be mapped again safely.
  if (p === "/") {
    if (AUTH_HASH.test(hash || "")) return null;
    if (AUTH_QUERY_KEYS.some((k) => params.has(k))) return null;
    if (hasSession) return null;
  }

  params.set("src", srcFor(params, mapped));
  return "/reserve?" + params.toString();
}

/**
 * The src go.html should report. A valid src wins ("IG" and "ig_bio" count as
 * "ig" and "ig-bio"); a missing or invalid one becomes "google" for a Google
 * Ads click, else `landed` (where the visitor landed).
 */
function srcFor(params: URLSearchParams, landed: string): string {
  const src = (params.get("src") || "").toLowerCase().replace(/_/g, "-");
  if (SRC_RE.test(src)) return src;
  return AD_CLICK_KEYS.some((k) => params.get(k)) ? "google" : landed;
}

/**
 * The /reserve address for a button on one of our pages (the landing's Book
 * button). The page's own query travels along (lang, nt, utm_*, gclid, so a
 * Google Ads visitor who lands on "/" and taps Book still counts as
 * src=google), with src set by the same rules as the redirect. Sign-in
 * tokens and the page's own switches (?stay, ?create) stay behind.
 *
 * On /reserve document.referrer is our own landing, so the site the visitor
 * came from (`referrer`, when its host is not `ownHost`) travels as
 * ref=<host>: go.html reads it as the referrer and takes it out of the
 * address bar before anything is tracked. The hop from "/" did the same
 * through "mc_hop" until 17 Dec. Host only, never the path.
 */
export function requestFlowHref(search: string, landed: string, referrer = "", ownHost = ""): string {
  const params = new URLSearchParams(search || "");
  for (const k of [...AUTH_QUERY_KEYS, "stay", "create"]) params.delete(k);
  params.set("src", srcFor(params, landed));
  const from = referrerHost(referrer);
  if (from && from !== (ownHost || "").toLowerCase() && !params.has("ref")) params.set("ref", from);
  return "/reserve?" + params.toString();
}

/** The host of a referrer URL, or "" when there is none or it does not parse. */
function referrerHost(referrer: string): string {
  try {
    return referrer ? new URL(referrer).hostname.toLowerCase().slice(0, 120) : "";
  } catch {
    return "";
  }
}

/**
 * After the hop document.referrer is our own page, so the real referrer and
 * the path the visitor landed on travel to go.html in sessionStorage
 * ("mc_hop", read and removed there). Same as the inline script.
 */
export function saveHop(path: string): void {
  try {
    const p = (path || "/").replace(/\/+$/, "") || "/";
    sessionStorage.setItem(
      "mc_hop",
      JSON.stringify({ ref: String(document.referrer || "").slice(0, 300), path: p, t: Date.now() }),
    );
  } catch {
    /* blocked storage only loses the referrer */
  }
}

/** The target for the current browser location (used by the routes below). */
export function currentRequestFlowTarget(pathname: string, search: string, hash: string): string | null {
  const hostname = typeof window !== "undefined" ? window.location.hostname : "";
  return requestFlowTarget(pathname, search, hash, hostname, hasStoredSession());
}

/**
 * Full page load of the request flow for the current route. Renders nothing
 * while it leaves; `replace` so Back skips the hop. When the rules say stay
 * (Lovable preview, ?stay=1, another host), it renders `fallback`.
 */
export function RequestFlowRedirect({ fallback = null }: { fallback?: ReactNode }) {
  const { pathname, search, hash } = useLocation();
  const target = currentRequestFlowTarget(pathname, search, hash);

  useEffect(() => {
    if (!target) return;
    saveHop(pathname);
    window.location.replace(target);
  }, [target, pathname]);

  return target ? null : ((fallback ?? null) as ReactElement | null);
}
