-- Ari: ID da conta do WhatsApp Business (WABA) usado nos modelos de mensagem
alter table public.ari_ajustes add column if not exists wa_waba_id text;
