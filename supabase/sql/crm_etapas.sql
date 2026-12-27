-- CRM parte 1: etapas novas, histórico e o Ari movendo os leads.
-- novo → contatado (Em atendimento) → cotado (Proposta enviada) → pagamento (Aguardando pagamento) → fechado | perdido
-- O banco move sozinho a partir das mensagens do WhatsApp; só avança. Fechado e perdido são sempre decisão do Jota.
alter table public.crm drop constraint crm_status_check;
alter table public.crm add constraint crm_status_check check (status in ('novo','contatado','cotado','pagamento','fechado','perdido'));
alter table public.crm add column if not exists perda_sugerida text
  check (perda_sugerida in ('preco','outro_seguro','sumiu','sem_interesse','sem_carro','nao_aceito','outro'));
alter table public.crm add column if not exists perda_obs text;
alter table public.crm add column if not exists pagou_em timestamptz; -- quando o cliente DISSE que pagou

create table if not exists public.crm_etapas (
  id bigint generated always as identity primary key,
  crm_id uuid not null references public.crm(id) on delete cascade,
  de text, para text not null,
  quem text not null check (quem in ('ari','jota','sistema')),
  motivo text,
  criado_em timestamptz not null default clock_timestamp()
);
create index if not exists crm_etapas_crm on public.crm_etapas (crm_id, id desc);
alter table public.crm_etapas enable row level security;
revoke all on public.crm_etapas from anon, authenticated;
grant select on public.crm_etapas to authenticated;
drop policy if exists crm_etapas_admin on public.crm_etapas;
create policy crm_etapas_admin on public.crm_etapas for select to authenticated using ((select public.is_admin()));

-- histórico: anota toda troca de etapa, de onde quer que ela venha
create or replace function public.trg_crm_etapa() returns trigger
 language plpgsql security definer set search_path to '' as $f$
declare mot text := nullif(current_setting('app.etapa_motivo', true), '');
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return null; end if;
  insert into public.crm_etapas (crm_id, de, para, quem, motivo)
  values (new.id, case when tg_op = 'UPDATE' then old.status end, new.status,
          case when mot like 'Você %' then 'jota' when mot is not null then 'ari' when auth.uid() is not null and public.is_admin() then 'jota' else 'sistema' end, mot);
  return null;
end $f$;
drop trigger if exists crm_etapa on public.crm;
create trigger crm_etapa after insert or update of status on public.crm for each row execute function public.trg_crm_etapa();

-- mudou de etapa: a sugestão de perda deixa de valer; se voltou para trás, "disse que pagou" também
create or replace function public.trg_crm_etapa_limpa() returns trigger
 language plpgsql set search_path to '' as $f$
begin
  if new.status is distinct from old.status then
    new.perda_sugerida := null; new.perda_obs := null;
    if new.status not in ('pagamento','fechado') then new.pagou_em := null; end if;
  end if;
  return new;
end $f$;
drop trigger if exists crm_etapa_limpa on public.crm;
create trigger crm_etapa_limpa before update of status on public.crm for each row execute function public.trg_crm_etapa_limpa();

-- acha ou cria o lead da conversa (sem mexer em retorno, nota ou resumo)
create or replace function public.ari_garantir_lead(p_contato uuid) returns uuid
 language plpgsql security definer set search_path to '' as $f$
declare c public.ari_contatos; k public.ari_cotacao; lid uuid; adm uuid; w text;
begin
  select * into c from public.ari_contatos where id = p_contato for update;
  if c.id is null or c.simulado or length(coalesce(c.whats, '')) < 10 then return null; end if;
  if c.crm_id is not null and exists (select 1 from public.crm where id = c.crm_id and not excluido) then return c.crm_id; end if;
  w := public.normalizar_whats(c.whats);
  -- o telefone de quem veio da pesquisa de rua fica na entrevista
  select x.id into lid from public.crm x left join public.entrevistas e on e.id = x.entrevista_id
   where not x.excluido and (x.whats = w or (e.whats = w and not coalesce(e.invalida, false)))
   order by x.criado_em desc limit 1;
  if lid is null then
    select * into k from public.ari_cotacao where contato_id = c.id;
    select id into adm from public.profiles where papel = 'admin' and ativo and not coalesce(excluido, false) order by created_at limit 1;
    perform set_config('app.etapa_motivo', 'Mandou mensagem no WhatsApp', true);
    insert into public.crm (origem, status, entrevistador_id, nome, whats, modelo, placa, obs, classe, contato_autorizado, criado_em, atualizado_em)
    values ('ari', 'novo', adm, left(coalesce(nullif(trim(k.nome_completo), ''), nullif(trim(c.nome), ''), 'Cliente WhatsApp'), 80), c.whats,
            nullif(left(coalesce(k.veiculo, ''), 60), ''), nullif(k.placa, ''), 'Veio pelo WhatsApp (atendido pelo Ari).',
            coalesce(c.temperatura, 'morno'), true, now(), now())
    returning id into lid;
    perform set_config('app.etapa_motivo', '', true);
  end if;
  update public.ari_contatos set crm_id = lid where id = c.id;
  return lid;
end $f$;

-- move o lead para a frente; nunca volta etapa, nunca mexe em venda fechada
create or replace function public.ari_mover_lead(p_lead uuid, p_para text, p_motivo text) returns void
 language plpgsql security definer set search_path to '' as $f$
declare s text; ordem text[] := array['novo','contatado','cotado','pagamento'];
begin
  select status into s from public.crm where id = p_lead and not excluido for update;
  if s is null or s = 'fechado' or not (p_para = any(ordem)) then return; end if;
  if s <> 'perdido' and array_position(ordem, s) >= array_position(ordem, p_para) then return; end if;
  perform set_config('app.etapa_motivo', coalesce(nullif(p_motivo, ''), 'Movido pelo Ari'), true);
  update public.crm set status = p_para, atualizado_em = now() where id = p_lead;
  perform set_config('app.etapa_motivo', '', true);
end $f$;

-- cada mensagem real do WhatsApp cria ou move o lead
create or replace function public.trg_ari_msg_crm() returns trigger
 language plpgsql security definer set search_path to '' as $f$
declare lid uuid; l public.crm; x jsonb := coalesce(new.extra, '{}'::jsonb);
begin
  -- modelo e remarketing: a etapa só muda quando a pessoa responder
  if new.direcao = 'out' and (x ? 'modelo' and new.autor = 'jota' or x ? 'remarketing') then return null; end if;
  lid := public.ari_garantir_lead(new.contato_id);
  if lid is null then return null; end if;
  if new.direcao = 'in' then
    -- conversa em andamento não conta como lead parado (no máximo uma gravação por hora)
    update public.crm set atualizado_em = now() where id = lid and status not in ('fechado','perdido') and atualizado_em < now() - interval '1 hour';
    return null;
  end if;
  select * into l from public.crm where id = lid;
  if x ? 'pos_pagamento' then
    perform public.ari_mover_lead(lid, 'pagamento', 'Cliente disse que pagou');
    update public.crm set pagou_em = now() where id = lid and status = 'pagamento';
  elsif x ? 'link' and (new.texto ~ 'loovi\.com\.br/checkout/' or (l.proposta_link is not null and strpos(new.texto, l.proposta_link) > 0)) then
    perform public.ari_mover_lead(lid, 'pagamento', 'Link para contratar enviado');
  elsif x ? 'proposta' then
    perform public.ari_mover_lead(lid, 'cotado', 'Proposta em PDF enviada');
  elsif l.status = 'novo' then
    perform public.ari_mover_lead(lid, 'contatado', case when new.autor = 'jota' then 'Você respondeu no WhatsApp' else 'O Ari respondeu' end);
  elsif l.status = 'perdido' and not l.nao_contatar and coalesce(l.perdido_em, now()) < now() - interval '24 hours' then
    perform public.ari_mover_lead(lid, 'contatado', 'Voltou a conversar no WhatsApp');
  end if;
  return null;
exception when others then
  raise warning 'crm pela mensagem: %', sqlerrm; -- o funil nunca pode impedir uma mensagem de ser gravada
  return null;
end $f$;
drop trigger if exists ari_msg_crm on public.ari_mensagens;
create trigger ari_msg_crm after insert on public.ari_mensagens for each row
  when (new.direcao in ('in','out') and new.status not in ('erro','simulada','interna')) execute function public.trg_ari_msg_crm();

-- os dados que o Ari descobre atualizam o cartão, sem trocar o que o Jota editou
create or replace function public.trg_ari_dados_crm() returns trigger
 language plpgsql security definer set search_path to '' as $f$
declare c public.ari_contatos; antigo text;
begin
  if tg_table_name = 'ari_contatos' then
    if new.simulado or new.crm_id is null then return null; end if;
    update public.crm set nome = left(new.nome, 80) where id = new.crm_id and origem = 'ari' and nullif(trim(new.nome), '') is not null
      and nome in ('Cliente WhatsApp', coalesce(old.nome, 'Cliente WhatsApp')) and nome is distinct from left(new.nome, 80);
    if new.temperatura is not null and new.temperatura is distinct from old.temperatura then
      update public.crm set classe = new.temperatura where id = new.crm_id and origem = 'ari' and classe = coalesce(old.temperatura, 'morno');
    end if;
  else
    select * into c from public.ari_contatos where id = new.contato_id;
    if c.id is null or c.simulado or c.crm_id is null then return null; end if;
    if tg_op = 'UPDATE' then antigo := left(old.nome_completo, 80); end if;
    update public.crm set
      nome = case when nullif(trim(new.nome_completo), '') is not null and nome in ('Cliente WhatsApp', coalesce(c.nome, 'Cliente WhatsApp'), coalesce(antigo, 'Cliente WhatsApp')) then left(new.nome_completo, 80) else nome end,
      modelo = case when tg_op = 'UPDATE' and modelo = left(old.veiculo, 60) or coalesce(modelo, '') = '' then coalesce(nullif(left(new.veiculo, 60), ''), modelo) else modelo end,
      placa = case when tg_op = 'UPDATE' and placa = old.placa or coalesce(placa, '') = '' then coalesce(nullif(new.placa, ''), placa) else placa end
     where id = c.crm_id and origem = 'ari';
  end if;
  return null;
exception when others then
  raise warning 'crm pelos dados: %', sqlerrm;
  return null;
end $f$;
drop trigger if exists ari_dados_crm on public.ari_contatos;
create trigger ari_dados_crm after update of nome, temperatura on public.ari_contatos for each row execute function public.trg_ari_dados_crm();
drop trigger if exists ari_dados_crm on public.ari_cotacao;
create trigger ari_dados_crm after insert or update of nome_completo, veiculo, placa on public.ari_cotacao for each row execute function public.trg_ari_dados_crm();

-- chamada quando o Jota precisa agir: agora o lead já existe, então só completa e marca retorno para hoje
create or replace function public.ari_criar_lead(p_contato uuid, p_resumo text, p_temp text) returns uuid
 language plpgsql security definer set search_path to 'public' as $f$
declare lid uuid;
begin
  lid := public.ari_garantir_lead(p_contato);
  if lid is null then return null; end if;
  update public.crm set ari_resumo = coalesce(nullif(left(p_resumo, 1000), ''), ari_resumo),
    classe = case when origem = 'ari' and p_temp in ('quente','morno','frio') then p_temp else classe end,
    retorno = case when status in ('fechado','perdido') then retorno else coalesce(retorno, public.hoje_sp()) end,
    atualizado_em = now() where id = lid;
  return lid;
end $f$;

-- o cliente desistiu: o Ari só sugere, o Jota confirma no cartão
create or replace function public.ari_sugerir_perda(p_contato uuid, p_motivo text, p_obs text) returns boolean
 language plpgsql security definer set search_path to '' as $f$
declare lid uuid := public.ari_garantir_lead(p_contato);
begin
  update public.crm set perda_sugerida = case when p_motivo in ('preco','outro_seguro','sem_interesse','sem_carro','nao_aceito') then p_motivo else 'outro' end,
    perda_obs = nullif(left(p_obs, 300), ''), atualizado_em = now()
   where id = lid and status not in ('fechado','perdido');
  return found;
end $f$;

revoke all on function public.trg_crm_etapa(), public.trg_crm_etapa_limpa(), public.trg_ari_msg_crm(), public.trg_ari_dados_crm(),
  public.ari_garantir_lead(uuid), public.ari_mover_lead(uuid, text, text), public.ari_criar_lead(uuid, text, text),
  public.ari_sugerir_perda(uuid, text, text) from public, anon, authenticated;
grant execute on function public.ari_garantir_lead(uuid), public.ari_mover_lead(uuid, text, text), public.ari_criar_lead(uuid, text, text),
  public.ari_sugerir_perda(uuid, text, text) to service_role;
