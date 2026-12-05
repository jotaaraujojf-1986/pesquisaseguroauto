-- Ari: modo automático (Haiku primeiro, Sonnet nos casos difíceis) e histórico das instruções.
alter table ari_ajustes drop constraint ari_ajustes_modelo_check;
alter table ari_ajustes add constraint ari_ajustes_modelo_check check (modelo = any (array['auto','claude-sonnet-5-5','claude-haiku-5-5']));
update ari_ajustes set modelo = 'auto' where id = 1;
-- ari_instrucoes_hist: cópia das instruções antes de cada mudança feita fora do painel
create table if not exists ari_instrucoes_hist (id bigserial primary key, criado_em timestamptz default now(), instrucoes text);
alter table ari_instrucoes_hist enable row level security;
revoke all on ari_instrucoes_hist from anon, authenticated;
