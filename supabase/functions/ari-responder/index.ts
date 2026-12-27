// Ari: gera a próxima resposta do assistente com o Claude (API da Anthropic).
// Modos (só administrador com código de verificação):
//  - teste: conversa que vive só na tela de teste (nada é gravado além do custo);
//  - modelo "auto": Haiku primeiro; casos difíceis vão para o Sonnet.
//  - conversa: conversa gravada em ari_contatos/ari_mensagens. Cliente simulado: nada sai.
//    Cliente real (etapa 3): chamado pela função whatsapp (cabeçalho x-ari-interno) e a
//    resposta é enviada pelo WhatsApp (API oficial da Meta).
import { createClient } from "npm:@supabase/supabase-js@2";
import { agendamentoAtual, agendar, apagarAgenda, cancelar, conectada, contextoAgenda, FERR_AGENDA, REGRAS_AGENDA, testarAgenda, verHorarios } from "./agenda.ts";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const srv = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MODELOS: Record<string, { entrada: number; saida: number; cacheLe: number; cacheGrava: number }> = {
  // US$ por milhão de tokens (estimativa usada só para mostrar o custo no painel)
  "claude-sonnet-5-5": { entrada: 2, saida: 10, cacheLe: 0.1, cacheGrava: 2.5 },
  "claude-haiku-5-5": { entrada: 0.1, saida: 0.5, cacheLe: 0.01, cacheGrava: 0.125 },
};

const PERDA: Record<string, string> = { preco: "achou caro", outro_seguro: "fechou com outro seguro", sem_interesse: "sem interesse agora", sem_carro: "vendeu o carro ou está sem carro", nao_aceito: "veículo não aceito", outro: "outro motivo" };
const FERRAMENTAS = [
  { name: "buscar_documentos", description: "Busca trechos nos documentos oficiais em uso (contrato Loovi, regras de utilização, condições gerais LTI e outros que o Jota enviou). Use palavras-chave em português.", input_schema: { type: "object", properties: { consulta: { type: "string" } }, required: ["consulta"] } },
  { name: "consultar_veiculo", description: "Verifica se a marca/modelo aparece na lista de Veículos Restritos ou na Tabela de Veículos Diferenciados.", input_schema: { type: "object", properties: { marca: { type: "string" }, modelo: { type: "string" } }, required: ["marca", "modelo"] } },
  { name: "enviar_link_cotacao", description: "Devolve o link oficial de cotação do Jota.", input_schema: { type: "object", properties: {} } },
  { name: "passar_para_jota", description: "Chama o Jota para a conversa. Com motivo pediu_jota ou outro, o Jota é avisado e VOCÊ CONTINUA atendendo até ele assumir. Com assunto_delicado, a conversa fica só com o Jota. Preencha resumo com a intenção, a dúvida exata e o que já foi respondido.", input_schema: { type: "object", properties: { motivo: { type: "string", enum: ["pediu_jota", "assunto_delicado", "outro"], description: "pediu_jota: o cliente quer falar com o Jota. assunto_delicado: reclamação, cliente irritado, cancelamento, sinistro ou emergência (vale mesmo se ele também pediu o Jota). outro: algo que depende do Jota, como desconto, condição comercial ou dúvida que você não sabe responder" }, nome: { type: "string" }, resumo: { type: "string" }, observacoes: { type: "string" }, temperatura: { type: "string", enum: ["quente", "morno", "frio"] } }, required: ["motivo", "resumo"] } },
  { name: "anotar_dados", description: "Anota os dados que o cliente informou (só os que ele disse). Chame sempre que surgir um dado novo.", input_schema: { type: "object", properties: { nome: { type: "string", description: "como o cliente se chama" }, nome_completo: { type: "string" }, veiculo: { type: "string", description: "marca, modelo e ano" }, placa: { type: "string" }, uso: { type: "string", description: "particular, aplicativo, táxi, trabalho..." }, seguro_atual: { type: "string", description: "se tem seguro hoje e quando vence" }, cidade: { type: "string" }, uf: { type: "string" }, cpf: { type: "string" }, email: { type: "string" }, cep: { type: "string" }, numero: { type: "string", description: "número da casa/prédio" }, endereco: { type: "string" }, temperatura: { type: "string", enum: ["quente", "morno", "frio"] } } } },
  { name: "registrar_pergunta", description: "Registra uma dúvida de produto que você não conseguiu responder com segurança, para o Jota responder e ensinar.", input_schema: { type: "object", properties: { pergunta: { type: "string", description: "a pergunta exata do cliente" } }, required: ["pergunta"] } },
  { name: "cliente_pagou", description: "Use quando o cliente disser que pagou ou concluiu a contratação. Avisa o Jota e devolve a mensagem de parabéns. Não use se o pagamento foi recusado, deu erro ou se ele ainda vai pagar (nesses casos, avisar_jota se precisar).", input_schema: { type: "object", properties: { resumo: { type: "string" } }, required: ["resumo"] } },
  { name: "sugerir_perda", description: "Use quando o cliente disser CLARAMENTE que não vai contratar (fechou com outro, achou caro e não quer seguir, vendeu o carro, não tem interesse, veículo não aceito). Sugere ao Jota marcar o lead como perdido; ele decide. NÃO use para dúvida, 'vou pensar', pedido de prazo, silêncio ou 'não' a uma única pergunta.", input_schema: { type: "object", properties: { motivo: { type: "string", enum: ["preco", "outro_seguro", "sem_interesse", "sem_carro", "nao_aceito", "outro"] }, resumo: { type: "string", description: "o que o cliente disse, em uma frase" } }, required: ["motivo", "resumo"] } },
  { name: "avisar_jota", description: "Avisa o Jota (notificação) sem passar a conversa, quando um lead quente tirou uma dúvida que você respondeu.", input_schema: { type: "object", properties: { motivo: { type: "string" }, resumo: { type: "string" } }, required: ["resumo"] } },
  { name: "apagar_dados", description: "Apaga os dados do cliente após ele confirmar com APAGAR.", input_schema: { type: "object", properties: {} } },
];

// Cotação automática (robô no link de vendas + PDF). Só ficam disponíveis com a chave ligada ou em conversa simulada.
const FERR_PROPOSTA = [
  { name: "gerar_proposta", description: "Gera a cotação na Loovi e envia ao cliente a proposta em PDF com as coberturas que ele escolheu. Use só quando já tiver nome completo, e-mail, CPF, placa, uso, CEP e número, e o cliente tiver escolhido as coberturas.", input_schema: { type: "object", properties: { colisao: { type: "boolean", description: "incluir Colisão completa + Terceiros + APP" }, vidros: { type: "boolean", description: "incluir Vidros completos" } }, required: ["colisao", "vidros"] } },
  { name: "enviar_planos", description: "Envia ao cliente a imagem com os 4 planos (Básico, Intermediário, Melhor custo-benefício e Completo) e as coberturas de cada um, com a sua legenda.", input_schema: { type: "object", properties: { legenda: { type: "string", description: "legenda curta da imagem (até ~50 palavras), ligada ao que o cliente contou, com a recomendação" } }, required: ["legenda"] } },
  { name: "enviar_proposta_imagem", description: "Reenvia a última proposta em imagem (as páginas do PDF como fotos). Use só quando o cliente disser que não consegue abrir ou ver o PDF, ou pedir a proposta em imagem.", input_schema: { type: "object", properties: {} } },
  { name: "enviar_link_proposta", description: "Quando o cliente disser que quer contratar/fechar: envia o link oficial da proposta (gerado pelo Jota). Se ainda não existir, avisa o Jota.", input_schema: { type: "object", properties: {} } },
];
// imagem dos planos (pasta public do app) e lista do WhatsApp para a escolha do plano
const PLANOS_IMG = "https://jotaaraujo.vercel.app/planos-loovi.png";
const PLANOS_LISTA = [
  { id: "p_basico", title: "Básico", description: "Roubo, furto, assistência 24h e carro reserva" },
  { id: "p_inter", title: "Intermediário", description: "Básico + vidros" },
  { id: "p_cb", title: "Melhor custo-benefício", description: "Básico + colisão, terceiros e APP" },
  { id: "p_comp", title: "Completo", description: "Tudo, inclusive vidros" },
  { id: "p_duvida", title: "Tenho uma dúvida", description: "Quero entender melhor antes" },
];
// conversa simulada: no lugar do link da Loovi, uma página que explica que é só um exemplo
const LINK_EXEMPLO = "https://jotaaraujo.vercel.app/link-de-exemplo.html";
// quando o cliente diz que pagou: o Ari escreve os parabéns e o sistema envia os passos logo depois, uma vez por conversa (textos aprovados pelo Jota)
// vai como legenda da imagem
const PARABENS_IMG = "https://jotaaraujo.vercel.app/parabens-loovi.png";
const PARABENS = `Parabéns, [nome]! 🎉 O Jota e eu estamos à disposição para qualquer dúvida.`;
const POS_PAGAMENTO = `Para ativar o seu seguro, faltam só 3 passos:
1. Baixe o aplicativo da Loovi
2. Envie os documentos e as fotos do carro
3. Aguarde a aprovação. O seguro só começa a valer depois dela.

Se travar em alguma etapa, me chame por aqui.`;
// vai logo depois do link para contratar, uma vez por conversa (texto aprovado pelo Jota)
const POS_LINK = `Depois do pagamento, você vai receber uma confirmação da Loovi por e-mail, SMS ou WhatsApp, com a orientação para baixar o aplicativo (Android ou iPhone).

Por lá, você envia os documentos e as fotos do veículo para a vistoria.

*Importante:* o seu seguro só fica ativo depois que tudo for aprovado.

Quando concluir o pagamento, me avise por aqui que eu te oriento nos próximos passos.`;
const REGRAS_PROPOSTA = `

COTAÇÃO AUTOMÁTICA
Quem prepara a proposta é você. Nunca diga que o Jota vai fazer, montar ou enviar a cotação ou a proposta, e não passe a conversa para ele só porque os dados chegaram. O Jota assume apenas se o cliente pedir para falar com ele ou se uma ferramenta avisar que a proposta falhou.
1. Depois de conhecer o cliente (seção COTAÇÃO: PRIMEIRO CONHEÇA O CLIENTE), diga que você mesmo prepara a proposta dele aqui no WhatsApp, em PDF, com as coberturas que ele escolher.
2. Apresente os planos chamando enviar_planos (o sistema manda a imagem com os 4 planos), com uma legenda curta ligada ao que ele contou: diga que todos têm a mesma base (roubo e furto, assistência 24h e carro reserva) e que ele soma o que fizer sentido, e recomende o Melhor custo-benefício, salvo se ele disser que vidros pesam para ele (aí o Completo).
Os planos:
- Básico: roubo e furto pela Tabela FIPE, assistência 24h e carro reserva por até 7 dias.
- Intermediário: Básico + Vidros completos (para-brisa, vidros, retrovisores, lanternas e faróis).
- Melhor custo-benefício: Básico + Colisão completa (batidas pela Tabela FIPE) + Danos a terceiros (até R$ 100 mil) + Seguro APP (acidentes com passageiros).
- Completo: Básico + Colisão completa + Terceiros + Seguro APP + Vidros.
3. Na mesma resposta em que chamar enviar_planos, escreva só a pergunta: "Ficou alguma dúvida sobre os planos? Se não, me diz qual você prefere." e termine com a linha LISTA: PLANOS (o sistema transforma essa linha numa lista do WhatsApp com os 4 planos e a opção Tenho uma dúvida). Não repita os planos no texto e não use BOTOES nessa mensagem.
Se ele tiver dúvida, responda pelos documentos (buscar_documentos) e pergunte de novo qual plano ele prefere, terminando de novo com LISTA: PLANOS. Não reenvie a imagem, a não ser que ele peça.
Ao gerar a proposta: Básico = colisao false e vidros false; Intermediário = colisao false e vidros true; Melhor custo-benefício = colisao true e vidros false; Completo = colisao true e vidros true.
4. Com a escolha feita e o plano confirmado, peça os dados com a mensagem da seção DADOS DA PROPOSTA. Se o cliente ainda não tiver dito, pergunte também se o uso é particular ou profissional (aplicativo, táxi, entregas). O telefone é o deste WhatsApp. Anote tudo com anotar_dados.
5. Com todos os dados e a escolha, chame gerar_proposta e diga, em uma frase: "Agradeço, [nome]! Estou montando a sua proposta em PDF e ela chega aqui em instantes."
6. Depois que o PDF chegar (aparece no histórico com os valores), pergunte se ficou alguma dúvida na proposta. Se o cliente perguntar valores, use só os que estão na proposta enviada, exatamente como estão. Antes do PDF, não informe valores. Nunca ofereça desconto nem cupom.
A proposta vai somente no PDF: nunca escreva a proposta por extenso na conversa, com lista de coberturas e valores. Se o cliente perguntar um valor, responda só o valor que ele perguntou.
Se o cliente disser que não consegue abrir ou ver o PDF, chame enviar_proposta_imagem na hora, sem pedir para ele tentar de novo e sem escrever a proposta no texto.
7. Se ele quiser outra combinação, gere uma nova proposta. Quando ele disser que quer contratar, chame enviar_link_proposta. Se ele pedir para falar com o Jota em qualquer momento, chame passar_para_jota.
Detalhes das coberturas, se o cliente perguntar: assistência 24h com reboque de até 400 km, pane, bateria, pneu, chaveiro e falta de combustível; carro reserva conforme a cobertura contratada (não vale para pane nem para simples ida à oficina); passageiros: R$ 10 mil por morte ou invalidez + até R$ 3 mil de despesas hospitalares; franquia da colisão de 5% (veículos leves nacionais), 8% (uso profissional e camionetas) ou 10% (importados).`;

// chave da cotação automática desligada: o Jota prepara a proposta
const REGRAS_SEM_PROPOSTA = `

COTAÇÃO AUTOMÁTICA DESLIGADA (vale mais que as seções QUEM PREPARA A PROPOSTA e DADOS DA PROPOSTA)
No momento você não consegue gerar a proposta. Conheça o cliente, ajude na escolha do plano e colete os dados normalmente, mas diga que é o Jota quem prepara e envia a proposta. Com todos os dados, chame passar_para_jota uma única vez. Se o cliente pedir o link para cotar sozinho, chame enviar_link_cotacao e mande o link sozinho na última linha.`;

async function prepararProposta(cfg: any, e: any) {
  const ct = cfg.contato;
  const { data: k } = await srv.from("ari_cotacao").select("*").eq("contato_id", ct.id).maybeSingle();
  const cpf = k?.cpf_final ? (await srv.rpc("ari_cpf_servico", { p_contato: ct.id })).data : null;
  const numero = k?.numero || (String(k?.endereco || "").match(/(?:n[uú]mero|n[º°o]\.?)\s*(\d{1,6})|,\s*(\d{1,6})\b/i) || []).slice(1).find(Boolean) || "";
  const d: any = { nome_completo: k?.nome_completo, email: k?.email, cpf, placa: k?.placa, uso: k?.uso, cep: k?.cep, numero, telefone: ct.whats || (ct.simulado ? "32900000000" : null) };
  const rot: Record<string, string> = { nome_completo: "nome completo", email: "e-mail", cpf: "CPF", placa: "placa", uso: "uso do carro (particular ou profissional)", cep: "CEP", numero: "número da casa", telefone: "telefone" };
  const faltam = Object.keys(rot).filter((x) => !d[x]);
  if (faltam.length) return { ok: false, texto: "Ainda faltam estes dados para a proposta: " + faltam.map((x) => rot[x]).join(", ") + ". Peça ao cliente e anote com anotar_dados antes de chamar gerar_proposta de novo." };
  const { data: anda } = await srv.from("loovi_cotacoes").select("id").eq("contato_id", ct.id).in("status", ["fila", "rodando"]).gte("criado_em", new Date(Date.now() - 5 * 60e3).toISOString()).limit(1);
  if (anda?.length) return { ok: false, texto: "A proposta já está sendo preparada. Diga ao cliente que ela chega em instantes." };
  const escolha = { colisao: !!e.colisao, vidros: !!e.vidros };
  const { data: q, error } = await srv.from("loovi_cotacoes").insert({ contato_id: ct.id, escolha, entrada: { ...d, ...escolha, nome: ct.nome || "", veiculo: k?.veiculo || "", simular: !!ct.simulado } }).select("id").single();
  if (error || !q) return { ok: false, texto: "Não foi possível pedir a proposta agora. Diga que o Jota vai enviar e chame passar_para_jota com motivo outro." };
  await srv.rpc("loovi_proposta_disparar", { p_id: q.id });
  const plano = escolha.colisao && escolha.vidros ? "Completo" : escolha.colisao ? "Melhor custo-benefício" : escolha.vidros ? "Intermediário" : "Básico";
  return { ok: true, plano, texto: `Proposta (${plano}) sendo preparada. Diga ao cliente, em uma frase, que você está montando a proposta em PDF com as coberturas escolhidas e que ela chega aqui em instantes. Não informe valores.` };
}

// a última proposta em imagem: o app transforma o PDF guardado em uma imagem por página
const IMAGEM_URL = "https://jotaaraujo.vercel.app/api/proposta-imagem";
async function propostaEmImagem(contatoId: string): Promise<{ path: string; url: string }[]> {
  const { data: m } = await srv.from("ari_mensagens").select("extra").eq("contato_id", contatoId).eq("extra->>proposta", "true").order("criado_em", { ascending: false }).limit(1).maybeSingle();
  const pdf = String(m?.extra?.pdf_path || "");
  if (!pdf) return [];
  const st = srv.storage.from("propostas");
  try {
    const { data: s } = await st.createSignedUrl(pdf, 120);
    if (!s?.signedUrl) return [];
    const r = await fetch(IMAGEM_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: s.signedUrl }), signal: AbortSignal.timeout(35000) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d?.imagens?.length) return [];
    const out: { path: string; url: string }[] = [];
    for (const [i, b64] of (d.imagens as string[]).entries()) {
      const path = pdf.replace(/\.pdf$/, "") + `-${i + 1}.jpg`;
      const { error } = await st.upload(path, Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), { contentType: "image/jpeg", upsert: true });
      const { data: u } = await st.createSignedUrl(path, 3600);
      if (error || !u?.signedUrl) return [];
      out.push({ path, url: u.signedUrl });
    }
    return out;
  } catch (_) { return []; }
}

// Modo automático: o Haiku responde primeiro e chama esta ferramenta quando o caso é difícil;
// aí a mesma vez é refeita pelo Sonnet. A mensagem seguinte começa de novo pelo Haiku.
const HAIKU = "claude-haiku-5-5", SONNET = "claude-sonnet-5-5";
const ESCALAR = { name: "pedir_ajuda_sonnet", description: "Use ANTES de responder quando o caso for difícil e você não tiver certeza de que consegue responder bem: dúvida de cobertura que exige combinar regras ou exceções dos documentos (ex.: sinistro específico, terceiros, franquia em situação concreta, uso por aplicativo com detalhes); várias perguntas complexas na mesma mensagem; objeção forte ou cliente desconfiado (golpe, SUSEP, \"seguro não paga\"), irritado ou reclamando; comparação detalhada com o seguro atual dele. NÃO use para cumprimentos, perguntas de descoberta (nome, carro, cidade, uso, seguro atual), envio do link, coleta de dados ou dúvidas simples. Ao chamar, não escreva nada para o cliente.", input_schema: { type: "object", properties: { motivo: { type: "string", description: "em poucas palavras, por que o caso é difícil" } }, required: ["motivo"] } };

const norm = (s: string) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();
const toks = (s: string) => norm(s).split(" ").filter((w) => w.length > 1);

let veiculosCache: { quando: number; r: string[]; f: string[] } | null = null;
async function veiculos() {
  if (veiculosCache && Date.now() - veiculosCache.quando < 5 * 60e3) return veiculosCache;
  const { data } = await srv.from("ari_veiculos").select("tipo, descricao").limit(5000);
  const r = (data || []).filter((x) => x.tipo === "restrito").map((x) => x.descricao);
  const f = (data || []).filter((x) => x.tipo === "diferenciado").map((x) => x.descricao);
  veiculosCache = { quando: Date.now(), r, f };
  return veiculosCache;
}
async function consultarVeiculo(marca: string, modelo: string) {
  const { r, f } = await veiculos();
  const mb = norm(marca).split(" ")[0] || "", mt = toks(modelo);
  const rest = r.filter((x) => { const n = norm(x); return (!mb || n.includes(mb)) && mt.length > 0 && mt.every((w) => n.includes(w)); }).slice(0, 8);
  const dif = f.filter((x) => { const n = norm(x); if (mb && !n.startsWith(mb)) return false; return /todos os modelos/.test(n) || mt.some((w) => w.length > 2 && n.includes(w)); });
  return { restrito: rest.length > 0, modelos_restritos_parecidos: rest, diferenciado: dif.length > 0, linha_tabela_diferenciados: dif };
}

// imagens e PDFs do cliente: baixados da Meta e entregues ao Claude no lugar da marca [[anexo:N]]
const MIME_IMG = ["image/jpeg", "image/png", "image/webp", "image/gif"];
async function baixarMidia(mediaId: string): Promise<any | null> {
  const tk = Deno.env.get("WA_TOKEN");
  if (!tk) return null;
  try {
    const r1 = await fetch(`https://graph.facebook.com/v23.0/${mediaId}`, { headers: { Authorization: `Bearer ${tk}` } });
    const info = await r1.json().catch(() => ({}));
    if (!r1.ok || !info?.url) return null;
    const mime = String(info.mime_type || "").split(";")[0].trim();
    const pdf = mime === "application/pdf";
    if (!pdf && !MIME_IMG.includes(mime)) return null;
    if (Number(info.file_size || 0) > (pdf ? 8 : 5) * 1024 * 1024) return null;
    const r2 = await fetch(info.url, { headers: { Authorization: `Bearer ${tk}` } });
    if (!r2.ok) return null;
    const bytes = new Uint8Array(await r2.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const data = btoa(bin);
    return pdf ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : { type: "image", source: { type: "base64", media_type: mime, data } };
  } catch (_) { return null; }
}
function comAnexos(texto: string, anexos: any[] | undefined) {
  if (!anexos?.length || !texto.includes("[[anexo:")) return texto;
  const blocos: any[] = [];
  for (const parte of texto.split(/(\[\[anexo:\d+\]\])/)) {
    const m = parte.match(/^\[\[anexo:(\d+)\]\]$/);
    if (m && anexos[+m[1]]) blocos.push(anexos[+m[1]]);
    else if (parte.trim()) blocos.push({ type: "text", text: parte });
  }
  return blocos.length ? blocos : texto;
}

// tira o nome do cliente usado como chamamento ("Entendo, Carla. ...") quando ele já apareceu nas últimas respostas do Ari
function semNomeRepetido(texto: string, nome: string | null, anteriores: string[]) {
  const n = String(nome || "").trim().split(/\s+/)[0];
  if (n.length < 2 || !texto) return texto;
  const e = n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!anteriores.some((t) => new RegExp("(^|[^\\p{L}])" + e + "(?![\\p{L}])", "iu").test(t || ""))) return texto;
  return texto
    .replace(new RegExp(",[ ]+" + e + "(?=[ ]*([,.!?;:]|\\n|$))", "giu"), "")
    .replace(new RegExp("(^|\\n|[.!?][ ]+)" + e + ",[ ]+(\\p{L})", "giu"), (_m, a, l) => a + l.toUpperCase());
}

// o Ari não usa palavras com gênero: "Obrigado, Marcos!" vira "Agradeço, Marcos!" (só como agradecimento, nunca "é obrigado a")
function semObrigado(texto: string) {
  return (texto || "").replace(/(^|[\n.!?…,;:][ \t]*)(?:muito[ ]+)?obrigad[oa](?=[ ]*(?:[,.!;:]|\n|$)|[ ]+(?:por|pel[oa]s?)(?![\p{L}]))/giu,
    (m, a) => a + (/^\p{Lu}/u.test(m.slice(a.length)) ? "Agradeço" : "agradeço"));
}

// O horário das mensagens do cliente vem de outro relógio (Meta ou computador do teste). Se uma mensagem
// nova ficar com horário anterior ao da última resposta do Ari, que não a considerou, ela volta para depois da resposta.
function reordenar(crono: any[]) {
  let fim = -1;
  crono.forEach((m, i) => { if (m.autor === "ari" && m.extra?.ate) fim = i; });
  if (fim < 0) return crono;
  const ate = crono.findIndex((m) => m.id === crono[fim].extra.ate);
  if (ate < 0) return crono;
  const tardia = (m: any, i: number) => i > ate && i < fim && m.autor === "cliente";
  return [...crono.slice(0, fim + 1).filter((m, i) => !tardia(m, i)), ...crono.slice(0, fim + 1).filter(tardia), ...crono.slice(fim + 1)];
}

// junta mensagens seguidas do mesmo lado (a API exige alternância)
function alternar(lista: { role: string; content: string }[]) {
  const out: { role: string; content: string }[] = [];
  for (const m of lista) {
    if (!m.content.trim()) continue;
    if (out.length && out[out.length - 1].role === m.role) out[out.length - 1].content += "\n" + m.content;
    else out.push({ ...m });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

// envio pela API oficial do WhatsApp (para = null: marcar como lida / digitando)
async function waEnviar(para: string | null, conteudo: Record<string, unknown>) {
  const tk = Deno.env.get("WA_TOKEN"), ph = Deno.env.get("WA_PHONE_ID");
  if (!tk || !ph) return { erro: "WhatsApp não conectado." };
  try {
    const r = await fetch(`https://graph.facebook.com/v23.0/${ph}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${tk}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...(para ? { recipient_type: "individual", to: para } : {}), ...conteudo }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return { erro: d?.error?.message || `HTTP ${r.status}` };
    return { id: d?.messages?.[0]?.id as string };
  } catch (_) { return { erro: "Falha de conexão com o WhatsApp." }; }
}

// máscara do CPF feita pelo sistema (a IA às vezes erra os dígitos): ***.456.789-**
function cpfValido(c: string) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  for (const n of [9, 10]) {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
    if (((s * 10) % 11) % 10 !== Number(c[n])) return false;
  }
  return true;
}
function mascararCpf(texto: string, conversa: { role: string; content: string }[]) {
  let cpf = "";
  for (const m of conversa) if (m.role === "user") for (const x of m.content.match(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g) || []) { const d = x.replace(/\D/g, ""); if (cpfValido(d)) cpf = d; }
  const masc = cpf.length === 11 ? `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` : "***.***.***-**";
  return texto.replace(/[\d*]{3}\.[\d*]{3}\.[\d*]{3}-[\d*]{2}/g, masc).replace(/\b\d{11}\b/g, (x) => (x === cpf ? masc : x));
}

// assuntos que vão direto para o Sonnet, sem passar pelo Haiku
const DIFICIL = /\b(golpe|susep|confi[aá]vel|n[aã]o paga|processo|procon|reclama|bati|batida|acidente|colis[aã]o|terceir|sinistro|roubad|furtad|perda total|franquia|participa[cç][aã]o obrigat|indeniza|cancel)/i;

// tira a apresentação do Ari do começo da resposta (ela não faz parte da resposta aprovada)
function semApresentacao(t: string) {
  const p = t.split(/\n\s*\n/);
  return p.length > 1 && /assistente virtual/i.test(p[0]) ? p.slice(1).join("\n\n").trim() : t.trim();
}

// na primeira resposta da conversa, o Ari precisa se apresentar como assistente virtual
// (o aviso de dados e do APAGAR vem quando ele pede CPF e endereço)
const APRESENTACAO = "Oi! Aqui é Ari, assistente virtual do Jota Araújo, Executivo Loovi.";
// jaFalou: o Ari já mandou alguma mensagem nesta conversa (mensagem do Jota ou modelo não contam)
function garantirApresentacao(r: any, jaFalou: boolean) {
  if (!r?.texto || jaFalou || /assistente virtual/i.test(r.texto)) return;
  r.texto = [APRESENTACAO, r.texto].join("\n\n");
}

// resposta do Sonnet vira sugestão para o Jota aprovar (não vale até ele aprovar)
async function sugerir(r: any, pergunta: string, contato: string | null, origem: string, quem: string) {
  if (!r?.sonnetAuto || !r.texto || pergunta.includes("[[anexo:") || (r.efeitos || []).some((e: any) => e.tipo === "pergunta")) return;
  await srv.rpc("ari_sugerir", { p_pergunta: pergunta, p_resposta: semApresentacao(r.texto), p_contato: contato, p_origem: origem, p_quem: quem });
}

async function gerarAuto(chave: string, conversa: { role: string; content: string }[], modelo: string, cfg: any, extraSistema = "") {
  if (modelo !== "auto") return await gerar(chave, conversa, modelo, cfg, extraSistema);
  const ultima = conversa[conversa.length - 1]?.content || "";
  let motivo = "", custoHaiku = 0;
  // assunto delicado vai direto ao Sonnet, a não ser que você já tenha aprovado resposta parecida
  const { data: temAprovada } = DIFICIL.test(ultima) ? await srv.rpc("ari_tem_aprovada", { q: ultima }) : { data: false };
  if (DIFICIL.test(ultima) && !temAprovada) motivo = "assunto delicado (cobertura, sinistro ou confiança)";
  else {
    const h: any = await gerar(chave, conversa, HAIKU, cfg, extraSistema, true);
    if (h.erro) return h;
    if (h.escalar) motivo = h.motivo || "caso difícil";
    else if (h.cortada) motivo = "resposta do Haiku ficou incompleta";
    else if (h.buscas >= 2) motivo = "dúvida que exigiu várias consultas aos documentos";
    else return h;
    custoHaiku = h.uso.custo_usd;
  }
  const s: any = await gerar(chave, conversa, SONNET, cfg, extraSistema);
  if (s.erro) return s;
  s.eventos.unshift({ tipo: "escalou", texto: "Respondido pelo Sonnet: " + motivo });
  s.uso.custo_usd += custoHaiku;
  s.sonnetAuto = true;
  return s;
}


// Horário de atendimento por dia da semana (0 = domingo) e dias de folga, editáveis nos Ajustes.
const DIAS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const HOR_PADRAO = [{ a: false, i: "08:00", f: "14:00" }, ...Array(5).fill({ a: true, i: "08:00", f: "19:00" }), { a: true, i: "08:00", f: "14:00" }];
const hTxt = (h: string) => { const [hh, mm] = String(h || "0:0").split(":"); return `${+hh}h${+mm ? mm.padStart(2, "0") : ""}`; };
const minDe = (h: string) => { const [hh, mm] = String(h || "0:0").split(":"); return +hh * 60 + (+mm || 0); };
function agenda(horariosRaw: any, folgasRaw: any) {
  const hor = Array.isArray(horariosRaw) && horariosRaw.length === 7 ? horariosRaw : HOR_PADRAO;
  const folgas = new Map<string, string>((Array.isArray(folgasRaw) ? folgasRaw : []).map((x: any) => [String(x.data), String(x.desc || "")]));
  const partes = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  const hoje = new Date(Date.UTC(+partes.year, +partes.month - 1, +partes.day));
  const agoraMin = +partes.hour * 60 + +partes.minute;
  const dia = (n: number) => { const d = new Date(hoje.getTime() + n * 86400000); return { d, iso: d.toISOString().slice(0, 10), wd: d.getUTCDay() }; };
  const abre = (n: number) => { const x = dia(n); const h = hor[x.wd]; return h?.a && !folgas.has(x.iso) ? h : null; };
  const h0 = abre(0);
  const aberto = !!h0 && agoraMin >= minDe(h0.i) && agoraMin < minDe(h0.f);
  let proximo = "em instantes";
  if (!aberto) {
    if (h0 && agoraMin < minDe(h0.i)) proximo = `hoje, a partir das ${hTxt(h0.i)},`;
    else for (let n = 1; n <= 21; n++) {
      const h = abre(n); if (!h) continue;
      const x = dia(n), dm = `${String(x.d.getUTCDate()).padStart(2, "0")}/${String(x.d.getUTCMonth() + 1).padStart(2, "0")}`;
      proximo = n === 1 ? `amanhã (${DIAS[x.wd]}), a partir das ${hTxt(h.i)},` : `na ${DIAS[x.wd]} (${dm}), a partir das ${hTxt(h.i)},`;
      if (x.wd === 0 || x.wd === 6) proximo = proximo.replace(/^na /, "no ");
      break;
    }
  }
  // resumo legível: agrupa dias seguidos com o mesmo horário (segunda a sábado, depois domingo)
  const ordem = [1, 2, 3, 4, 5, 6, 0], grupos: { ini: number; fim: number; h: any }[] = [];
  for (const wd of ordem) {
    const h = hor[wd], g = grupos[grupos.length - 1], chave = h?.a ? `${h.i}-${h.f}` : "x";
    if (g && (g.h?.a ? `${g.h.i}-${g.h.f}` : "x") === chave) g.fim = wd; else grupos.push({ ini: wd, fim: wd, h });
  }
  const nome = (wd: number) => DIAS[wd].replace("-feira", "");
  const resumo = grupos.map((g) => `${g.ini === g.fim ? nome(g.ini) : `${nome(g.ini)} a ${nome(g.fim)}`}: ${g.h?.a ? `das ${hTxt(g.h.i)} às ${hTxt(g.h.f)}` : "sem atendimento"}`).join("; ");
  const prox = [...folgas.entries()].filter(([d]) => d >= dia(0).iso && d <= dia(21).iso).map(([d, t]) => `${d.slice(8, 10)}/${d.slice(5, 7)}${t ? " (" + t + ")" : ""}`);
  return { aberto, proximo: proximo.replace(/,$/, ""), resumo, folgas: prox };
}

async function gerar(chave: string, conversa: { role: string; content: string }[], modelo: string, cfg: any, extraSistema = "", podeEscalar = false) {
  const preco = MODELOS[modelo];
  const { data: resp } = await srv.from("ari_respostas").select("pergunta, resposta").eq("ativo", true).order("criado_em", { ascending: false }).limit(80);
  const aprovadas = (resp || []).length
    ? "\n\nRESPOSTAS APROVADAS PELO JOTA (valem mais que os documentos; quando a pergunta do cliente for parecida, responda com o conteúdo destas, adaptando só o tom):\n" + resp!.map((x) => `- Pergunta: ${x.pergunta}\n  Resposta: ${x.resposta}`).join("\n")
    : "";
  const agora = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const system = [
    { type: "text", text: (cfg.instrucoes || "") + aprovadas + (cfg.proposta ? REGRAS_PROPOSTA : REGRAS_SEM_PROPOSTA) + (cfg.agenda ? REGRAS_AGENDA : ""), cache_control: { type: "ephemeral" } },
    { type: "text", text: (() => {
      const ag = agenda(cfg.horarios, cfg.folgas);
      return `HORÁRIO DE ATENDIMENTO DO JOTA: ${ag.resumo}.` + (ag.folgas.length ? `\nDias sem atendimento: ${ag.folgas.join(", ")}.` : "") +
        `\nHORA ATUAL (Brasília): ${agora}.\nSITUAÇÃO AGORA: ${ag.aberto ? "o Jota está em horário de atendimento" : "o Jota está fora do horário de atendimento"}.` +
        `\nPRÓXIMO ATENDIMENTO DO JOTA: ${ag.proximo}. Ao dizer quando o Jota vai chamar o cliente, use exatamente esse dia e horário; nunca calcule o dia por conta própria.` +
        (!ag.aberto && cfg.msg_fora ? `\nSó em assunto delicado (a conversa fica com o Jota), fora do horário, avise com esta mensagem (pode adaptar o tom): ${String(cfg.msg_fora).replace(/\{proximo\}/g, ag.proximo)}` : "");
    })() + extraSistema },
  ];
  const msgs: any[] = conversa.map((m) => ({ role: m.role, content: m.role === "user" ? comAnexos(m.content, cfg.anexos) : m.content }));
  const eventos: any[] = [], efeitos: any[] = [];
  const uso = { entrada: 0, cache: 0, cacheGrava: 0, saida: 0 };
  let linkEnviado = false, linkProposta: string | null = null, imagemPlanos: string | null = null, imagensProposta: { path: string; url: string }[] = [], final = "", buscas = 0, cortada = true;
  let posPagamento = false;

  for (let rodada = 0; rodada < 6; rodada++) {
    let r: Response;
    try {
      r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": chave, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: modelo, max_tokens: 2048, system, tools: [...FERRAMENTAS.filter((f) => !cfg.proposta || f.name !== "enviar_link_cotacao"), ...(cfg.proposta ? FERR_PROPOSTA : []), ...(cfg.agenda ? FERR_AGENDA : []), ...(podeEscalar ? [ESCALAR] : [])], messages: msgs }),
      });
    } catch (_) { return { erro: "Não foi possível falar com a IA agora." }; }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return { erro: "A IA recusou o pedido: " + (d?.error?.message || r.status) };
    uso.entrada += d.usage?.input_tokens || 0; uso.cache += d.usage?.cache_read_input_tokens || 0;
    uso.cacheGrava += d.usage?.cache_creation_input_tokens || 0; uso.saida += d.usage?.output_tokens || 0;

    const texto = (d.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n").trim();
    if (texto) final = texto;
    const usos = (d.content || []).filter((b: any) => b.type === "tool_use");
    const esc = usos.find((u: any) => u.name === "pedir_ajuda_sonnet");
    if (esc) {
      const custo = (uso.entrada * preco.entrada + uso.cache * preco.cacheLe + uso.cacheGrava * preco.cacheGrava + uso.saida * preco.saida) / 1e6;
      return { escalar: true, motivo: String(esc.input?.motivo || "").slice(0, 200), uso: { ...uso, custo_usd: custo } };
    }
    // texto vindo só de uma rodada anterior (antes de uma ferramenta) pode ter ficado pela metade
    if (d.stop_reason !== "tool_use" || !usos.length) { cortada = d.stop_reason === "max_tokens" || !final || (!texto && !/([.!?…)"”:]|BOT(?:Õ|O)ES:.*|LISTA:.*|https?:\/\/\S+)\s*$/i.test(final)); break; }

    msgs.push({ role: "assistant", content: d.content });
    const resultados: any[] = [];
    for (const u of usos) {
      let saida: unknown = "ok";
      const e = u.input || {};
      if (u.name === "buscar_documentos") {
        buscas++;
        const { data: t } = await srv.rpc("ari_buscar", { q: String(e.consulta || ""), n: 5 });
        saida = (t || []).length ? t!.map((x: any) => ({ documento: x.documento, secao: x.secao || "", trecho: x.trecho })) : "Nenhum trecho encontrado nos documentos em uso.";
        eventos.push({ tipo: "busca", texto: `“${e.consulta}” · ${(t || []).length} trechos`, detalhe: (t || []).map((x: any) => `[${x.documento}${x.secao ? " · " + x.secao : ""}]\n${String(x.trecho).slice(0, 400)}…`).join("\n\n") });
      } else if (u.name === "consultar_veiculo") {
        saida = await consultarVeiculo(String(e.marca || ""), String(e.modelo || ""));
        const v: any = saida;
        eventos.push({ tipo: "veiculo", texto: `${e.marca} ${e.modelo} · ${v.restrito ? "aparece nos restritos" : "não aparece nos restritos"} · ${v.diferenciado ? "diferenciado" : "não diferenciado"}` });
      } else if (u.name === "enviar_link_cotacao") {
        if (cfg.loovi_link) { saida = { link: cfg.loovi_link }; linkEnviado = true; eventos.push({ tipo: "link", texto: "Link de cotação enviado" }); }
        else { saida = "O link de cotação não está configurado. Ofereça que o Jota faça a cotação."; eventos.push({ tipo: "link", texto: "Link de cotação não configurado" }); }
      } else if (u.name === "gerar_proposta") {
        if (!cfg.contato) saida = "Proposta pedida (na aba de teste o PDF não é gerado). Diga ao cliente que você está montando a proposta em PDF e que ela chega aqui em instantes. Não informe valores.";
        else {
          const pr: any = await prepararProposta(cfg, e);
          saida = pr.texto;
          eventos.push({ tipo: "proposta", texto: pr.ok ? `Pediu a proposta em PDF (${pr.plano})` : "Proposta não pedida: " + pr.texto.slice(0, 120) });
        }
      } else if (u.name === "enviar_planos") {
        imagemPlanos = String(e.legenda || "").trim().slice(0, 900) || "Estes são os planos.";
        saida = "A imagem com os 4 planos vai com a sua legenda, antes do seu texto. Agora escreva só a pergunta (se ficou alguma dúvida e qual plano ele prefere) e termine com a linha LISTA: PLANOS. Não repita os planos no texto.";
        eventos.push({ tipo: "planos", texto: "Enviou a imagem dos planos" });
      } else if (u.name === "enviar_proposta_imagem") {
        if (cfg.contato && !imagensProposta.length) imagensProposta = await propostaEmImagem(cfg.contato.id);
        if (imagensProposta.length) {
          saida = "As imagens da proposta vão logo depois do seu texto. Escreva só uma frase curta dizendo que está enviando a proposta em imagem e pergunte se agora ele consegue ver. Não escreva coberturas nem valores.";
          eventos.push({ tipo: "proposta", texto: "Enviou a proposta em imagem" });
        } else {
          saida = "Não foi possível enviar em imagem agora. Diga ao cliente que o Jota envia a proposta em imagem por aqui. Continue atendendo (não passe a conversa) e não escreva a proposta no texto.";
          efeitos.push({ tipo: "avisar", motivo: "cliente não consegue abrir o PDF", resumo: "Cliente não consegue abrir o PDF da proposta e o envio em imagem falhou: envie a proposta em imagem." });
          eventos.push({ tipo: "avisar", texto: "Proposta em imagem não enviada: Jota avisado" });
        }
      } else if (u.name === "enviar_link_proposta") {
        const crmId = cfg.contato?.crm_id;
        const { data: c } = crmId ? await srv.from("crm").select("proposta_link").eq("id", crmId).maybeSingle() : { data: null };
        const linkCard = c?.proposta_link || (cfg.contato?.simulado && cfg.temProposta ? LINK_EXEMPLO : null);
        if (linkCard) { saida = { link: linkCard, instrucao: "O link vai numa mensagem separada logo depois da sua. Diga em uma frase que é o link oficial da Loovi para contratar. Depois do link, o sistema envia sozinho a explicação do que acontece após o pagamento: não escreva essa parte." }; linkProposta = linkCard; eventos.push({ tipo: "link", texto: "Link da proposta enviado" }); }
        else {
          saida = "O link oficial ainda não está pronto. Diga ao cliente que o Jota envia o link para contratar em instantes. Continue atendendo (não passe a conversa).";
          efeitos.push({ tipo: "avisar", motivo: "cliente quer contratar", resumo: "Cliente quer contratar: gere o link da proposta no Escritório Virtual, cole no card do lead e envie." });
          eventos.push({ tipo: "avisar", texto: "Cliente quer contratar e o link ainda não está no card: Jota avisado" });
        }
      } else if (cfg.agenda && ["ver_horarios", "agendar", "cancelar_agendamento"].includes(u.name)) {
        const a: any = u.name === "ver_horarios" ? await verHorarios(srv, cfg, cfg.contato, e) : u.name === "agendar" ? await agendar(srv, cfg, cfg.contato, e) : await cancelar(srv, cfg, cfg.contato);
        saida = a.texto;
        eventos.push({ tipo: "agenda", texto: a.falhou ? "Agenda não respondeu: " + a.motivo : a.aviso || (u.name === "ver_horarios" && a.ok ? `Consultou a agenda · ${a.n} opções` : a.repetido ? "Horário já estava marcado" : "Agenda: não marcado") });
        if (a.falhou) efeitos.push({ tipo: "avisar", motivo: "a agenda não respondeu", resumo: "Cliente quer agendar e a agenda não respondeu: confirme o horário com ele." });
        if (a.aviso) {
          efeitos.push({ tipo: "agenda", texto: a.aviso });
          // avisa na hora: o compromisso já existe, mesmo que esta resposta seja descartada por chegar outra mensagem
          if (!cfg.contato.simulado) await srv.rpc("notificar", { p_tipo: "ari_quente", p_dados: { contato: cfg.contato.id, texto: `${cfg.contato.nome || "Cliente"}: ${a.aviso}`.slice(0, 180) } });
        }
      } else if (u.name === "passar_para_jota") {
        const ag = agenda(cfg.horarios, cfg.folgas), quando = ag.aberto ? "assim que puder" : ag.proximo;
        if (e.motivo === "assunto_delicado") saida = `A conversa agora fica com o Jota e você não responde mais. Escreva a última mensagem: acolha em uma frase, sem discutir, e diga que o Jota chama por aqui ${quando}. Se for emergência, passe antes os canais oficiais. Não ofereça tirar dúvidas.`;
        else if (cfg.contato?.quer_jota_em) saida = "O Jota foi avisado de novo. Diga isso em uma frase curta, sem repetir a mensagem anterior, e continue atendendo.";
        else if (e.motivo === "outro") saida = `O Jota foi avisado. Diga que ele responde esse ponto por aqui ${quando} e continue atendendo o resto normalmente.`;
        else {
          const msg = ag.aberto
            ? "Sem problemas, [nome]! Já avisei o Jota que você quer falar com ele, e ele te chama por aqui assim que puder.\n\nEnquanto isso, se tiver alguma dúvida, é só me perguntar."
            : `Sem problemas, [nome]! Já avisei o Jota que você quer falar com ele. Ele te chama por aqui ${ag.proximo}.\n\nEnquanto isso, continuo com você. Se surgir alguma dúvida, é só me perguntar.` + (cfg.proposta && !cfg.temProposta ? " Se quiser, também posso adiantar a sua proposta, para vocês já conversarem com os valores em mãos." : "");
          saida = `O Jota foi avisado e você continua atendendo até ele assumir. Escreva esta mensagem, sem mudar o sentido (troque [nome] pelo nome do cliente, se souber). Se o cliente fez uma pergunta junto, responda também:\n${msg}`;
        }
        efeitos.push({ tipo: "passar", ...e });
        eventos.push({ tipo: "passar", texto: (e.motivo === "assunto_delicado" ? "Passou o lead para o Jota" : "Chamou o Jota e continua atendendo") + (e.nome ? ": " + e.nome : ""), detalhe: [e.resumo, e.observacoes].filter(Boolean).join("\n") });
      } else if (u.name === "cliente_pagou") {
        if (cfg.jaParabens || posPagamento) saida = "Os parabéns e os próximos passos já foram enviados nesta conversa. Não repita: responda só ao que o cliente disse.";
        else {
          posPagamento = true;
          efeitos.push({ tipo: "avisar", motivo: "cliente disse que pagou", resumo: e.resumo });
          eventos.push({ tipo: "avisar", texto: "Avisou o Jota: cliente disse que pagou", detalhe: e.resumo || "" });
          saida = `O Jota já foi avisado: não chame avisar_jota por isso. Escreva esta mensagem, sem mudar o texto e mantendo o emoji (troque [nome] pelo nome do cliente, se souber):\n${PARABENS}\n\nEla vai como legenda da imagem de parabéns, que o sistema envia junto. Logo depois, o sistema envia sozinho os passos para ativar o seguro: não escreva os passos. Se o cliente fez uma pergunta junto, responda também. Você não consegue ver o pagamento: não diga que ele foi aprovado nem que o carro já está protegido.`;
        }
      } else if (u.name === "sugerir_perda") {
        efeitos.push({ tipo: "perda", motivo: String(e.motivo || "outro"), resumo: String(e.resumo || "") });
        eventos.push({ tipo: "perda", texto: "Sugeriu marcar como perdido: " + (PERDA[e.motivo] || PERDA.outro), detalhe: e.resumo || "" });
        saida = "Anotado para o Jota. Despeça-se com gentileza em uma ou duas frases, sem insistir nem oferecer desconto, e deixe a porta aberta para quando ele quiser. Não diga que o lead foi marcado como perdido.";
      } else if (u.name === "avisar_jota") {
        efeitos.push({ tipo: "avisar", ...e });
        eventos.push({ tipo: "avisar", texto: "Avisou o Jota: " + (e.motivo || "lead quente"), detalhe: e.resumo || "" });
      } else if (u.name === "anotar_dados") {
        // confere CPF (dígitos verificadores) e CEP (ViaCEP) antes de guardar
        const avisos: string[] = [];
        if (e.cpf) {
          const d = String(e.cpf).replace(/\D/g, "");
          if (!cpfValido(d)) { avisos.push("O CPF informado não é válido (os dígitos não conferem). Não foi anotado. Peça com gentileza para o cliente conferir e mandar de novo, sem acusar."); delete e.cpf; }
        }
        if (e.cep) {
          const d = String(e.cep).replace(/\D/g, "");
          if (d.length !== 8) { avisos.push("O CEP precisa ter 8 dígitos. Não foi anotado. Peça para o cliente conferir."); delete e.cep; }
          else {
            try {
              const v = await (await fetch(`https://viacep.com.br/ws/${d}/json/`, { signal: AbortSignal.timeout(4000) })).json();
              if (v?.erro) { avisos.push("O CEP informado não existe. Não foi anotado. Peça com gentileza para o cliente conferir."); delete e.cep; }
              else avisos.push(`CEP confere: ${[v.logradouro, v.bairro, v.localidade + "/" + v.uf].filter(Boolean).join(", ")}. Se for diferente do que o cliente escreveu, confirme com ele.`);
            } catch (_) { /* ViaCEP fora do ar: anota sem conferir */ }
          }
        }
        if (avisos.length) saida = avisos.join(" ");
        // grava na hora: gerar_proposta pode ser chamada nesta mesma resposta e lê os dados do banco
        if (cfg.contato) {
          const { nome: _n, temperatura: _t, ...dados } = e;
          if (Object.values(dados).some(Boolean)) {
            const { error } = await srv.rpc("ari_salvar_cotacao", { p_contato: cfg.contato.id, p: dados });
            if (error) { console.error("anotar_dados", error.message); saida = "Não foi possível guardar os dados agora. Chame anotar_dados de novo com os mesmos dados."; }
          }
        }
        efeitos.push({ tipo: "dados", ...e });
        const rot: Record<string, string> = { nome: "nome", nome_completo: "nome completo", veiculo: "veículo", placa: "placa", uso: "uso", seguro_atual: "seguro atual", cidade: "cidade", uf: "UF", cpf: "CPF", email: "e-mail", cep: "CEP", numero: "número", endereco: "endereço", temperatura: "temperatura" };
        eventos.push({ tipo: "dados", texto: "Anotou: " + Object.keys(e).filter((k) => e[k] && rot[k]).map((k) => rot[k]).join(", ") });
      } else if (u.name === "registrar_pergunta") {
        efeitos.push({ tipo: "pergunta", pergunta: String(e.pergunta || "").slice(0, 500) });
        eventos.push({ tipo: "pergunta", texto: "Registrou a pergunta para você responder: “" + String(e.pergunta || "").slice(0, 120) + "”" });
      } else if (u.name === "apagar_dados") {
        efeitos.push({ tipo: "apagar" });
        eventos.push({ tipo: "apagar", texto: "Cliente confirmou que quer apagar os dados" });
      } else saida = "Ferramenta desconhecida.";
      resultados.push({ type: "tool_result", tool_use_id: u.id, content: typeof saida === "string" ? saida : JSON.stringify(saida) });
    }
    msgs.push({ role: "user", content: resultados });
  }

  // botões e link saem do texto, como vão sair no WhatsApp
  const mb = final.match(/^\s*BOT(?:Õ|O)ES:\s*(.+)$/mi);
  const botoes = mb ? mb[1].split("|").map((s) => s.trim()).filter(Boolean).slice(0, 3) : [];
  const lista = /^\s*LISTA:\s*PLANOS\s*$/mi.test(final);
  let corpoTxt = final.replace(/^\s*BOT(?:Õ|O)ES:.*$/mi, "").replace(/^\s*LISTA:.*$/mi, "");
  if (cfg.loovi_link) corpoTxt = corpoTxt.split(cfg.loovi_link).join("");
  if (linkProposta) corpoTxt = corpoTxt.split(linkProposta).join("");
  corpoTxt = corpoTxt.trim();
  const custo = (uso.entrada * preco.entrada + uso.cache * preco.cacheLe + uso.cacheGrava * preco.cacheGrava + uso.saida * preco.saida) / 1e6;
  return { texto: corpoTxt, bruto: final, botoes: lista ? [] : botoes, lista, imagem: imagemPlanos, imagensProposta, link: linkProposta || (linkEnviado ? cfg.loovi_link : null), posLink: !!linkProposta, posPagamento, eventos, efeitos, modelo, buscas, cortada, uso: { ...uso, custo_usd: custo } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "método não permitido" }, 405);

  // chamada interna da função whatsapp (servidor para servidor, com a chave de serviço)
  const interno = req.headers.get("x-ari-interno") === Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!interno) {
    const auth = req.headers.get("Authorization") || "";
    const usr = createClient(URL_SB, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false }, global: { headers: { Authorization: auth } } });
    const { data: admin } = await usr.rpc("is_admin");
    if (admin !== true) return json({ erro: "Sem permissão." }, 403);
  }

  const chave = Deno.env.get("ANTHROPIC_API_KEY");
  if (!chave) return json({ erro: "A chave da IA (ANTHROPIC_API_KEY) ainda não foi cadastrada no Supabase.", semChave: true }, 503);

  let corpo: any = {};
  try { corpo = await req.json(); } catch { return json({ erro: "Envio inválido." }, 400); }

  const [{ data: aj }, { data: cf }] = await Promise.all([
    srv.from("ari_ajustes").select("instrucoes, modelo, horarios, folgas, msg_fora, ligado, digitando_s, cotacao_auto, agenda_auto, agenda_google_id, agenda_ocupado_ids").eq("id", 1).single(),
    srv.from("config").select("loovi_link, loovi_link_meta").eq("id", 1).single(),
  ]);
  const cfg: any = { instrucoes: aj?.instrucoes, horarios: aj?.horarios, folgas: aj?.folgas, msg_fora: aj?.msg_fora, agenda_google_id: aj?.agenda_google_id, agenda_ocupado_ids: aj?.agenda_ocupado_ids, loovi_link: cf?.loovi_link_meta || cf?.loovi_link }; // o Ari usa o link das campanhas da Meta
  if (corpo.acao === "agenda_teste") return json(await testarAgenda(cfg));
  if (!cfg.instrucoes) return json({ erro: "As instruções do Ari estão vazias. Preencha em Ajustes." }, 400);
  const valido = (m: string) => m === "auto" || !!MODELOS[m];
  const modelo = valido(corpo.modelo) ? corpo.modelo : (valido(aj?.modelo) ? aj!.modelo : "auto");

  /* ---------- conversa de teste (só na tela) ---------- */
  if (!corpo.contato_id) {
    if (interno) return json({ erro: "Conversa inválida." }, 400);
    const conversa = Array.isArray(corpo.mensagens) ? corpo.mensagens.slice(-40) : [];
    if (!conversa.length || conversa.some((m: any) => !["user", "assistant"].includes(m?.role) || typeof m?.content !== "string" || m.content.length > 4000) || conversa[conversa.length - 1].role !== "user")
      return json({ erro: "Conversa inválida." }, 400);
    cfg.proposta = !!aj?.cotacao_auto; // a aba de teste segue as mesmas regras dos clientes reais
    const r: any = await gerarAuto(chave, conversa, modelo, cfg);
    if (r.erro) return json(r, 502);
    garantirApresentacao(r, conversa.some((m: any) => m.role === "assistant"));
    r.texto = semObrigado(mascararCpf(r.texto || "", conversa));
    r.bruto = semObrigado(r.bruto || "");
    if (r.imagem) r.imagem = semObrigado(r.imagem);
    r.planos = r.lista ? PLANOS_LISTA : null;
    r.imagemUrl = r.imagem ? PLANOS_IMG : null;
    await sugerir(r, conversa[conversa.length - 1].content, null, "teste", "Teste no painel");
    await srv.from("ari_uso").insert({ origem: "teste", modelo: r.modelo, tokens_entrada: r.uso.entrada + r.uso.cacheGrava, tokens_cache: r.uso.cache, tokens_saida: r.uso.saida, custo_usd: r.uso.custo_usd.toFixed(5) });
    for (const ef of r.efeitos) if (ef.tipo === "pergunta" && ef.pergunta) await srv.from("ari_perguntas").insert({ pergunta: ef.pergunta, quem: "Teste no painel", origem: "teste" });
    delete r.efeitos; delete r.sonnetAuto;
    return json(r);
  }

  /* ---------- conversa gravada ---------- */
  const { data: ct } = await srv.from("ari_contatos").select("*").eq("id", String(corpo.contato_id)).maybeSingle();
  if (!ct) return json({ erro: "Conversa não encontrada." }, 404);
  const real = !ct.simulado;
  if (real && !aj?.ligado) return json({ ok: true, pulou: "desligado" });
  if (ct.estado !== "ativo") return json({ ok: true, pulou: ct.estado });

  const { data: hist } = await srv.from("ari_mensagens").select("id, autor, tipo, texto, extra, criado_em, wa_msg_id").eq("contato_id", ct.id).order("criado_em", { ascending: false }).limit(60);
  const crono = reordenar((hist || []).reverse());
  const vistas = new Set(crono.map((m: any) => m.id));
  const ultimaVista = [...crono].reverse().find((m: any) => m.autor === "cliente")?.id || null;
  // cliente real escreveu de novo enquanto o Ari pensava? A mensagem nova já vai gerar uma resposta que considera tudo
  const chegouOutra = async () => {
    const { data } = await srv.from("ari_mensagens").select("id").eq("contato_id", ct.id).eq("autor", "cliente").order("criado_em", { ascending: false }).limit(5);
    return (data || []).some((m: any) => !vistas.has(m.id));
  };
  // o Ari vê só as imagens/PDFs mais recentes (até 3, entre as últimas 12 mensagens), para não pagar de novo por imagens antigas
  const anexos: any[] = [];
  const recentes = new Set<any>();
  for (const m of [...crono].reverse().slice(0, 12)) if (m.autor === "cliente" && m.tipo !== "audio" && m.extra?.media_id && recentes.size < 3) recentes.add(m);
  const marca = new Map<any, string>();
  for (const m of recentes) {
    const bloco = real ? await baixarMidia(m.extra.media_id) : null;
    if (bloco) { marca.set(m, `[[anexo:${anexos.length}]]`); anexos.push(bloco); } else marca.set(m, "");
  }
  cfg.anexos = anexos;
  // cotação automática: chave ligada (clientes reais) ou conversa simulada (teste antes de ligar)
  cfg.proposta = !!(aj?.cotacao_auto || ct.simulado);
  cfg.jaParabens = crono.some((m: any) => m.extra?.pos_pagamento);
  cfg.temProposta = crono.some((m: any) => m.extra?.proposta);
  cfg.contato = { quer_jota_em: ct.quer_jota_em, id: ct.id, simulado: !!ct.simulado, nome: ct.nome, whats: ct.whats, crm_id: ct.crm_id };
  // agenda: chave ligada e Google conectado (clientes reais) ou conversa simulada
  cfg.agenda = !!(ct.simulado || (aj?.agenda_auto && conectada(cfg)));
  const lista = crono.filter((m) => m.autor !== "sistema").map((m) => {
    if (m.autor === "cliente") {
      if (m.tipo === "audio") {
        if (m.extra?.transcricao) return { role: "user", content: "[Áudio transcrito] " + m.extra.transcricao };
        return { role: "user", content: "[O cliente mandou um áudio que não deu para transcrever. Peça com gentileza para ele escrever ou mandar o áudio de novo.]" };
      }
      if (m.extra?.media_id) {
        const oque = m.tipo === "imagem" ? "uma imagem" : "um documento";
        const leg = m.extra.legenda ? ` com a legenda: "${m.extra.legenda}"` : "";
        if (marca.get(m)) return { role: "user", content: `[O cliente mandou ${oque}${leg}:]\n${marca.get(m)}` };
        if (recentes.has(m)) return { role: "user", content: `[O cliente mandou ${oque}${leg}, mas não deu para abrir (formato não suportado ou arquivo grande). Peça com gentileza para mandar um print ou escrever a informação.]` };
        return { role: "user", content: `[O cliente mandou ${oque}${leg} antes nesta conversa. Use o que você já respondeu sobre ela.]` };
      }
      if (m.tipo === "audio") return { role: "user", content: "[O cliente mandou um áudio, que você não consegue ouvir. Peça com gentileza para ele escrever.]" };
      if (m.tipo === "imagem" || (m.tipo === "outro" && /^(📄|🎬)/.test(m.texto || ""))) return { role: "user", content: `[O cliente mandou um arquivo (${m.texto}), que você não consegue ver. Se for importante, diga que o Jota vai olhar.]` };
      return { role: "user", content: m.texto || "" };
    }
    if (m.autor === "jota") return { role: "assistant", content: "[Mensagem do Jota, escrita por ele] " + (m.texto || "") };
    if (m.extra?.img_path) return { role: "assistant", content: "[Você enviou a proposta em imagem: " + (m.texto || "") + "]" };
    if (m.extra?.imagem === PARABENS_IMG) return { role: "assistant", content: "[Você enviou a imagem de parabéns, com a legenda:] " + (m.texto || "") };
    if (m.extra?.imagem) return { role: "assistant", content: "[Você enviou a imagem dos 4 planos, com a legenda:] " + (m.texto || "") };
    const bt = m.extra?.lista ? "\nLISTA: PLANOS" : m.extra?.botoes?.length ? "\nBOTOES: " + m.extra.botoes.join(" | ") : "";
    return { role: "assistant", content: (m.texto || "") + bt };
  });
  const conversa = alternar(lista);
  if (!conversa.length || conversa[conversa.length - 1].role !== "user") return json({ ok: true, nada: true });

  // cliente real: marca como lida e mostra "digitando…" enquanto o Ari pensa
  const ultCli = [...(hist || [])].reverse().find((m: any) => m.autor === "cliente" && m.wa_msg_id); // hist já está em ordem cronológica
  if (real && ultCli) await waEnviar(null, { status: "read", message_id: ultCli.wa_msg_id, typing_indicator: { type: "text" } });
  const ariJaFalou = (hist || []).some((m: any) => m.autor === "ari");
  const doJota = (hist || []).some((m: any) => m.autor === "jota");
  const extra = (ct.nome ? `\nNome do contato no WhatsApp: ${ct.nome}.` : "") +
    (doJota ? "\nAs mensagens marcadas como do Jota foram escritas ou enviadas por ele (inclusive modelos com botões). Continue a partir delas, sem repetir o que ele já disse. Se o cliente pedir algo que só o Jota pode fazer, como enviar os valores de uma cotação já pronta, diga que o Jota envia e chame passar_para_jota com motivo outro." : "") +
    (ct.quer_jota_em ? "\nO JOTA JÁ FOI AVISADO de que este cliente quer falar com ele, mas ainda não assumiu. Continue tirando as dúvidas, sem insistir na venda. Não repita que o Jota vai chamar, a não ser que o cliente pergunte. Se ele pedir o Jota de novo, chame passar_para_jota outra vez. Se virar reclamação, irritação, cancelamento ou sinistro, chame passar_para_jota com motivo assunto_delicado." : "") +
    (!ariJaFalou && doJota ? "\nEsta é a sua primeira mensagem nesta conversa: apresente-se como assistente virtual do Jota." : "");
  const r: any = await gerarAuto(chave, conversa, modelo, cfg, extra + (cfg.agenda ? contextoAgenda(await agendamentoAtual(srv, cfg, ct)) : ""));
  if (r.erro) return json(r, 502);
  const descartar = async () => {
    await srv.from("ari_uso").insert({ origem: "whatsapp", contato_id: ct.id, modelo: r.modelo, tokens_entrada: r.uso.entrada + r.uso.cacheGrava, tokens_cache: r.uso.cache, tokens_saida: r.uso.saida, custo_usd: r.uso.custo_usd.toFixed(5) });
    return json({ ok: true, pulou: "chegou outra mensagem" });
  };
  if (real && await chegouOutra()) return await descartar();
  garantirApresentacao(r, ariJaFalou);
  const ultimasAri = crono.filter((m: any) => m.autor === "ari").slice(-5).map((m: any) => m.texto || "");
  r.texto = semObrigado(semNomeRepetido(mascararCpf(r.texto || "", conversa), ct.nome, ultimasAri));
  if (r.imagem) r.imagem = semObrigado(semNomeRepetido(r.imagem, ct.nome, ultimasAri));
  await sugerir(r, conversa[conversa.length - 1].content, ct.id, ct.simulado ? "teste" : "conversa", ct.nome || "Cliente");

  // grava as respostas na ordem em que o cliente veria
  const base = Date.now();
  const linhas: any[] = [];
  const add = (o: any) => linhas.push({ contato_id: ct.id, criado_em: new Date(base + linhas.length * 10).toISOString(), ...o });
  if (r.imagem) add({ direcao: "out", autor: "ari", tipo: "imagem", texto: r.imagem, status: "simulada", extra: { imagem: PLANOS_IMG } });
  if (r.texto) add({ direcao: "out", autor: "ari", tipo: r.posPagamento ? "imagem" : "texto", texto: r.texto, status: "simulada", extra: { ...(r.posPagamento ? { imagem: PARABENS_IMG } : {}), botoes: r.botoes, ...(r.lista ? { lista: PLANOS_LISTA } : {}), eventos: r.eventos, modelo: r.modelo, custo_usd: r.uso.custo_usd } });
  else if (r.eventos.length) add({ direcao: "int", autor: "sistema", tipo: "outro", texto: "O Ari consultou: " + r.eventos.map((e: any) => e.texto).join(" · "), status: "interna", extra: { eventos: r.eventos } });
  (r.imagensProposta || []).forEach((x: any, i: number, t: any[]) => add({ direcao: "out", autor: "ari", tipo: "imagem", texto: `Proposta, página ${i + 1} de ${t.length}`, status: "simulada", extra: { img_path: x.path } }));
  if (r.link) add({ direcao: "out", autor: "ari", tipo: "texto", texto: r.link, status: "simulada", extra: { link: true } });
  if (r.link === LINK_EXEMPLO) add({ direcao: "int", autor: "sistema", tipo: "outro", texto: "Link de exemplo. Na conexão real, vai o link da Loovi com as coberturas escolhidas.", status: "interna" });
  if (r.posLink && !crono.some((m: any) => m.extra?.pos_link)) add({ direcao: "out", autor: "ari", tipo: "texto", texto: POS_LINK, status: "simulada", extra: { pos_link: true } });
  if (r.posPagamento) add({ direcao: "out", autor: "ari", tipo: "texto", texto: POS_PAGAMENTO, status: "simulada", extra: { pos_pagamento: true } });

  if (real) {
    // o Jota pode ter assumido enquanto o Ari pensava
    const { data: agoraCt } = await srv.from("ari_contatos").select("estado").eq("id", ct.id).single();
    if (agoraCt?.estado !== "ativo") return json({ ok: true, pulou: agoraCt?.estado });
    const espera = Math.max(0, Math.min(10, aj?.digitando_s ?? 0)) * 1000;
    if (espera) await new Promise((ok) => setTimeout(ok, espera));
    if (await chegouOutra()) return await descartar();
    for (const l of linhas) {
      if (l.direcao !== "out") continue;
      // o link não saiu: a explicação sobre o pagamento também não vai
      if (l.extra?.pos_link && linhas.some((x) => x.extra?.link && x.status === "erro")) { l.status = "erro"; l.erro = "Não enviada: o link para contratar não saiu."; delete l.extra.pos_link; continue; }
      const bt = l.extra?.botoes || [];
      const conteudo = l.extra?.img_path
        ? { type: "image", image: { link: r.imagensProposta.find((x: any) => x.path === l.extra.img_path)?.url, caption: l.texto } }
        : l.extra?.imagem
        ? { type: "image", image: { link: l.extra.imagem, caption: String(l.texto || "").slice(0, 1024) } }
        : l.extra?.lista
        ? { type: "interactive", interactive: { type: "list", body: { text: String(l.texto).slice(0, 1024) }, action: { button: "Escolher plano", sections: [{ title: "Planos", rows: l.extra.lista }] } } }
        : bt.length
        ? { type: "interactive", interactive: { type: "button", body: { text: String(l.texto).slice(0, 1024) }, action: { buttons: bt.map((t: string, i: number) => ({ type: "reply", reply: { id: "b" + i, title: t.slice(0, 20) } })) } } }
        : { type: "text", text: { body: l.texto, preview_url: !!l.extra?.link } };
      let env = await waEnviar(ct.wa_id, conteudo);
      // a imagem de parabéns não saiu: manda só o texto
      if (env.erro && l.extra?.imagem === PARABENS_IMG) { delete l.extra.imagem; l.tipo = "texto"; env = await waEnviar(ct.wa_id, { type: "text", text: { body: l.texto } }); }
      if (env.erro) { l.status = "erro"; l.erro = env.erro.slice(0, 300); }
      else { l.status = "enviada"; l.wa_msg_id = env.id; }
    }
  }

  // guarda até qual mensagem do cliente esta resposta considerou (ver reordenar)
  if (ultimaVista) for (const l of linhas) if (l.autor === "ari") l.extra = { ...(l.extra || {}), ate: ultimaVista };

  const muda: any = { ultima_msg_em: new Date(base + linhas.length * 10).toISOString(), atualizado_em: new Date().toISOString() };
  for (const ef of r.efeitos) {
    if (ef.tipo === "dados") {
      const { nome, temperatura } = ef; // os outros dados já foram gravados quando o Ari anotou
      if (nome && !ct.nome && !muda.nome) muda.nome = String(nome).slice(0, 80);
      if (["quente", "morno", "frio"].includes(temperatura)) muda.temperatura = temperatura;
      continue;
    }
    if (ef.tipo === "perda") {
      const { data: ok, error } = real ? await srv.rpc("ari_sugerir_perda", { p_contato: ct.id, p_motivo: ef.motivo, p_obs: ef.resumo }) : { data: true, error: null };
      if (error) console.error("sugerir_perda", error.message);
      if (ok) add({ direcao: "int", autor: "sistema", tipo: "outro", texto: `O Ari sugere marcar como perdido: ${PERDA[ef.motivo] || PERDA.outro}. ` + (real ? "Confirme no card do lead." : "Na conexão real, você confirmaria no card do lead."), status: "interna" });
      continue;
    }
    if (ef.tipo === "agenda") {
      add({ direcao: "int", autor: "sistema", tipo: "outro", texto: ef.texto + (real ? "." : conectada(cfg) ? ". Teste: aparece na agenda com [TESTE] e não ocupa o horário." : ". Exemplo: o Google ainda não está conectado."), status: "interna" });
      continue;
    }
    if (ef.tipo === "pergunta") {
      if (ef.pergunta) await srv.from("ari_perguntas").insert({ contato_id: ct.id, quem: muda.nome || ct.nome || "Cliente", pergunta: ef.pergunta, origem: ct.simulado ? "teste" : "conversa" });
      if (real && ef.pergunta) await srv.rpc("notificar", { p_tipo: "ari_pergunta", p_dados: { contato: ct.id, texto: `${muda.nome || ct.nome || "Cliente"} perguntou: ${String(ef.pergunta).slice(0, 120)}` } });
      continue;
    }
    if (real && ef.tipo === "passar") {
      if (["quente", "morno", "frio"].includes(ef.temperatura)) muda.temperatura = ef.temperatura;
      const fica = ef.motivo !== "assunto_delicado"; // o Ari continua até o Jota assumir
      if (fica) muda.quer_jota_em = new Date().toISOString(); else muda.estado = "passado";
      if (ef.resumo) muda.resumo = String(ef.resumo).slice(0, 1000); if (ef.nome && !ct.nome) muda.nome = String(ef.nome).slice(0, 80);
      await srv.from("ari_contatos").update({ nome: muda.nome || ct.nome, resumo: muda.resumo ?? ct.resumo }).eq("id", ct.id);
      const { data: lid } = await srv.rpc("ari_criar_lead", { p_contato: ct.id, p_resumo: ef.resumo || "", p_temp: muda.temperatura || ct.temperatura || "" });
      add({ direcao: "int", autor: "sistema", tipo: "outro", texto: (fica ? (ef.motivo === "outro" ? "O Ari precisa de você nesta conversa" : "O cliente quer falar com você") + ". O Ari continua atendendo até você assumir" : "O Ari passou a conversa para você") + (ef.observacoes ? " (" + ef.observacoes + ")" : "") + (lid ? ". O lead está no Funil." : "."), status: "interna" });
      await srv.rpc("notificar", { p_tipo: "ari_lead", p_dados: { contato: ct.id, texto: `${muda.nome || ct.nome || "Cliente"}: ${String(ef.resumo || "quer falar com você").slice(0, 140)}` } });
      continue;
    }
    if (real && ef.tipo === "avisar") {
      if (ef.resumo) muda.resumo = String(ef.resumo).slice(0, 1000);
      add({ direcao: "int", autor: "sistema", tipo: "outro", texto: "O Ari te avisou: " + (ef.motivo || "lead quente") + ".", status: "interna" });
      await srv.rpc("notificar", { p_tipo: "ari_quente", p_dados: { contato: ct.id, texto: `${muda.nome || ct.nome || "Cliente"}: ${String(ef.resumo || ef.motivo || "lead quente").slice(0, 140)}` } });
      continue;
    }
    if (real && ef.tipo === "apagar") { muda.apagar = true; continue; }
    if (ef.tipo === "passar") {
      if (["quente", "morno", "frio"].includes(ef.temperatura)) muda.temperatura = ef.temperatura;
      const fica = ef.motivo !== "assunto_delicado";
      if (fica) muda.quer_jota_em = new Date().toISOString(); else muda.estado = "passado";
      if (ef.resumo) muda.resumo = String(ef.resumo).slice(0, 1000); if (ef.nome && !ct.nome) muda.nome = String(ef.nome).slice(0, 80);
      add({ direcao: "int", autor: "sistema", tipo: "outro", texto: (fica ? (ef.motivo === "outro" ? "O Ari precisa de você nesta conversa" : "O cliente quer falar com você") + ". O Ari continua atendendo até você assumir" : "O Ari passou a conversa para você") + (ef.observacoes ? " (" + ef.observacoes + ")" : "") + ". Na conexão real, o lead entraria no Funil e você receberia uma notificação.", status: "interna" });
    } else if (ef.tipo === "avisar") {
      if (ef.resumo) muda.resumo = String(ef.resumo).slice(0, 1000);
      add({ direcao: "int", autor: "sistema", tipo: "outro", texto: "O Ari te avisou: " + (ef.motivo || "lead quente") + ". Na conexão real, chegaria uma notificação no seu celular.", status: "interna" });
    } else if (ef.tipo === "apagar") {
      muda.estado = "encerrado";
      add({ direcao: "int", autor: "sistema", tipo: "outro", texto: "O cliente pediu para apagar os dados. Na conexão real, o contato e as mensagens seriam apagados e a Loovi avisada.", status: "interna" });
    }
  }
  if (muda.apagar) {
    // LGPD: depois de enviar a despedida, apaga conversa e dados e não volta a chamar
    delete muda.apagar;
    if (!await apagarAgenda(srv, cfg, ct.id)) await srv.rpc("notificar", { p_tipo: "ari_quente", p_dados: { contato: ct.id, texto: "Um cliente pediu para apagar os dados e o compromisso não saiu do Google. Apague na agenda Atendimentos Ari." } });
    await srv.from("ari_mensagens").delete().eq("contato_id", ct.id);
    await srv.from("ari_cotacao").delete().eq("contato_id", ct.id);
    // o lead que nasceu desta conversa também sai do funil (venda fechada fica: é registro do contrato)
    if (real && ct.crm_id) {
      const { error } = await srv.from("crm").delete().eq("id", ct.crm_id).eq("origem", "ari").neq("status", "fechado");
      if (error) console.error("apagar lead", error.message);
    }
    Object.assign(muda, { estado: "encerrado", nao_contatar: true, nome: null, resumo: null, temperatura: null });
    linhas.length = 0;
    add({ direcao: "int", autor: "sistema", tipo: "outro", texto: "O cliente pediu para apagar os dados. A conversa e os dados da cotação foram apagados.", status: "interna" });
  }
  if (linhas.length) await srv.from("ari_mensagens").insert(linhas);
  await srv.from("ari_contatos").update(muda).eq("id", ct.id);
  await srv.from("ari_uso").insert({ origem: real ? "whatsapp" : "teste", contato_id: ct.id, modelo: r.modelo, tokens_entrada: r.uso.entrada + r.uso.cacheGrava, tokens_cache: r.uso.cache, tokens_saida: r.uso.saida, custo_usd: r.uso.custo_usd.toFixed(5) });
  return json({ ok: true, estado: muda.estado || ct.estado, uso: r.uso });
});
