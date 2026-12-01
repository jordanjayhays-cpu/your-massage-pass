import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { ConsentQuestion } from "@/app/components/MarketingOptInCard";
import { PERMISSION_COPY, savePermission, type ConsentChoice, type ConsentLang } from "@/lib/marketingOptIn";
import { trackEvent } from "@/lib/siteVisit";

/**
 * book.massageclub.io/offers-permission
 *
 * The page the one permission email opens (CLAUDE.md, the Kelly rule's one
 * exception, Jordan, 1 Dec 2026: the four customers who had a massage before
 * the rule each get ONE plain email asking whether they want offers).
 *
 *   Link: /offers-permission#p=<sealed token>&c=yes|no&lang=en|es
 *   p is sealed by the consent function (letters only, no address in it);
 *   the function reads whose email and which request from it. The page reads
 *   the fragment once and strips it from the address bar, and no tag loads
 *   on this path (index.html, src/lib/clarity.ts NO_TAG_PATHS).
 *
 *   The button tapped in the email only pre-highlights that answer here: the
 *   notice and both buttons are shown as equals, and nothing is saved until
 *   the person taps Save. Why: mail scanners open every link in an email and
 *   some run its scripts, and a yes saved by a scanner would be a consent
 *   nobody gave (GDPR art. 7.1). A page that saved on load would do exactly
 *   that. The highlight is the person's own tap in the email, not a choice
 *   made for them.
 *
 * "Saved" only when the consent function answered ok.
 */

export type PermissionLink = { p: string; c: ConsentChoice | null; lang: ConsentLang; tried: boolean };

/** Reads p, c and lang from the fragment (or the query). Pure. */
export function readPermissionLink(): PermissionLink {
  if (typeof window === "undefined") return { p: "", c: null, lang: "en", tried: false };
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const query = new URLSearchParams(window.location.search);
  const pick = (k: string) => (hash.get(k) || query.get(k) || "").trim();
  const p = pick("p");
  const c = pick("c");
  return { p, c: c === "yes" || c === "no" ? c : null, lang: pick("lang") === "es" ? "es" : "en", tried: !!p };
}

/** Removes the token from the address bar (and so from history), keeping ?lang. */
export function stripPermissionLink(lang: ConsentLang): void {
  if (typeof window === "undefined") return;
  const q = new URLSearchParams(window.location.search);
  if (!q.has("p") && !window.location.hash) return;
  try {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?lang=${lang}`);
  } catch {
    /* an old browser keeps the address; the tags still never load here */
  }
}

const LINK_RE = /^y[a-p]{80,1200}$/;
type State = "idle" | "saving" | "done" | "failed" | "broken" | "expired" | "preview";

export default function OffersPermission() {
  const [link] = useState<PermissionLink>(readPermissionLink);
  useEffect(() => stripPermissionLink(link.lang), [link.lang]);
  const L = link.lang;
  const c = PERMISSION_COPY[L];
  const [choice, setChoice] = useState<ConsentChoice | null>(link.c);
  const [state, setState] = useState<State>(LINK_RE.test(link.p) ? "idle" : "broken");
  const [saved, setSaved] = useState<ConsentChoice | null>(null);

  // A link that arrived damaged (it carries an answer or a token, but no
  // token of the right shape, e.g. a mail app cut it) is counted as a failed
  // save, so the founder dashboard's consent error banner shows it. The
  // person is told to reply with their answer. Only the error kind is sent.
  useEffect(() => {
    if (!LINK_RE.test(link.p) && (link.p || link.c)) {
      trackEvent("consent_save_error", { meta: { source: "permission_email", error: "bad_link" } });
    }
  }, [link]);

  useEffect(() => {
    document.title = c.pageTitle;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "robots");
      document.head.appendChild(meta);
    }
    const prev = meta.getAttribute("content");
    meta.setAttribute("content", "noindex, nofollow");
    return () => { if (prev) meta!.setAttribute("content", prev); };
  }, [c.pageTitle]);

  const save = async () => {
    if (!choice || state === "saving") return;
    setState("saving");
    const res = await savePermission({ choice, lang: L, p: link.p });
    if (res.ok) { setSaved(choice); setState(res.preview ? "preview" : "done"); }
    else if (/^http_410/.test(res.error || "")) setState("expired");
    else if (/^(bad_link|http_400:token|http_403)/.test(res.error || "")) setState("broken");
    else setState("failed");
  };

  const card = (text: string, role: "status" | "alert", tick = false) => (
    <div role={role} className="mt-6 rounded-2xl border border-[#E5DDD3] bg-white p-5 text-left">
      <p className="flex items-start gap-2 text-[15px] leading-relaxed text-[#3d2b1f]">
        {tick && <Check size={18} className="mt-0.5 flex-shrink-0 text-[#B85C38]" aria-hidden="true" />}
        <span>{text}</span>
      </p>
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-[#FAF6F0] flex items-center justify-center px-4 py-10">
      <main className="w-full max-w-md text-center">
        <p className="text-xs font-bold uppercase tracking-[2.5px] text-[#B85C38]">Massage Club</p>
        <h1 className="mt-3 font-display text-3xl font-bold leading-tight text-[#3D2B1F]">{c.title}</h1>

        {state === "done" ? (
          card(saved === "yes" ? c.savedYes : c.savedNo, "status", true)
        ) : state === "preview" ? (
          card(c.preview, "status", true)
        ) : state === "broken" ? (
          card(c.broken, "alert")
        ) : state === "expired" ? (
          card(c.expired, "alert")
        ) : (
          <>
            <p className="mt-3 text-[15px] leading-relaxed text-[#5C5349]">{c.lead}</p>
            <ConsentQuestion
              className="mt-6"
              lang={L}
              copy={c}
              value={choice}
              onChange={(v) => { if (state !== "saving") setChoice(v); }}
              disabled={state === "saving"}
            />
            <p className="mt-3 text-sm text-[#8A7460]" aria-live="polite">{choice ? c.picked : c.pick}</p>
            <button
              type="button"
              onClick={() => void save()}
              disabled={!choice || state === "saving"}
              className="mt-4 w-full min-h-[52px] rounded-full bg-[#3D2B1F] px-6 text-base font-semibold text-white disabled:opacity-40"
            >
              {state === "saving" ? c.saving : c.save}
            </button>
            {state === "failed" && <p role="alert" className="mt-3 text-sm text-[#B03A2E]">{c.failed}</p>}
          </>
        )}

        <a href="/privacy" className="mt-8 inline-block text-sm text-[#8A7460] underline underline-offset-4">{c.privacy}</a>
      </main>
    </div>
  );
}
