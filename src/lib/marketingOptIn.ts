import { trackEvent } from "@/lib/siteVisit";
import { normalizePhone } from "@/lib/contactValidation";

/**
 * THE KELLY RULE (Jordan, 19 Nov; CLAUDE.md). Every booking path asks, with
 * two equal buttons and nothing pre-selected, whether Massage Club may send
 * offers. The booking goes ahead whatever the answer (LOPDGDD 6.3). Each
 * answer is saved by the `consent` edge function into marketing_optins, with
 * the exact words shown, their language, the source and the time (GDPR
 * art. 7: we must be able to prove it). Promotions go only to a "yes".
 *
 * Contract shared with the bot (supabase/functions/consent/index.ts):
 *   POST {choice, source, wording, lang, email?, phone?, token?, booking_ref?, request_id?}
 *   POST {action: "withdraw", u, s}       the signed link in a promotion
 *   POST {action: "stop", u, lang, wording}  /unsubscribe with no link: the
 *                                         person types their email or phone
 *                                         (GDPR art. 7.3: withdraw where you
 *                                         consented). Needs the consent
 *                                         function to accept it; until then
 *                                         the page says to write to support.
 *   -> {ok: true} on success; anything else is a failure.
 * The browser never writes the table: RLS gives anon no policy on it.
 *
 * Every save here retries once, and a failure is tracked
 * (consent_save_error) and logged, and the caller shows it. Never "Done"
 * unless the function answered ok.
 */

export const CONSENT_URL = "https://jglftdstrowwckwqmpue.supabase.co/functions/v1/consent";

export type ConsentChoice = "yes" | "no";
export type ConsentSource =
  | "go_page"
  | "studio_booking"
  | "studio_request"
  | "payment"
  | "review_page"
  | "profile"
  | "bot"
  | "quiz"
  | "unsubscribe"
  | "permission_email";
export type ConsentLang = "en" | "es";

/**
 * The notice and buttons (fixed wording, 19 Nov). `notice` is saved word for
 * word with every answer, so change it only together with the bot and
 * public/go.html, never per page.
 */
export const CONSENT_COPY = {
  en: {
    notice:
      "Can Massage Club send you offers and reminders to book again, by email and WhatsApp? You can stop any time with one tap, or by writing to support@massageclub.io.",
    yes: "Yes, send me offers",
    no: "No thanks",
    privacy: "Privacy",
    saving: "Saving…",
    savedYes: "Done. You can stop any time with one tap, or by writing to support@massageclub.io.",
    savedNo: "Done. We will not send you offers.",
    error: "Could not save your answer. Please try again.",
    emailLabel: "Your email",
    emailNeeded: "Add your email first, for example name@gmail.com",
    noThanksNoEmail: "No problem.",
    notSaved: "We could not save your answer about offers. Please choose again.",
  },
  es: {
    notice:
      "¿Puede Massage Club enviarte ofertas y recordatorios para volver a reservar, por email y WhatsApp? Puedes darte de baja cuando quieras con un toque o escribiendo a support@massageclub.io.",
    yes: "Sí, quiero ofertas",
    no: "No, gracias",
    privacy: "Privacidad",
    saving: "Guardando…",
    savedYes: "Hecho. Puedes darte de baja cuando quieras con un toque o escribiendo a support@massageclub.io.",
    savedNo: "Hecho. No te enviaremos ofertas.",
    error: "No se ha podido guardar tu respuesta. Inténtalo de nuevo.",
    emailLabel: "Tu email",
    emailNeeded: "Primero añade tu email, por ejemplo nombre@gmail.com",
    noThanksNoEmail: "Sin problema.",
    notSaved: "No se ha podido guardar tu respuesta sobre las ofertas. Elige otra vez, por favor.",
  },
} as const;

/**
 * The one permission email (CLAUDE.md, the Kelly rule's one exception, Jordan,
 * 1 Dec 2026): the page book.massageclub.io/offers-permission that its two
 * buttons open. `notice` is saved word for word with the answer: it must be
 * PERMISSION_WORDING in the consent function, letter for letter (the function
 * refuses anything else). The question is about email only.
 */
export const PERMISSION_COPY = {
  en: {
    title: "Offers from Massage Club",
    // The small label above the title on the postcard (design "3. Postcard", Jordan, 4 Dec).
    card: "Reply card",
    // The postmark reads ONE QUESTION.
    stamp: "/email/permission-postcard/stamp.png",
    stampAlt: "A Massage Club stamp from Madrid",
    // The postmark round the tick once an answer is saved.
    savedMark: "MASSAGE CLUB · MADRID · SAVED · ",
    lead: "You booked a massage through Massage Club. One question, and your answer is saved only when you tap Save.",
    notice:
      "Would you like Massage Club to email you occasional offers: deals that studios give Massage Club customers, and new studios you can book? You can stop any time with the unsubscribe link in any offer email, or by writing to support@massageclub.io.",
    yes: "Yes, send me offers",
    no: "No thanks",
    privacy: "Privacy",
    pick: "Choose an answer above, then tap Save.",
    picked: "Not saved yet. Tap Save to keep this answer, or choose the other one.",
    save: "Save my answer",
    saving: "Saving…",
    savedYes: "Saved. We will email you occasional offers. You can stop any time with the unsubscribe link in any offer email, or by writing to support@massageclub.io.",
    // Not "we will not ask again": every booking path asks (the Kelly rule), so
    // a customer who books again is asked there. Only the email never repeats.
    savedNo: "Saved. We will not send you offers, and we will not email you about this again.",
    preview: "Preview: every check passed, and nothing was saved.",
    broken: "That link did not work. Reply to our email, or write to support@massageclub.io, with your answer and we will note it.",
    expired: "This link is too old to say yes. If you would like offers, write to support@massageclub.io.",
    failed: "We could not save your answer. Please try again, or write to support@massageclub.io.",
    pageTitle: "Offers · Massage Club",
  },
  es: {
    title: "Ofertas de Massage Club",
    // EN: "Reply card"
    card: "Tarjeta de respuesta",
    // The postmark reads UNA PREGUNTA (EN: ONE QUESTION).
    stamp: "/email/permission-postcard/stamp-es.png",
    // EN: "Massage Club stamp, Madrid" (the same words as the email's)
    stampAlt: "Sello de Massage Club, Madrid",
    // EN: "MASSAGE CLUB · MADRID · SAVED · "
    savedMark: "MASSAGE CLUB · MADRID · GUARDADO · ",
    // EN: "You booked a massage through Massage Club. It is just one question, and your answer is not saved until you tap Save."
    lead: "Reservaste un masaje con Massage Club. Es solo una pregunta, y tu respuesta no se guarda hasta que tocas Guardar.",
    // EN: "Would you like Massage Club to send you offers by email now and then: discounts that studios
    // offer Massage Club customers, and new studios where you can book? You can unsubscribe any time
    // with the link in any offer email, or by writing to support@massageclub.io."
    notice:
      "¿Quieres que Massage Club te envíe ofertas por email de vez en cuando: descuentos que los centros ofrecen a los clientes de Massage Club y nuevos centros donde reservar? Puedes darte de baja cuando quieras con el enlace de cualquier email de ofertas o escribiendo a support@massageclub.io.",
    yes: "Sí, quiero ofertas",
    no: "No, gracias",
    privacy: "Privacidad",
    pick: "Elige una respuesta arriba y toca Guardar.",
    picked: "Aún no se ha guardado. Toca Guardar para quedarte con esta respuesta, o elige la otra.",
    save: "Guardar mi respuesta",
    saving: "Guardando…",
    savedYes: "Guardado. Te enviaremos ofertas por email de vez en cuando. Puedes darte de baja cuando quieras con el enlace de cualquier email de ofertas o escribiendo a support@massageclub.io.",
    // EN: "Saved. We will not send you offers, and we will not write to you about this again."
    savedNo: "Guardado. No te enviaremos ofertas y no te volveremos a escribir sobre esto.",
    // EN: "Preview: every check passed, and nothing was saved."
    preview: "Vista previa: todas las comprobaciones han ido bien y no se ha guardado nada.",
    broken: "Ese enlace no ha funcionado. Responde a nuestro email, o escribe a support@massageclub.io, con tu respuesta y la anotamos.",
    // EN: "This link has expired, so it can no longer be used to say yes. If you would like offers, write to support@massageclub.io."
    expired: "Este enlace ha caducado y ya no sirve para decir que sí. Si quieres recibir ofertas, escribe a support@massageclub.io.",
    failed: "No se ha podido guardar tu respuesta. Inténtalo de nuevo o escribe a support@massageclub.io.",
    pageTitle: "Ofertas · Massage Club",
  },
} as const;

/** The notice exists in English and Spanish only: Spanish pages get Spanish, every other language English. */
export function consentLang(raw?: string | null): ConsentLang {
  return String(raw || "").toLowerCase().startsWith("es") ? "es" : "en";
}

export type SaveConsentInput = {
  choice: ConsentChoice;
  source: ConsentSource;
  lang: ConsentLang;
  email?: string | null;
  phone?: string | null;
  /** bookings.action_token: the function reads the email and booking_ref itself. */
  token?: string | null;
  bookingRef?: string | null;
  requestId?: number | string | null;
  /** The signed-in user's access token (profile answers): sent as Authorization, never in the body. */
  accessToken?: string | null;
};

export type ConsentResult = { ok: boolean; error?: string; preview?: boolean };

type Deps = { fetchImpl?: typeof fetch; retryDelayMs?: number; accessToken?: string | null };

// The consent function refuses the whole answer when a field it is given is
// malformed (normEmail / normPhone there), so only plausible contacts go: a
// half-typed phone must not cost us a yes that came with a good email.
const EMAIL_OK = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;

/** A typed email, lowercased, or undefined when it is not one. */
export function consentEmail(raw?: string | null): string | undefined {
  const e = (raw || "").trim().toLowerCase();
  return e.length <= 254 && EMAIL_OK.test(e) ? e : undefined;
}

/**
 * A typed phone as the digits every other path stores (country code
 * included): "612 345 678" and "0034 612 345 678" both become 34612345678,
 * the form the bot's STOP and the consent function match on.
 */
export function consentPhone(raw?: string | null): string | undefined {
  const d = (normalizePhone(raw) || "").replace(/\D/g, "");
  return d.length >= 6 && d.length <= 15 ? d : undefined;
}

/** The body sent to the function, or null when there is no way to tie the answer to a person. */
export function consentBody(input: SaveConsentInput): Record<string, unknown> | null {
  const email = consentEmail(input.email);
  const phone = consentPhone(input.phone);
  const token = (input.token || "").trim() || undefined;
  if (!email && !phone && !token) return null;
  const rid = Number(input.requestId);
  return {
    choice: input.choice,
    source: input.source,
    wording: CONSENT_COPY[input.lang].notice,
    lang: input.lang,
    email,
    phone,
    token,
    booking_ref: (input.bookingRef || "").trim() || undefined,
    request_id: Number.isSafeInteger(rid) && rid > 0 ? rid : undefined,
  };
}

async function postOnce(body: Record<string, unknown>, fetchImpl: typeof fetch, accessToken?: string | null): Promise<ConsentResult> {
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    // The signed-in user's session, so the function can check that a profile
    // answer comes from the account it names (CORS already allows it).
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const r = await fetchImpl(CONSENT_URL, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j && (j as { ok?: unknown }).ok === true) return (j as { preview?: unknown }).preview === true ? { ok: true, preview: true } : { ok: true };
    const why = j && typeof (j as { error?: unknown }).error === "string" ? `:${(j as { error: string }).error}` : "";
    return { ok: false, error: `http_${r.status}${why}`.slice(0, 80) };
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e || "network").slice(0, 80) };
  }
}

/** POST, and once more after a short pause if the first try failed. */
async function postWithRetry(body: Record<string, unknown>, deps: Deps): Promise<ConsentResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const first = await postOnce(body, fetchImpl, deps.accessToken);
  if (first.ok) return first;
  // A refusal (bad input, signature, no matching request, too many) will not
  // change on a second try; only a server or network failure is retried.
  if (/^http_4\d\d/.test(first.error || "")) return first;
  await new Promise((ok) => setTimeout(ok, deps.retryDelayMs ?? 1500));
  return postOnce(body, fetchImpl, deps.accessToken);
}

/**
 * Saves one yes or no. Never throws. On failure it tracks
 * consent_save_error and logs it; the caller must show the failure.
 */
export async function saveConsent(input: SaveConsentInput, deps: Deps = {}): Promise<ConsentResult> {
  const body = consentBody(input);
  if (!body) {
    trackEvent("consent_save_error", { meta: { source: input.source, choice: input.choice, error: "no_contact" } });
    console.error("[consent] no email, phone or booking token to save the answer with");
    return { ok: false, error: "no_contact" };
  }
  const res = await postWithRetry(body, { ...deps, accessToken: deps.accessToken ?? input.accessToken ?? null });
  if (res.ok) {
    trackEvent("consent_saved", { meta: { source: input.source, choice: input.choice } });
  } else {
    trackEvent("consent_save_error", { meta: { source: input.source, choice: input.choice, error: res.error } });
    console.error("[consent] the offers answer was not saved", res.error);
  }
  return res;
}

/**
 * One-tap unsubscribe: u is the email or phone from the link, s its
 * signature. The page's own words and language go with it, so the withdraw
 * row records what the person read before tapping.
 */
export async function withdrawConsent(
  u: string,
  s: string,
  shown: { lang?: ConsentLang; wording?: string } = {},
  deps: Deps = {},
): Promise<ConsentResult> {
  const uu = (u || "").trim();
  const ss = (s || "").trim();
  if (!uu || !/^[0-9a-f]{32}$/i.test(ss)) return { ok: false, error: "bad_link" };
  const res = await postWithRetry({ action: "withdraw", u: uu, s: ss, lang: shown.lang, wording: shown.wording }, deps);
  if (res.ok) {
    trackEvent("consent_withdrawn", { meta: { source: "unsubscribe" } });
  } else {
    trackEvent("consent_save_error", { meta: { source: "unsubscribe", choice: "withdraw", error: res.error } });
    console.error("[consent] the unsubscribe was not saved", res.error);
  }
  return res;
}

/**
 * /unsubscribe without a link: the person types the email or phone we write
 * to (GDPR art. 7.3 and EDPB 05/2020 para 114: withdrawing must be possible
 * where the yes was given, without switching channels). A forged stop can
 * only stop messages, never start them.
 */
export async function stopByContact(
  typed: string,
  shown: { lang: ConsentLang; wording: string },
  deps: Deps = {},
): Promise<ConsentResult> {
  const raw = (typed || "").trim();
  const u = raw.includes("@") ? consentEmail(raw) : consentPhone(raw);
  if (!u) return { ok: false, error: "bad_contact" };
  const res = await postWithRetry({ action: "stop", u, lang: shown.lang, wording: shown.wording }, deps);
  if (res.ok) {
    trackEvent("consent_withdrawn", { meta: { source: "unsubscribe", via: "form" } });
  } else {
    trackEvent("consent_save_error", { meta: { source: "unsubscribe", choice: "withdraw", via: "form", error: res.error } });
    console.error("[consent] the typed unsubscribe was not saved", res.error);
  }
  return res;
}

/**
 * The answer on the permission email's page. p is the sealed token from the
 * email's link: the consent function reads whose email and which request
 * from it, so nothing personal is sent from here. Never throws.
 */
export async function savePermission(
  input: { choice: ConsentChoice; lang: ConsentLang; p: string },
  deps: Deps = {},
): Promise<ConsentResult> {
  const p = (input.p || "").trim();
  if (!/^y[a-p]{80,1200}$/.test(p)) return { ok: false, error: "bad_link" };
  const body = { choice: input.choice, source: "permission_email", wording: PERMISSION_COPY[input.lang].notice, lang: input.lang, p };
  const res = await postWithRetry(body, deps);
  if (res.ok) {
    trackEvent("consent_saved", { meta: { source: "permission_email", choice: input.choice } });
  } else {
    trackEvent("consent_save_error", { meta: { source: "permission_email", choice: input.choice, error: res.error } });
    console.error("[consent] the permission answer was not saved", res.error);
  }
  return res;
}
