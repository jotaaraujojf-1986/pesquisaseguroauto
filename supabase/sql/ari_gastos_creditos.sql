-- Gastos da IA separados (Claude = respostas, GPT = áudios) e controle de crédito no painel do Ari.
alter table public.ari_uso add column if not exists segundos numeric;

-- saldo que o Jota informou (a Anthropic e a OpenAI não deixam o app ler o saldo)
create table if not exists public.ari_creditos (
  servico text primary key check (servico in ('claude','gpt')),
  saldo_usd numeric not null check (saldo_usd >= 0),
  informado_em timestamptz not null default now()
);
alter table public.ari_creditos enable row level security;
drop policy if exists ari_creditos_admin on public.ari_creditos;
create policy ari_creditos_admin on public.ari_creditos for all to authenticated
  using ((select is_admin())) with check ((select is_admin()));
revoke all on public.ari_creditos from anon;
grant select, insert, update, delete on public.ari_creditos to authenticated;

-- soma no banco (roda com as permissões de quem chama: só o administrador enxerga)
create or replace function public.ari_gastos() returns json
language sql stable security invoker set search_path = public as $$
  with u as (
    select case when modelo like 'claude%' then 'claude' else 'gpt' end servico, origem, custo_usd, segundos, criado_em,
      criado_em >= (date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') no_mes
    from ari_uso
  ), s(servico) as (values ('claude'), ('gpt'))
  select json_object_agg(s.servico, json_build_object(
    'mes',      (select coalesce(sum(custo_usd), 0) from u where u.servico = s.servico and no_mes),
    'teste',    (select coalesce(sum(custo_usd), 0) from u where u.servico = s.servico and no_mes and origem = 'teste'),
    'n',        (select count(*) from u where u.servico = s.servico and no_mes),
    'segundos', (select coalesce(sum(segundos), 0) from u where u.servico = s.servico and no_mes),
    'saldo',    c.saldo_usd,
    'informado_em', c.informado_em,
    'usado',    (select coalesce(sum(custo_usd), 0) from u where u.servico = s.servico and u.criado_em >= c.informado_em)
  )) from s left join ari_creditos c on c.servico = s.servico
$$;
revoke all on function public.ari_gastos() from public, anon;
grant execute on function public.ari_gastos() to authenticated;
