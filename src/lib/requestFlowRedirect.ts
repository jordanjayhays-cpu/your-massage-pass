import { useEffect, type ReactElement, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

/**
 * Explicit booking links and attributed homepage visits still open /reserve.
 * Ordinary homepage visits stay on the studio map.
 *
 * KEEP IN SYNC with the inline redirect script in index.html (right after the
 * viewport meta). That script runs before the bundle on a full page load; this
 * module covers client-side navigations, which never reach index.html.
 * Same rules in both places.
 */

/** Path (without trailing slash) to the `src` value go.html reports. */
const PATH_SRC: Record<string, string> = {
  "/": "home",
  "/start": "start",
  "/book": "book",
  "/booking": "book",
};

/** Supabase auth redirects land on "/" with these in the hash: Login must handle them. */
const AUTH_HASH = /access_token|refresh_token|error_description|type=(signup|magiclink|recovery|invite)/;

/** Supabase auth redirects (PKCE, OTP links) land on "/" with these in the query. */
const AUTH_QUERY_KEYS = ["code", "token", "token_hash", "error"];

/** Google Ads click ids: a visitor carrying one is counted as src=google. */
const AD_CLICK_KEYS = ["gclid", "gbraid", "wbraid", "gad_source"];
const CAMPAIGN_KEYS = ["src", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid"];

const SESSION_KEY = /^sb-.*-auth-token$/;

/** The src values go.html accepts. */
const SRC_RE = /^[a-z0-9-]{1,20}$/;

/** True when the browser holds a Supabase session (signed-in visits do not enter the request flow automatically). */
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

/** Preserve the old root sign-in fallback for auth links and the explicit stay option. */
export function homeUsesLogin(search: string, hash: string): boolean {
  const params = new URLSearchParams(search);
  return params.get("stay") === "1" ||
    AUTH_HASH.test(hash) || AUTH_QUERY_KEYS.some((key) => params.has(key));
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

  if (p === "/") {
    if (homeUsesLogin(search, hash) || hasSession) return null;
    if (![...AD_CLICK_KEYS, ...CAMPAIGN_KEYS].some((key) => params.get(key))) return null;
  }

  // A valid src wins ("IG" and "ig_bio" count as "ig" and "ig-bio"); a
  // missing or invalid one becomes where the visitor landed.
  let src = (params.get("src") || "").toLowerCase().replace(/_/g, "-");
  if (!SRC_RE.test(src)) {
    const fromAd = AD_CLICK_KEYS.some((k) => params.get(k));
    src = fromAd ? "google" : mapped;
  }
  params.set("src", src);
  return "/reserve?" + params.toString();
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
 * (Lovable preview, ?stay=1, a sign-in link on "/"), it renders `fallback`.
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
