-- Dois links da Loovi: loovi_link (pesquisa) e loovi_link_meta (campanhas da Meta, usado pelo Ari e pelo robô). Aplicado em 19/12/2026.
alter table public.config add column if not exists loovi_link_meta text;
