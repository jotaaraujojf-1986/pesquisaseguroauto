-- Ari: respostas do Sonnet viram sugestões para o Jota aprovar (fila em ari_perguntas).
create extension if not exists pg_trgm with schema extensions;

alter table public.ari_perguntas add column if not exists sugestao text
  check (sugestao is null or length(sugestao) <= 2000);

-- grava a sugestão, sem repetir pergunta parecida já pendente ou já aprovada
create or replace function public.ari_sugerir(p_pergunta text, p_resposta text, p_contato uuid, p_origem text, p_quem text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare q text := left(trim(p_pergunta), 500);
begin
  if length(q) < 2 or length(trim(coalesce(p_resposta, ''))) < 2 then return false; end if;
  if exists (select 1 from public.ari_perguntas where status = 'pendente' and extensions.similarity(lower(pergunta), lower(q)) > 0.6)
     or exists (select 1 from public.ari_respostas where ativo and extensions.similarity(lower(pergunta), lower(q)) > 0.6) then
    return false;
  end if;
  insert into public.ari_perguntas (contato_id, quem, pergunta, origem, sugestao)
  values (p_contato, coalesce(nullif(p_quem, ''), 'Cliente'), q, case when p_origem = 'conversa' then 'conversa' else 'teste' end, left(p_resposta, 2000));
  return true;
end $$;

-- há resposta aprovada parecida com esta pergunta? (aí o Haiku pode responder)
create or replace function public.ari_tem_aprovada(q text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.ari_respostas
    where ativo and extensions.word_similarity(lower(pergunta), lower(left(q, 500))) > 0.5)
$$;

revoke all on function public.ari_sugerir(text, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.ari_tem_aprovada(text) from public, anon, authenticated;
