-- Retornos: guarda qual data de retorno o administrador já abriu.
-- O menu só conta como pendente o lead cujo retorno venceu e ainda não foi aberto para essa data.
alter table public.crm add column if not exists retorno_visto date;
