-- Agenda do Ari (Google Agenda). Já aplicado no banco (migração ari_agenda). Começa desligada para clientes reais.
-- A chave do Google fica no segredo GOOGLE_AGENDA_CHAVE das Edge Functions, nunca aqui.
alter table public.ari_ajustes
  add column if not exists agenda_auto boolean not null default false,
  add column if not exists agenda_google_id text,
  add column if not exists agenda_ocupado_ids text[] not null default '{}';

create table if not exists public.ari_agendamentos (
  id uuid primary key default gen_random_uuid(),
  contato_id uuid not null references public.ari_contatos(id) on delete cascade,
  tipo text not null check (tipo in ('ligacao','video','presencial')),
  status text not null default 'marcado' check (status in ('marcado','pendente','cancelado')),
  inicio timestamptz,
  fim timestamptz,
  assunto text,
  preferencia text,
  google_event_id text,
  simulado boolean not null default false,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check (status <> 'marcado' or (inicio is not null and fim > inicio)),
  -- dois clientes reais nunca ficam no mesmo horário
  constraint ari_agendamentos_sem_choque exclude using gist (tstzrange(inicio, fim) with &&) where (status = 'marcado' and not simulado)
);
create index if not exists ari_agendamentos_contato on public.ari_agendamentos (contato_id, status);
alter table public.ari_agendamentos enable row level security;
drop policy if exists ari_agendamentos_admin on public.ari_agendamentos;
create policy ari_agendamentos_admin on public.ari_agendamentos for select using ((select public.is_admin()));
revoke all on public.ari_agendamentos from anon;
