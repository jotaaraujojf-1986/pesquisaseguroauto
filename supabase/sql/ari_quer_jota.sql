-- O cliente pediu o Jota: o Ari continua atendendo até ele assumir. quer_jota_em marca a conversa.
alter table public.ari_contatos add column if not exists quer_jota_em timestamptz;

-- some quando o Jota escreve ou quando a conversa muda de mãos
create or replace function public.ari_limpar_quer_jota() returns trigger
 language plpgsql security definer set search_path to '' as $$
begin
  if tg_table_name = 'ari_mensagens' then
    update public.ari_contatos set quer_jota_em = null where id = new.contato_id and quer_jota_em is not null;
  else
    new.quer_jota_em := null;
  end if;
  return new;
end $$;
revoke all on function public.ari_limpar_quer_jota() from public, anon, authenticated;
drop trigger if exists ari_quer_jota_estado on public.ari_contatos;
create trigger ari_quer_jota_estado before update of estado on public.ari_contatos
  for each row when (old.estado is distinct from new.estado) execute function public.ari_limpar_quer_jota();
drop trigger if exists ari_quer_jota_msg on public.ari_mensagens;
create trigger ari_quer_jota_msg after insert on public.ari_mensagens
  for each row when (new.autor = 'jota') execute function public.ari_limpar_quer_jota();

-- aviso da janela de 24h: vale também para quem pediu o Jota, mesmo com o Ari respondendo
create or replace function public.ari_avisar_janelas()
 returns integer language plpgsql security definer set search_path to 'public'
as $function$
declare r record; n int := 0; lig boolean;
begin
  select ligado into lig from public.ari_ajustes where id = 1;
  for r in
    select c.id, c.nome, c.janela_ate, (c.estado = 'ativo' and c.quer_jota_em is not null) as quer
      from public.ari_contatos c
     where not c.simulado and not coalesce(c.nao_contatar, false)
       and c.janela_ate between now() and now() + interval '75 minutes'
       and c.janela_aviso_ate is distinct from c.janela_ate
       and ((c.estado = 'ativo' and c.quer_jota_em is not null)
         or ((c.estado = 'passado' or (c.estado = 'ativo' and not coalesce(lig, false)))
           and (select m.autor from public.ari_mensagens m where m.contato_id = c.id and m.autor <> 'sistema'
                 order by m.criado_em desc limit 1) = 'cliente'))
  loop
    perform public.notificar('ari_janela', jsonb_build_object('contato', r.id,
      'texto', coalesce(nullif(r.nome, ''), 'Um cliente') || case when r.quer then ' quer falar com você.' else ' está esperando sua resposta.' end
               || ' A janela do WhatsApp fecha às ' || to_char(r.janela_ate at time zone 'America/Sao_Paulo', 'HH24:MI') || '.'));
    update public.ari_contatos set janela_aviso_ate = r.janela_ate where id = r.id;
    n := n + 1;
  end loop;
  return n;
end $function$;
