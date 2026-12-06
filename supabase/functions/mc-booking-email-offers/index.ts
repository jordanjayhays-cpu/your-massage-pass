import { makeHandler } from './handler.mjs';
Deno.serve(makeHandler({
  key: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  url: Deno.env.get('SUPABASE_URL'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
}));
