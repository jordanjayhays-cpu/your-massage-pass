// What a customer reads after picking 1, 2 or 3 on WhatsApp. No em dashes, and
// nothing says booked until the customer taps Yes on a studio's offer. The
// discount line is Jordan's for every customer (26 Dec), with no figure.
export type L = "en" | "es";
const DISCOUNT = {
  en: "Part of our service is that we try to ask for a discount on your behalf. We can't guarantee one, but we'll let you know what they say.",
  es: "Como parte de nuestro servicio, intentamos pedir un descuento en tu nombre. No podemos garantizarlo, pero te contaremos lo que nos digan.",
};
const en = {
  asked: (n: string, no: number, s: string) => `Got it${n ? `, ${n}` : ""}. Option ${no}, ${s}. I'm asking them now and I'll write to you here when they answer. Nothing is booked until you confirm.\n\n${DISCOUNT.en}\n\nMassage Club`,
  askedNow: (n: string, s: string) => `Good morning${n ? `, ${n}` : ""}. I'm asking ${s} now and I'll write to you here when they answer. Nothing is booked until you confirm.\n\nMassage Club`,
  tonight: (n: string, no: number, s: string) => `Got it${n ? `, ${n}` : ""}. Option ${no}, ${s}. I'll ask them at 9:00 in the morning, Madrid time, and write to you here when they answer. Nothing is booked until you confirm.\n\n${DISCOUNT.en}\n\nMassage Club`,
  already: (n: string, s: string) => `${s} already has your request${n ? `, ${n}` : ""}. I'll write to you here when they answer. Nothing is booked until you confirm.\n\nMassage Club`,
  saidNo: (s: string, rest: string) => `${s} can't take this one, sorry.${rest ? ` You can still pick:\n\n${rest}\n\nReply with the number.` : " Tell me another day or time and I'll ask again."}\n\nMassage Club`,
  shut: (s: string, rest: string) => `${s} is closed at the time you asked for, so I haven't asked them.${rest ? ` You can still pick:\n\n${rest}\n\nReply with the number, or tell me another day or time.` : " Tell me another day or time and I'll ask."}\n\nMassage Club`,
  which: (l: string) => `Which one should I ask?\n\n${l}\n\nReply with one number.\n\nMassage Club`,
  badNumber: (l: string) => `That number isn't one of your options. These are:\n\n${l}\n\nReply with the number you'd like.\n\nMassage Club`,
  withNote: (n: string, no: number, s: string) => `Got it${n ? `, ${n}` : ""}. Option ${no}, ${s}. I've read the rest of your message too, and I'm checking it before I ask them. I'll write to you here. Nothing is booked yet.\n\nMassage Club`,
  notYet: (n: string, no: number, s: string) => `Got it${n ? `, ${n}` : ""}. Option ${no}, ${s}. I haven't been able to ask them yet. I'm checking it and I'll write to you here. Nothing is booked yet.\n\nMassage Club`,
  booked: (n: string) => `You already have a confirmed booking${n ? `, ${n}` : ""}, so I haven't asked anyone else. If you want to change it, tell me the day and time you'd like.\n\nMassage Club`,
  closed: (n: string) => `That request is closed${n ? `, ${n}` : ""}, so I haven't asked anyone and nothing is booked. If you still want a massage, tell me the day and time.\n\nMassage Club`,
  dayGone: (n: string) => `The time you asked for has passed or is too close now${n ? `, ${n}` : ""}, so I haven't asked anyone. Tell me another day and time and I'll ask.\n\nMassage Club`,
};
const es: typeof en = {
  asked: (n, no, s) => `Perfecto${n ? `, ${n}` : ""}. Opción ${no}, ${s}. Se lo pregunto ahora y te escribo aquí en cuanto contesten. No se reserva nada hasta que tú lo confirmes.\n\n${DISCOUNT.es}\n\nMassage Club`,
  askedNow: (n, s) => `Buenos días${n ? `, ${n}` : ""}. Le pregunto ahora a ${s} y te escribo aquí en cuanto contesten. No se reserva nada hasta que tú lo confirmes.\n\nMassage Club`,
  tonight: (n, no, s) => `Perfecto${n ? `, ${n}` : ""}. Opción ${no}, ${s}. Se lo pregunto a las 9:00 de la mañana y te escribo aquí en cuanto contesten. No se reserva nada hasta que tú lo confirmes.\n\n${DISCOUNT.es}\n\nMassage Club`,
  already: (n, s) => `${s} ya tiene tu solicitud${n ? `, ${n}` : ""}. Te escribo aquí en cuanto contesten. No se reserva nada hasta que tú lo confirmes.\n\nMassage Club`,
  saidNo: (s, rest) => `Lo siento, ${s} no puede esta vez.${rest ? ` Todavía puedes elegir:\n\n${rest}\n\nResponde con el número.` : " Dime otro día u hora y vuelvo a preguntar."}\n\nMassage Club`,
  shut: (s, rest) => `${s} está cerrado a la hora que pediste, así que no les he preguntado.${rest ? ` Todavía puedes elegir:\n\n${rest}\n\nResponde con el número, o dime otro día u hora.` : " Dime otro día u hora y pregunto."}\n\nMassage Club`,
  which: (l) => `¿A cuál le pregunto?\n\n${l}\n\nResponde con un solo número.\n\nMassage Club`,
  badNumber: (l) => `Ese número no está entre tus opciones. Son estas:\n\n${l}\n\nResponde con el número que prefieras.\n\nMassage Club`,
  withNote: (n, no, s) => `Perfecto${n ? `, ${n}` : ""}. Opción ${no}, ${s}. También he leído el resto de tu mensaje y lo reviso antes de preguntarles. Te escribo aquí. Todavía no hay nada reservado.\n\nMassage Club`,
  notYet: (n, no, s) => `Perfecto${n ? `, ${n}` : ""}. Opción ${no}, ${s}. Todavía no he podido preguntarles. Lo reviso y te escribo aquí. Todavía no hay nada reservado.\n\nMassage Club`,
  booked: (n) => `Ya tienes una reserva confirmada${n ? `, ${n}` : ""}, así que no he preguntado a nadie más. Si quieres cambiarla, dime el día y la hora.\n\nMassage Club`,
  closed: (n) => `Esa solicitud está cerrada${n ? `, ${n}` : ""}, así que no he preguntado a nadie y no hay nada reservado. Si todavía quieres un masaje, dime el día y la hora.\n\nMassage Club`,
  dayGone: (n) => `La hora que pediste ya ha pasado o está demasiado cerca${n ? `, ${n}` : ""}, así que no he preguntado a nadie. Dime otro día y hora y pregunto.\n\nMassage Club`,
};
export const COPY = {
  en, es,
  both: { unmatched: "Thanks. I can't find your request under this number. Which email did you book with? Then I can pass on your pick.\n\nGracias. No encuentro tu solicitud con este número. ¿Con qué email reservaste? Así paso tu elección.\n\nMassage Club" },
};
