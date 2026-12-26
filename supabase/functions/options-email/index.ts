// options-email: the three-options email, with a WhatsApp button per option
// (Jordan, 26 Dec: "Just get that done. That's so pivotal"). It is timer A of
// stuck-booking-rescue and nothing else, so the email is written in one place.
// It holds no key: RESEND_API_KEY is an Edge Function secret and the cron key
// is read from app_secrets. Its cron runs one minute ahead of the rescue's;
// each email is claimed on alternatives_sent_at, so only one of them sends it.
// Deployed as this file with the import pinned to a commit of the repo.
import { start } from "../stuck-booking-rescue/index.ts";

const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const r = await fetch("https://jglftdstrowwckwqmpue.supabase.co/rest/v1/app_secrets?key=eq.CRON_KEY&select=value", { headers: { apikey: svc, Authorization: `Bearer ${svc}` } });
const cronKey = String((await r.json())?.[0]?.value || "");
start({ cronKey, resendKey: Deno.env.get("RESEND_API_KEY") ?? "", optionsOnly: true });
