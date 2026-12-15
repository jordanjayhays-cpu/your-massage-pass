import { useEffect, useState } from "react";
import { PERMISSION_COPY, savePermission, type ConsentChoice, type ConsentLang } from "@/lib/marketingOptIn";
import { trackEvent } from "@/lib/siteVisit";
import "./OffersPermission.css";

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
 *
 * Look: design "3. Postcard" (Jordan, 4 Dec 2026 pop-up), the same postcard
 * as the email (OffersPermission.css). Its images are this site's own files
 * in public/email/permission-postcard, so nothing loads from another host.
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

  // The two answers: the same stamp-edged button, the same classes whether
  // or not one is chosen (aria-pressed shows the choice), never pre-saved.
  const answer = (v: ConsentChoice, label: string) => {
    const on = choice === v;
    return (
      <button
        type="button"
        className="mcpc-ans"
        aria-pressed={on}
        disabled={state === "saving"}
        onClick={() => { if (state !== "saving") setChoice(on ? null : v); }}
      >
        <span>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="#B85C38" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {label}
        </span>
      </button>
    );
  };
  const message = (text: string, role: "status" | "alert") => (
    <p role={role} className="mcpc-msg">{text}</p>
  );

  return (
    <div className="mcpc" lang={L}>
      <main className="mcpc-wrap">
        <img className="mcpc-wm" src="/email/permission-postcard/wordmark-terracotta.png" width={180} height={15} alt="Massage Club" />
        <section className="mcpc-card" aria-labelledby="mcpc-title">
          <div className="mcpc-airmail" aria-hidden="true" />
          <div className="mcpc-pad">
            <div className="mcpc-head">
              <div className="mcpc-addr">
                <p className="mcpc-lbl">{c.card}</p>
                <h1 id="mcpc-title">{c.title}</h1>
              </div>
              <img className="mcpc-stamp" src={c.stamp} width={200} height={120} alt={c.stampAlt} />
            </div>

            {state === "done" ? (
              <div className="mcpc-done" role="status">
                <svg viewBox="0 0 132 132" aria-hidden="true">
                  <defs>
                    <path id="mcpc-ring" d="M66,66 m-48,0 a48,48 0 1,1 96,0 a48,48 0 1,1 -96,0" />
                  </defs>
                  <circle cx="66" cy="66" r="60" fill="none" stroke="#B85C38" strokeWidth="2.2" />
                  <circle cx="66" cy="66" r="38" fill="none" stroke="#B85C38" strokeWidth="1.2" />
                  <text fontFamily="Georgia,serif" fontSize="11" fontWeight="700" fill="#B85C38">
                    <textPath href="#mcpc-ring" xlinkHref="#mcpc-ring" startOffset="0" textLength={296} lengthAdjust="spacing">{c.savedMark}</textPath>
                  </text>
                  <path d="M50 64.5l10.5 10.5L83 52.5" fill="none" stroke="#B85C38" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <p>{saved === "yes" ? c.savedYes : c.savedNo}</p>
              </div>
            ) : state === "preview" ? (
              message(c.preview, "status")
            ) : state === "broken" ? (
              message(c.broken, "alert")
            ) : state === "expired" ? (
              message(c.expired, "alert")
            ) : (
              <>
                <p className="mcpc-lead">{c.lead}</p>
                <div role="group" aria-labelledby="mcpc-notice">
                  <p className="mcpc-notice" id="mcpc-notice">
                    {c.notice}{" "}
                    <a href="/privacy" target="_blank" rel="noopener noreferrer">{c.privacy}</a>
                  </p>
                  <div className="mcpc-answers">
                    {answer("yes", c.yes)}
                    {answer("no", c.no)}
                  </div>
                </div>
                <p className="mcpc-hint" aria-live="polite">{choice ? c.picked : c.pick}</p>
                <button
                  type="button"
                  className="mcpc-save"
                  onClick={() => void save()}
                  disabled={!choice || state === "saving"}
                >
                  {state === "saving" ? c.saving : c.save}
                </button>
                {state === "failed" && <p role="alert" className="mcpc-err">{c.failed}</p>}
              </>
            )}

            <p className="mcpc-foot">
              <a href="/privacy" target="_blank" rel="noopener noreferrer">{c.privacy}</a>
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
