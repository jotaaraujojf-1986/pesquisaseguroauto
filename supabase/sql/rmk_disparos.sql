-- Disparo de remarketing pelo WhatsApp oficial (modelo aprovado, fila em lotes, freio de qualidade).
create table if not exists public.rmk_disparos (
  id uuid primary key default gen_random_uuid(),
  crm_id uuid not null references public.crm(id) on delete cascade,
  whats text not null,
  nome text,
  status text not null default 'fila' check (status in ('fila','enviada','entregue','lida','respondeu','saiu','erro','cancelada')),
  wa_msg_id text unique,
  erro text,
  criado_em timestamptz not null default now(),
  enviado_em timestamptz,
  respondeu_em timestamptz
);
create index if not exists rmk_disparos_crm on public.rmk_disparos(crm_id, criado_em desc);
create index if not exists rmk_disparos_fila on public.rmk_disparos(criado_em) where status = 'fila';
alter table public.rmk_disparos enable row level security;
drop policy if exists rmk_disparos_admin on public.rmk_disparos;
create policy rmk_disparos_admin on public.rmk_disparos for all using (public.is_admin()) with check (public.is_admin());

alter table public.ari_ajustes
  add column if not exists rmk_modelo text not null default 'remarketing_cotacao',
  add column if not exists rmk_idioma text not null default 'pt_BR',
  add column if not exists rmk_lote int not null default 10 check (rmk_lote between 1 and 12),
  add column if not exists rmk_pausado boolean not null default false,
  add column if not exists rmk_pausa_motivo text;

-- cron: a cada 10 minutos o processador envia um lote (ele mesmo respeita horário, pausa e conexão)
create or replace function public.rmk_processar()
returns void language plpgsql security definer set search_path = 'public' as $$
declare s text;
begin
  if not exists (select 1 from public.rmk_disparos where status = 'fila') then return; end if;
  select decrypted_secret into s from vault.decrypted_secrets where name = 'notif_segredo';
  perform net.http_post(
    url := 'https://aseiiogpqmnfewlbbmun.supabase.co/functions/v1/whatsapp',
    body := '{"acao":"processar_fila"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-segredo', s),
    timeout_milliseconds := 150000);
end $$;
revoke execute on function public.rmk_processar() from public, anon, authenticated;
select cron.unschedule('rmk-processar') where exists (select 1 from cron.job where jobname = 'rmk-processar');
select cron.schedule('rmk-processar', '*/10 * * * *', 'select public.rmk_processar()');
