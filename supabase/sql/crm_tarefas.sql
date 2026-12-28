-- CRM parte 3: tarefas do Jota (com ou sem lead) e o aviso na hora marcada.
create table if not exists public.crm_tarefas (
  id uuid primary key default gen_random_uuid(),
  crm_id uuid references public.crm(id) on delete cascade,
  texto text not null check (char_length(btrim(texto)) between 1 and 200),
  dia date not null,
  hora time,
  feita_em timestamptz,
  avisada_em timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists crm_tarefas_crm on public.crm_tarefas (crm_id);
create index if not exists crm_tarefas_abertas on public.crm_tarefas (dia) where feita_em is null;
alter table public.crm_tarefas enable row level security;
revoke all on public.crm_tarefas from anon, authenticated;
grant select, insert, update, delete on public.crm_tarefas to authenticated;
drop policy if exists crm_tarefas_admin on public.crm_tarefas;
create policy crm_tarefas_admin on public.crm_tarefas for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- aviso no celular das tarefas com hora marcada (até 2 horas de atraso; depois disso ela só aparece na tela Hoje)
create or replace function public.crm_avisar_tarefas() returns integer
 language plpgsql security definer set search_path to '' as $f$
declare r record; n int := 0;
begin
  for r in
    select t.id, t.texto, t.hora, t.crm_id, c.entrevista_id, coalesce(e.nome, c.nome) as nome
      from public.crm_tarefas t
      left join public.crm c on c.id = t.crm_id
      left join public.entrevistas e on e.id = c.entrevista_id
     where t.feita_em is null and t.avisada_em is null and t.hora is not null
       and not coalesce(c.excluido, false)
       and (t.dia + t.hora) at time zone 'America/Sao_Paulo' between now() - interval '2 hours' and now()
     for update of t skip locked
  loop
    update public.crm_tarefas set avisada_em = now() where id = r.id;
    perform public.notificar('tarefa', jsonb_build_object('id', r.id, 'texto', r.texto, 'hora', to_char(r.hora, 'HH24:MI'),
      'nome', r.nome, 'lead', coalesce(r.entrevista_id, r.crm_id)));
    n := n + 1;
  end loop;
  return n;
end $f$;
revoke all on function public.crm_avisar_tarefas() from public, anon, authenticated;
select cron.schedule('crm-avisar-tarefas', '*/5 * * * *', 'select public.crm_avisar_tarefas()');

-- o resumo das 8h passa a contar as tarefas do dia e as atrasadas
create or replace function public.contagem_retornos() returns jsonb
 language sql stable security definer set search_path to 'public' as $f$
  select jsonb_build_object(
    'hoje', count(*) filter (where m.retorno = public.hoje_sp()),
    'atrasados', count(*) filter (where m.retorno < public.hoje_sp()),
    'tarefas', (select count(*) from public.crm_tarefas t left join public.crm c on c.id = t.crm_id
                 where t.feita_em is null and t.dia <= public.hoje_sp() and not coalesce(c.excluido, false)))
  from public.crm m left join public.entrevistas e on e.id = m.entrevista_id
  where not m.excluido and not coalesce(m.nao_contatar,false) and m.status not in ('fechado','perdido') and m.retorno is not null
    and (m.entrevista_id is null or (not e.invalida and e.consent and coalesce(e.whats,'') <> ''))
$f$;

-- o aviso de tarefa pode ser ligado e desligado em Notificações
create or replace function public.definir_notif(p jsonb) returns jsonb
 language plpgsql security definer set search_path to 'public' as $f$
declare k text; atual jsonb;
begin
  if auth.uid() is null or not public.is_ativo() then raise exception 'acesso inativo'; end if;
  select notif into atual from public.profiles where id = auth.uid();
  for k in select jsonb_object_keys(p) loop
    if (k in ('quente','outros','resumo','equipe','link','venda')
        or (k in ('ari_lead','ari_quente','ari_resposta','ari_janela','ari_pergunta','silencio','tarefa') and public.is_admin()))
       and jsonb_typeof(p->k) = 'boolean' then
      atual := atual || jsonb_build_object(k, p->k);
    end if;
  end loop;
  update public.profiles set notif = atual where id = auth.uid();
  return atual;
end $f$;
