import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";

const TABLE = "mc_account_email_offer_choices";
type Choice = "yes" | "no";
const COPY = {
  en: {
    title: "Massage offers by email",
    notice: "Would you like Massage Club to email you occasional massage offers? You can change your choice here at any time. Your bookings and WhatsApp preferences are not affected.",
    privacy: "Privacy policy",
    yes: "Yes, email me offers",
    no: "No thanks",
    unanswered: "No choice saved yet.",
    savedYes: "Your email offer preference is set to Yes.",
    savedNo: "Your email offer preference is set to No.",
    loading: "Loading your preference…",
    saving: "Saving your choice…",
    error: "We couldn’t save your choice. Please try again.",
    unavailable: "We couldn’t load your email preference.",
    retry: "Try again",
  },
  es: {
    title: "Ofertas de masaje por correo",
    notice: "¿Quieres que Massage Club te envíe ofertas de masajes por correo electrónico de vez en cuando? Puedes cambiar tu respuesta aquí en cualquier momento. Tu elección no afecta a tus reservas ni a tus preferencias de WhatsApp.",
    privacy: "Política de privacidad",
    yes: "Sí, quiero recibir ofertas",
    no: "No, gracias",
    unanswered: "Aún no has guardado ninguna respuesta.",
    savedYes: "Tu preferencia de recibir ofertas por correo está en Sí.",
    savedNo: "Tu preferencia de recibir ofertas por correo está en No.",
    loading: "Cargando tu preferencia…",
    saving: "Guardando tu respuesta…",
    error: "No hemos podido guardar tu respuesta. Inténtalo de nuevo.",
    unavailable: "No hemos podido cargar tu preferencia de correo.",
    retry: "Reintentar",
  },
} as const;

export default function EmailOffersPreferenceCard({ rawLang }: { rawLang: string }) {
  const language = rawLang?.toLowerCase().startsWith("es") ? "es" : "en";
  const c = COPY[language];
  const [choice, setChoice] = useState<Choice | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const { data, error } = await supabase.from(TABLE)
          .select("choice").order("created_at", { ascending: false })
          .order("id", { ascending: false }).limit(1).maybeSingle();
        if (!current) return;
        if (error || (data && data.choice !== "yes" && data.choice !== "no")) {
          setStatus("unavailable");
          return;
        }
        setChoice(data?.choice ?? null);
        setStatus("ready");
      } catch {
        if (current) setStatus("unavailable");
      }
    })();
    return () => { current = false; };
  }, [attempt]);

  async function save(next: Choice) {
    if (inFlight.current || status !== "ready" || next === choice) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(false);
    try {
      // The database takes identity from the authenticated session, never from this form.
      const { error, data } = await supabase.from(TABLE)
        .insert({ choice: next, language }).select("choice").single();
      if (error || data?.choice !== next) setFailed(true);
      else setChoice(next);
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <section className="mt-5 space-y-3 rounded-2xl border border-[#E5DDD3] bg-white p-5"
      aria-labelledby="account-email-offer-title" lang={language}>
      <h2 id="account-email-offer-title" className="text-lg font-bold text-gray-900">{c.title}</h2>
      <p className="text-sm leading-relaxed text-gray-700">{c.notice}</p>
      <a href="/privacy" className="text-sm text-[#8D3923] underline">{c.privacy}</a>
      {status === "ready" && (
        <div className="grid gap-2 sm:grid-cols-2">
          {(["yes", "no"] as const).map(v => (
            <button type="button" key={v} disabled={saving} aria-pressed={choice === v}
              className="min-h-11 rounded-xl border border-[#8D3923] px-3 py-2 text-sm font-semibold text-[#65301F] hover:bg-[#F9EEE7] aria-pressed:bg-[#F9EEE7] disabled:opacity-60"
              onClick={() => void save(v)}>
              {c[v]}
            </button>
          ))}
        </div>
      )}
      <p role="status" className="text-sm text-gray-700">
        {status === "loading" ? c.loading : status === "unavailable" ? c.unavailable : saving ? c.saving :
          failed ? c.error : choice === "yes" ? c.savedYes : choice === "no" ? c.savedNo : c.unanswered}
      </p>
      {status === "unavailable" && (
        <button type="button" className="text-sm text-[#8D3923] underline"
          onClick={() => { setStatus("loading"); setAttempt(n => n + 1); }}>{c.retry}</button>
      )}
    </section>
  );
}
