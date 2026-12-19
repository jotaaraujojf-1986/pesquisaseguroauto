-- Ari: horário de atendimento por dia da semana e dias de folga (editáveis nos Ajustes)
alter table public.ari_ajustes
  add column if not exists horarios jsonb not null default '[{"a":false,"i":"08:00","f":"14:00"},{"a":true,"i":"08:00","f":"19:00"},{"a":true,"i":"08:00","f":"19:00"},{"a":true,"i":"08:00","f":"19:00"},{"a":true,"i":"08:00","f":"19:00"},{"a":true,"i":"08:00","f":"19:00"},{"a":true,"i":"08:00","f":"14:00"}]'::jsonb,
  add column if not exists folgas jsonb not null default '[]'::jsonb;
update public.ari_ajustes set msg_fora = 'Já deixei tudo com o Jota e {proximo} ele te chama aqui.' where id = 1;
