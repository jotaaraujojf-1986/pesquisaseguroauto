# Backup semanal e aviso de janela do WhatsApp – 07/12/2026

- Migração `ari_aviso_janela`: coluna `ari_contatos.janela_aviso_ate`, função `ari_avisar_janelas()` e tarefa
  `ari-avisar-janelas` (a cada 15 min): avisa (ari_janela) quando um cliente real espera o Jota e faltam até
  75 min para fechar a janela de 24h. Um aviso por janela.
- Migração `backup_semanal`: bucket privado `backups` (só admin lê), função `backup_semanal()` e tarefa
  `backup-semanal` (domingo 6h07 UTC). Função `backup` salva crm, entrevistas, parceiros, profiles,
  ari_contatos, ari_respostas e config em `backup-AAAA-MM-DD.json`; mantém 8 cópias. Download na aba Equipe.

# Remarketing (16/12/2026)
- Migração `crm_remarketing`: colunas `crm.perdido_em` (gatilho `crm_perdido` preenche ao virar "perdido" e limpa ao sair),
  `remarketing_em` e `remarketing_qtd`. Tela Vendas > Remarketing: perdidos com WhatsApp, sem "não contatar";
  "prontos" = 30 dias desde a perda e desde a última tentativa; filtro de seguro vencendo em até 2 meses (venc_mes).
- Migração `crm_motivo_perda`: `crm.motivo_perda` (preco, outro_seguro, sumiu, sem_interesse, sem_carro, nao_aceito, outro);
  o gatilho limpa o motivo quando o lead sai de "perdido". Ficha do lead mostra o campo quando a etapa é Perdido;
  Remarketing filtra por motivo e a mensagem do WhatsApp muda conforme o motivo. Filtro padrão: Todos os perdidos.
