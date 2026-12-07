# Backup semanal e aviso de janela do WhatsApp – 07/12/2026

- Migração `ari_aviso_janela`: coluna `ari_contatos.janela_aviso_ate`, função `ari_avisar_janelas()` e tarefa
  `ari-avisar-janelas` (a cada 15 min): avisa (ari_janela) quando um cliente real espera o Jota e faltam até
  75 min para fechar a janela de 24h. Um aviso por janela.
- Migração `backup_semanal`: bucket privado `backups` (só admin lê), função `backup_semanal()` e tarefa
  `backup-semanal` (domingo 6h07 UTC). Função `backup` salva crm, entrevistas, parceiros, profiles,
  ari_contatos, ari_respostas e config em `backup-AAAA-MM-DD.json`; mantém 8 cópias. Download na aba Equipe.
