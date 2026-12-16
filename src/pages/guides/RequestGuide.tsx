import GuideLayout, { GuideLinks } from "./GuideLayout";

type Section = { title: string; text?: string; pairs?: [string, string][]; spanish?: boolean };
type Draft = { path: string; title: string; description: string; label: string; heading: string; intro: string; source: string; sections: Section[]; cta?: string; example?: string; note?: string };
const copy: Record<string, Draft> = {
  english: {
    path: "/guides/request-a-massage-in-english-madrid",
    title: "Request a massage in English without calling studios | Massage Club",
    description: "Request a massage in Madrid in English. Massage Club asks studios for times and prices. Choose an offer and pay the studio directly.",
    label: "Madrid · Booking in English",
    heading: "Can I request a massage in Madrid without calling studios?",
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
    path: "/guides/ask-for-deep-tissue-madrid",
    title: "Deep tissue massage in Madrid: what to ask for | Massage Club",
    description: "Know what to ask for when requesting deep tissue in Madrid. Learn useful Spanish phrases and request available times and prices from studios.",
    label: "Madrid · Deep tissue",
    heading: "What to ask for when booking deep tissue in Madrid",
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
  couples: {
    "path": "/guides/couples-massage-madrid",
    "source": "guide-couples",
    "heading": "Couples massage in Madrid: how to book for two",
    "description": "Ask for two therapists at the same time, check whether you’ll share a room, and confirm the total for both people.",
    "label": "Madrid · Couples massage",
    "intro": "When you ask for a massage for two, tell the studio what “together” means to you: in the same room, at the same time in separate rooms, or one after the other.",
    "sections": [
      {
        "title": "Ask for the setup you want",
        "text": "If you want to share a room, write: “Two people, same time, same room, please.” If you’d also accept separate rooms or back-to-back appointments, say so. If you want different pressure or treatments, include that too."
      },
      {
        "title": "Check the total for both people",
        "text": "Ask whether the price covers both of you or is per person. Compare duration per person and check whether any spa facilities or extras are included."
      },
      {
        "title": "Make sure both places are confirmed",
        "text": "Check both start times, the address and whether the offer covers two people before you accept. Wait for confirmation before heading over."
      }
    ],
    "title": "Couples massage in Madrid: how to book for two | Massage Club"
  },
  hotel: {
    "path": "/guides/massage-near-your-hotel-madrid",
    "source": "guide-hotel",
    "heading": "How to find a massage near your hotel in Madrid",
    "description": "Use your hotel’s neighbourhood or Metro stop to find a nearby Madrid studio. Learn what to check before you go.",
    "label": "Madrid · Near your hotel",
    "intro": "A hotel spa, an in-room treatment, and a nearby studio are three different things. If you want a nearby studio, use your hotel’s neighbourhood as a starting point. You don’t need to give your room number.",
    "sections": [
      {
        "title": "Decide where you want the massage",
        "text": "Some hotel spas take outside guests, but check directly whether they do and whether access includes anything beyond the treatment. Ask the hotel itself about in-room massage. Massage Club helps you request a slot at a nearby studio."
      },
      {
        "title": "Use a landmark and a travel limit",
        "text": "For example: “I’m near Ópera, can walk 15 minutes, and I’m free between 16:00 and 19:00.” Leave time to get there and back if you have another plan afterward."
      },
      {
        "title": "Confirm before leaving",
        "text": "Check the full studio address, start time, quoted price, and whether English is available if you need it. Only set out once you’ve accepted the offer and have confirmation."
      }
    ],
    "title": "How to find a massage near your hotel in Madrid | Massage Club"
  },
  duration: {
    "path": "/guides/massage-duration-madrid",
    "source": "guide-duration",
    "heading": "30, 60 or 90 minutes? How to choose a massage length in Madrid",
    "description": "Choose a massage that fits your day. Ask what the stated duration includes and give a backup option if you’re flexible.",
    "label": "Madrid · Massage length",
    "intro": "Start with how much time you can set aside, including travel and changing. Studios set their own durations, and not every treatment is offered in every length.",
    "sections": [
      {
        "title": "Use 30, 60 and 90 minutes as examples",
        "text": "Ask about 30 minutes if you have a short window and mainly want one area. Consider 60 minutes if you want a longer session, or ask about 90 if you have an unhurried afternoon."
      },
      {
        "title": "Ask what the quoted minutes include",
        "text": "Does the duration cover the hands-on massage, or also a consultation or another part of a package? If you have a hard stop, say when you need to leave as well as when you can start."
      },
      {
        "title": "Give a first choice and a backup",
        "text": "Try: “I’d prefer 60 minutes after 17:00 near Atocha, but 30 minutes is fine if it’s close.” Check the time, duration and price on the actual offer before saying yes."
      },
      {
        "title": "Write the length in your notes",
        "text": "When you send a request, write the length you want in the notes, for example “60 minutes, 90 if possible”."
      }
    ],
    "title": "30, 60 or 90 minutes? How to choose a massage length in Madrid | Massage Club"
  },
  comfort: {
    "path": "/guides/massage-comfort-madrid",
    "source": "guide-comfort",
    "heading": "What to wear and how to ask for less pressure at a Madrid massage",
    "description": "A practical Madrid massage etiquette guide: ask what to keep on and how to request a change during the session.",
    "label": "Madrid · Your comfort",
    "intro": "You don’t have to guess what to wear or stay quiet if the pressure is too much. Studios and treatments vary. Ask what to expect before you get on the table.",
    "sections": [
      {
        "title": "Ask before changing",
        "text": "“¿Qué ropa me dejo puesta?” means “What should I leave on?” If you’d rather stay more covered, tell the therapist before you start. It’s fine to ask how they’ll use a towel or sheet."
      },
      {
        "title": "Say what you want to skip",
        "text": "Try “Prefiero que no me masajee el cuello” if you’d prefer they leave your neck alone. You can mention preferences before the session or ask as you go."
      },
      {
        "title": "Speak up in the moment",
        "text": "“Más suave, por favor” means “A little gentler, please.” “¿Podemos parar un momento?” means “Can we stop for a moment?” You don’t need to wait until the end to say either."
      }
    ],
    "title": "What to wear and how to ask for less pressure at a Madrid massage | Massage Club"
  },
  sunday: {
    "path": "/guides/sunday-massage-madrid",
    "source": "guide-sunday",
    "heading": "How to plan a Sunday massage in Madrid",
    "description": "Plan a Sunday massage in Madrid: check the right branch and holiday hours, give a time window, and wait for confirmation.",
    "label": "Madrid · Sunday massage",
    "intro": "A studio’s Sunday opening hours tell you when it’s open, not when a therapist can see you. Check the actual date and give the studio enough information to offer a slot.",
    "sections": [
      {
        "title": "Give the date and two possible windows",
        "text": "Say which Sunday you mean, what area you can reach, how many people are coming and what duration you prefer. If it’s a holiday, ask about those hours rather than relying on the regular schedule."
      },
      {
        "title": "Check the branch before you leave",
        "text": "A studio with several branches might offer a slot at a different location. Confirm the full address, duration, start time and total price, and wait until the booking is confirmed."
      },
      {
        "title": "Choose what you can flex",
        "text": "If Sunday is fixed, say where else in Madrid you’d go. If the area is fixed, give a second time or date. Massage Club can ask for offers based on your preferences."
      }
    ],
    "title": "How to plan a Sunday massage in Madrid | Massage Club"
  },
  phrases: {
    "path": "/guides/spanish-massage-booking-phrases",
    "source": "guide-spanish",
    "heading": "Spanish phrases for booking a massage in Madrid",
    "description": "Copy original Spanish WhatsApp phrases for asking a Madrid studio about time, total price and confirming your visit.",
    "label": "Madrid · Spanish booking phrases",
    "intro": "If you want to message a studio yourself, lead with the actual date, the number of people and the treatment you want. Then ask what it costs in total.",
    "sections": [
      {
        "title": "Copy a first message",
        "spanish": true,
        "pairs": [
          [
            "Hola, ¿tenéis hueco para un masaje relajante de 60 minutos para una persona el [día y fecha], entre las [hora] y las [hora]? ¿Cuál sería el precio total? Gracias.",
            "Hi, do you have space for a 60-minute relaxation massage for one person on [day and date], between [time] and [time]? What would the total price be? Thanks."
          ]
        ]
      },
      {
        "title": "Read the reply",
        "spanish": true,
        "pairs": [
          [
            "Tenemos hueco a las seis.",
            "We have a slot at six. If the time isn’t clear, ask whether they mean morning or evening."
          ],
          [
            "No nos queda hueco.",
            "We don’t have a slot left."
          ],
          [
            "¿Tenéis algo más tarde ese mismo día?",
            "Do you have anything later that day?"
          ]
        ]
      },
      {
        "title": "Confirm the details",
        "spanish": true,
        "pairs": [
          [
            "Me viene bien. ¿Me confirmáis la hora, la dirección exacta y si puedo pagar con tarjeta?",
            "That works for me. Can you confirm the time, exact address, and whether I can pay by card?"
          ]
        ]
      }
    ],
    "title": "Spanish phrases for booking a massage in Madrid | Massage Club"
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
