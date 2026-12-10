import GuideLayout, { GuideLinks } from "./GuideLayout";

type Section = { title: string; text?: string; pairs?: [string, string][]; spanish?: boolean };
type Draft = { path: string; title: string; description: string; label: string; heading: string; intro: string; source: string; sections: Section[]; cta?: string; example?: string; note?: string };
const copy: Record<"english" | "compare" | "deep" | "today", Draft> = {
  english: {
    path: "/massage-in-english-madrid",
    title: "How to book a massage in Madrid in English | Massage Club",
    description: "Request a massage in Madrid in English. Massage Club asks studios for times and prices. Choose an offer and pay the studio directly.",
    label: "Madrid · Booking in English",
    heading: "How to book a massage in Madrid without speaking Spanish",
    intro: "Tell us what kind of massage you want, where you’re staying, and when you’re free. We ask nearby studios what times and prices they can offer. You can review your options in English before deciding whether to book.",
    source: "guide-english",
    sections: [
      { title: "Tell us what you want", text: "Pick a massage type, a part of Madrid and one or more times that work for you." },
      { title: "We ask studios for offers", text: "We contact nearby studios in Spanish for times and prices for your request." },
      { title: "Choose if an offer suits you", text: "Check the details and accept only if you want to book. Wait for confirmation before heading over, then pay the studio directly." },
      { title: "Will the therapist speak English?", text: "The request can be in English, but not every therapist speaks English. Mention it in the notes if you’d prefer an English-speaking therapist, so we can ask." },
    ],
  },
  compare: {
    path: "/guides/compare-massage-offers-madrid",
    title: "How to compare massage offers in Madrid | Massage Club",
    description: "Compare massage offers by treatment, length, total price and location. Request offers from Madrid studios and decide whether to book.",
    label: "Madrid · Comparing offers",
    heading: "How to compare massage offers in Madrid",
    intro: "Tell us what you’re looking for and we ask Madrid studios for available times and prices. Massage Club doesn’t set the price here. When you get an offer, check what’s included before you say yes.",
    source: "guide-compare",
    sections: [
      { title: "Compare like for like", text: "Check the treatment, the length of the appointment and whether the price is for one person or for both." },
      { title: "Check the total", text: "Ask what’s included and whether any extras cost more. The number to compare is what you would actually pay for this visit." },
      { title: "Check the time and place", text: "A cheaper offer farther away or at a time that doesn’t work isn’t a better deal for you. If you have a budget, tell us in the request notes." },
    ],
    cta: "Request offers to compare",
  },
  deep: {
    path: "/guides/deep-tissue-massage-madrid",
    title: "Deep tissue massage in Madrid: what to ask for | Massage Club",
    description: "Know what to ask for when requesting deep tissue in Madrid. Learn useful Spanish phrases and request available times and prices from studios.",
    label: "Madrid · Deep tissue",
    heading: "Deep tissue massage in Madrid",
    intro: "Look for masaje descontracturante when you want focused work on a particular area. Pressure and techniques vary by studio. If you’d rather have gentler, full-body work, ask about masaje relajante instead.",
    source: "guide-deep-tissue",
    sections: [
      { title: "Four Spanish phrases to keep handy", spanish: true, pairs: [
        ["Quisiera un masaje descontracturante de 60 minutos.", "I’d like a 60-minute deep tissue massage."],
        ["Prefiero presión media, sobre todo en la espalda y los hombros.", "I prefer medium pressure, mainly on my back and shoulders."],
        ["¿Puede bajar un poco la presión, por favor?", "Could you use a little less pressure, please?"],
        ["¿Cuánto cuesta en total y qué horas tienen disponibles?", "What’s the total price, and what times are available?"],
      ] },
      { title: "Let us ask in Spanish for you", text: "Choose Deep tissue, tell us where and when you’d like to go, and add your pressure preference in the notes. We ask studios for times and prices. You choose whether to book." },
    ],
    cta: "Request deep tissue offers",
  },
  today: {
    path: "/guides/massage-today-madrid",
    title: "Massage today in Madrid: request a same-day offer | Massage Club",
    description: "Looking for a massage today in Madrid? We ask studios for available times and prices. You choose the offer and pay the studio directly.",
    label: "Madrid · Same-day massage",
    heading: "Can I get a massage today in Madrid?",
    intro: "You can request one today. Whether you get a slot depends on which studios can take you. Tell us the massage, time and area you want. We ask studios what they can offer and what it costs.",
    source: "guide-today",
    sections: [
      { title: "Give yourself two times", text: "Can you do 17:30 or 19:00? Use “Add another time” instead of sending two requests. Pick your preferred area and put a backup neighbourhood in the notes only if you would actually go there." },
      { title: "Compare before you say yes", text: "Check the time, location and price in the studio’s offer. Wait until you’ve accepted the one you want and received confirmation before heading over." },
      { title: "If today doesn’t work", text: "If “Today” isn’t shown in the request form, choose another day. If no studio can take you at the time you wanted, you can try a different time, date or neighbourhood." },
    ],
    example: "“Relaxing massage, 17:30 or 19:00. Chamberí preferred. Chueca also works.”",
    note: "Example only, not a live slot.",
  },
};

export function RequestGuide({ guide }: { guide: keyof typeof copy }) {
  const d = copy[guide];
  return (
    <GuideLayout path={d.path} title={d.title} description={d.description}>
      <article lang="en" className="space-y-7">
        <header>
          <p className="text-[11px] font-bold tracking-[0.22em] uppercase text-primary">{d.label}</p>
          <h1 className="font-display text-3xl md:text-5xl leading-[1.08] mt-2">{d.heading}</h1>
          <p className="text-base text-foreground/85 mt-4 leading-relaxed">{d.intro}</p>
        </header>
        {d.sections.map((s) => (
          <section key={s.title}>
            <h2 className="font-display text-2xl">{s.title}</h2>
            {s.text && <p className="text-sm text-foreground/85 mt-2 leading-relaxed">{s.text}</p>}
            {s.pairs && <dl className="mt-3 space-y-3">{s.pairs.map(([phrase, translation]) => (
              <div key={phrase} className="rounded-2xl border border-border/60 bg-card p-4">
                <dt lang={s.spanish ? "es" : undefined} className="text-sm font-bold">{phrase}</dt>
                <dd className="text-sm text-muted-foreground mt-1">{translation}</dd>
              </div>
            ))}</dl>}
          </section>
        ))}
        {d.example && <aside className="rounded-2xl border border-border/60 bg-card p-4">
          <p className="text-xs font-bold tracking-wide uppercase text-primary">{d.note}</p>
          <p className="text-sm mt-2">{d.example}</p>
        </aside>}
        <aside className="rounded-2xl border border-border/60 bg-card p-5">
          <h2 className="font-display text-2xl">Tell us what would work for you</h2>
          <p className="text-sm mt-2">A request doesn’t reserve a time. If you accept an offer, you pay the studio directly.</p>
          <a href={"/reserve?src=" + d.source + "&lang=en"} className="mt-4 inline-flex min-h-11 items-center rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground">
            {d.cta ?? "Request massage offers"}
          </a>
        </aside>
        <GuideLinks exclude={d.path} showStudio={false} />
      </article>
    </GuideLayout>
  );
}

export function CompareMassageOffersMadrid() { return <RequestGuide guide="compare" />; }
export function MassageTodayMadrid() { return <RequestGuide guide="today" />; }
