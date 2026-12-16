# Ari – etapa 3 (WhatsApp de verdade, API oficial da Meta) – 07/12/2026

- Função `whatsapp` (verify_jwt desligado): webhook da Meta (GET verificação com WA_VERIFY_TOKEN; POST assinado
  com WA_APP_SECRET), grava contatos/mensagens reais, atualiza status (enviada/entregue/lida/erro) e, com o Ari
  ligado, chama `ari-responder` depois de `espera_s` (junta mensagens seguidas). Também envia as mensagens do
  Jota pelo painel (`acao: "enviar"`), respeitando a janela de 24h.
- `ari-responder` v10: aceita chamada interna (`x-ari-interno` = chave de serviço); cliente real só com
  `ari_ajustes.ligado`; marca como lida + "digitando", envia texto/botões/link pela Cloud API; passar para o
  Jota cria o lead no Funil (`ari_criar_lead`, origem `ari`) e notifica; APAGAR apaga conversa e dados.
- `notificar` v8: avisos ari_lead, ari_quente, ari_resposta, ari_pergunta (com "não perturbe" 22h–7h).
- Migração `ari_etapa3_lead`: função `ari_criar_lead` (só servidor).
- Painel: botão Ligar/Desligar o Ari; resposta do Jota para cliente real vai pelo WhatsApp.
- Segredos a cadastrar: WA_TOKEN, WA_PHONE_ID, WA_APP_SECRET, WA_VERIFY_TOKEN.
- Ainda não feito: modelos de mensagem (para falar depois de 24h), aviso de janela fechando, transcrição de áudio.

## Próximo passo combinado (12/12/2026)
- Depois do WhatsApp conectado e da autorização da Loovi: quando um lead **quente** entrar no Funil (pesquisa de rua,
  link ou anúncio), mandar automaticamente um modelo de mensagem aprovado pela Meta (categoria marketing, ~US$ 0,07),
  com botões "Quero" / "Agora não"; se o cliente responder, o Ari segue a conversa. Mornos e frios: o Jota decide.
- Rever o texto de autorização da pesquisa para citar o assistente virtual.

## Disparo do remarketing (16/12/2026)
- SQL: `supabase/sql/rmk_disparos.sql` (tabela `rmk_disparos`, campos `rmk_*` em `ari_ajustes`, cron `rmk-processar` a cada 10 min).
- Função `whatsapp`: ações `rmk_status`, `rmk_enfileirar`, `rmk_cancelar`, `rmk_pausar`; `processar_fila` (cron, x-segredo).
  Envia o modelo `remarketing_cotacao` (Marketing, pt_BR, {{1}} = primeiro nome; botões rápidos "Quero a cotação" = RMK_SIM,
  "Não quero mais receber" = RMK_NAO). Seg–sáb 9h–19h, lotes de até 10, 4–9 s entre envios. Recheca cada lead na hora de enviar.
- Freio: pausa sozinho se a qualidade do número estiver média/baixa, se o modelo for recusado/pausado, ou por webhook.
  No webhook da Meta, assinar também: `phone_number_quality_update`, `message_template_quality_update`, `message_template_status_update`.
- RMK_NAO: lead vira "Não contatar" e recebe confirmação. RMK_SIM: lead volta para "Novo" com retorno hoje e aviso de quente.
