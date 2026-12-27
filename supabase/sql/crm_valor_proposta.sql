-- CRM parte 2: valor da proposta no lead (o Ari preenche quando o PDF sai; o Jota pode corrigir no cartão)
alter table public.crm add column if not exists proposta_mensal numeric(10,2) check (proposta_mensal >= 0);
alter table public.crm add column if not exists proposta_plano text;

create or replace function public.trg_ari_proposta_crm() returns trigger
 language plpgsql security definer set search_path to '' as $f$
begin
  update public.crm c set proposta_mensal = (new.extra->'calculo'->>'mensal')::numeric, proposta_plano = nullif(left(new.extra->>'plano', 60), '')
    from public.ari_contatos k where k.id = new.contato_id and not k.simulado and c.id = k.crm_id and c.status <> 'fechado';
  return null;
exception when others then
  raise warning 'valor da proposta: %', sqlerrm;
  return null;
end $f$;
revoke all on function public.trg_ari_proposta_crm() from public, anon, authenticated;
-- o nome vem depois de ari_msg_crm: os gatilhos rodam em ordem alfabética e o lead já precisa existir
drop trigger if exists ari_msg_crm_valor on public.ari_mensagens;
create trigger ari_msg_crm_valor after insert on public.ari_mensagens for each row
  when (new.direcao = 'out' and new.status not in ('erro','simulada','interna') and new.extra ? 'proposta' and jsonb_typeof(new.extra->'calculo'->'mensal') = 'number')
  execute function public.trg_ari_proposta_crm();
