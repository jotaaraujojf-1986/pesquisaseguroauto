-- Já aplicado no banco (migração ari_buscar_sinonimos).
-- Busca do Ari: palavras raras pesam mais, e "franquia" e "participação obrigatória" valem como o mesmo assunto
create or replace function public.ari_buscar(q text, n integer default 5)
 returns table(documento text, secao text, trecho text, relevancia real)
 language sql stable set search_path to ''
as $function$
  with x as (
    select q || case when q ~* 'franquia' then ' participação obrigatória' when q ~* 'participa' then ' franquia' else '' end
             || case when q ~* 'para-?brisa|farol|faróis|retrovisor|lanterna' then ' vidros' else '' end as qx
  ), lex as (
    select quote_literal(l)::tsquery as t from x, unnest(tsvector_to_array(to_tsvector('portuguese', x.qx))) l
  ), doc as (
    select c.id, c.documento, c.secao, c.trecho, c.busca from public.ari_conhecimento c where c.ativo and c.tipo <> 'interno'
  ), peso as (
    select lex.t, ln((select count(*) from doc)::numeric / (1 + (select count(*) from doc where doc.busca @@ lex.t))) as w from lex
  )
  select d.documento, d.secao, d.trecho,
    (sum(greatest(p.w, 0.01) * (1 + ln(1 + ts_rank(d.busca, p.t) * 10))) / (1 + 0.15 * ln(greatest(length(d.trecho), 1))))::real
  from peso p join doc d on d.busca @@ p.t
  group by d.id, d.documento, d.secao, d.trecho
  order by 4 desc limit least(greatest(n, 1), 20)
$function$;
