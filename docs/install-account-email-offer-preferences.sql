-- Additive, review before applying. No backfill and no sending.
begin;
create table public.mc_account_email_offer_choices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email text not null default lower(btrim(auth.jwt() ->> 'email'))
    check (length(email) between 5 and 254 and position('@' in email)>1),
  choice text not null check (choice in ('yes','no')),
  language text not null check (language in ('en','es')),
  notice text generated always as (case language when 'es' then
    '¿Quieres que Massage Club te envíe ofertas de masajes por correo electrónico de vez en cuando? Puedes cambiar tu respuesta aquí en cualquier momento. Tu elección no afecta a tus reservas ni a tus preferencias de WhatsApp.'
    else 'Would you like Massage Club to email you occasional massage offers? You can change your choice here at any time. Your bookings and WhatsApp preferences are not affected.' end) stored,
  created_at timestamptz not null default clock_timestamp()
);
create index mc_account_email_offer_choices_latest on public.mc_account_email_offer_choices
  (user_id, email, created_at desc, id desc);
alter table public.mc_account_email_offer_choices enable row level security;
revoke all on public.mc_account_email_offer_choices from public, anon, authenticated;
grant select (choice, created_at, id), insert (choice, language) on public.mc_account_email_offer_choices to authenticated;
grant select on public.mc_account_email_offer_choices to service_role;
create policy mc_account_offer_choice_select on public.mc_account_email_offer_choices
  for select to authenticated using (
    (select auth.uid()) = user_id and email = lower(btrim((select auth.jwt()) ->> 'email'))
  );
create policy mc_account_offer_choice_insert on public.mc_account_email_offer_choices
  for insert to authenticated with check (
    (select auth.uid()) = user_id and email = lower(btrim((select auth.jwt()) ->> 'email'))
  );
commit;
