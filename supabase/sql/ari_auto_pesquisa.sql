-- Ari: envio automático do modelo "Depois da pesquisa" (chave em Ari > Ajustes). Aplicado em 19/12/2026.
alter table public.ari_ajustes
  add column if not exists auto_pesquisa boolean not null default false,
  add column if not exists auto_pesquisa_min integer not null default 60,
  add column if not exists auto_pesquisa_desde timestamptz;
alter table public.crm add column if not exists auto_pesquisa_em timestamptz;
-- funções: public.auto_pesquisa_pendentes(p_limite) e public.rmk_processar() (chama a função whatsapp também quando há leads da pesquisa a chamar)
