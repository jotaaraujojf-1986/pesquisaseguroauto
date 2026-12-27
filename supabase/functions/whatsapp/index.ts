// WhatsApp (API oficial da Meta, Cloud API) para o Ari – etapa 3.
//  - GET: verificação do webhook pela Meta (hub.verify_token = WA_VERIFY_TOKEN).
//  - POST da Meta (com X-Hub-Signature-256): mensagens recebidas e status das enviadas.
//  - POST do painel (administrador logado): { acao: "enviar", contato_id, texto, link? } envia como Jota.
//    Modelos: { acao: "modelos_status" | "modelos_cadastrar" | "modelo_enviar" (modelo, vars, contato_id | crm_id | entrevista_id) }.
//    Remarketing: { acao: "rmk_status" | "rmk_enfileirar" (crm_ids) | "rmk_cancelar" | "rmk_pausar" (pausar: bool) }.
//  - POST do banco (pg_cron, x-segredo = notif_segredo): { acao: "processar_fila" } envia um lote do remarketing;
//    { acao: "proposta", id } chama o robô de cotação, envia o PDF ao cliente e põe o lead no Funil.
// Segredos: WA_TOKEN, WA_PHONE_ID, WA_APP_SECRET, WA_VERIFY_TOKEN.
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const srv = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const GRAPH = "https://graph.facebook.com/v23.0";
const env = (k: string) => Deno.env.get(k) || "";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const dorme = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function assinaturaOk(corpo: string, assinatura: string) {
  const segredo = env("WA_APP_SECRET");
  if (!segredo || !assinatura.startsWith("sha256=")) return false;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(corpo)));
  const hex = Array.from(sig).map((b) => b.toString(16).padStart(2, "0")).join("");
  const esperado = assinatura.slice(7);
  if (hex.length !== esperado.length) return false;
  let dif = 0;
  for (let i = 0; i < hex.length; i++) dif |= hex.charCodeAt(i) ^ esperado.charCodeAt(i);
  return dif === 0;
}

async function waEnviar(para: string, conteudo: Record<string, unknown>) {
  if (!env("WA_TOKEN") || !env("WA_PHONE_ID")) return { erro: "WhatsApp não conectado (faltam WA_TOKEN e WA_PHONE_ID)." };
  try {
    const r = await fetch(`${GRAPH}/${env("WA_PHONE_ID")}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env("WA_TOKEN")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: para, ...conteudo }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return { erro: d?.error?.message || `HTTP ${r.status}`, codigo: d?.error?.code };
    return { id: d?.messages?.[0]?.id as string, waId: d?.contacts?.[0]?.wa_id as string | undefined };
  } catch (_) { return { erro: "Falha de conexão com o WhatsApp." }; }
}

// número da Meta (5532999819954) -> padrão do app (32999819954)
async function normalizar(waId: string) {
  const d = waId.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  const { data } = await srv.rpc("normalizar_whats", { t: d });
  return (typeof data === "string" && data) || d;
}

const STATUS: Record<string, string> = { sent: "enviada", delivered: "entregue", read: "lida", failed: "erro" };

function conteudoMsg(m: any): { tipo: string; texto: string } {
  if (m.type === "text") return { tipo: "texto", texto: String(m.text?.body || "") };
  if (m.type === "interactive") return { tipo: "botao", texto: String(m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "") };
  if (m.type === "button") return { tipo: "botao", texto: String(m.button?.text || "") };
  if (m.type === "audio") return { tipo: "audio", texto: "🎤 Áudio" };
  if (m.type === "image") return { tipo: "imagem", texto: "📷 Imagem" + (m.image?.caption ? ": " + m.image.caption : "") };
  if (m.type === "document") return { tipo: "outro", texto: "📄 Documento" + (m.document?.filename ? ": " + m.document.filename : "") };
  if (m.type === "video") return { tipo: "outro", texto: "🎬 Vídeo" + (m.video?.caption ? ": " + m.video.caption : "") };
  if (m.type === "sticker") return { tipo: "outro", texto: "Figurinha" };
  if (m.type === "location") return { tipo: "outro", texto: "📍 Localização" };
  if (m.type === "reaction") return { tipo: "outro", texto: "Reagiu com " + (m.reaction?.emoji || "") };
  return { tipo: "outro", texto: "Mensagem que o app não mostra (" + m.type + ")" };
}

// preço de tabela da OpenAI, em US$ (estimativa para o painel; conferido em 27/12/2026)
const POR_MINUTO: Record<string, number> = { "gpt-4o-mini-transcribe": 0.003, "whisper-1": 0.006, "gpt-transcribe": 0.0045 };
// duração do áudio do WhatsApp (ogg/opus): posição final gravada na última página, a 48 mil por segundo
function segundosOgg(b: Uint8Array): number {
  for (let i = b.length - 14; i >= 0; i--) {
    if (b[i] === 0x4f && b[i + 1] === 0x67 && b[i + 2] === 0x67 && b[i + 3] === 0x53) {
      const s = Number(new DataView(b.buffer, b.byteOffset + i + 6, 8).getBigInt64(0, true)) / 48000;
      return s > 0 && s < 36000 ? s : 0;
    }
  }
  return 0;
}
function gastoAudio(modelo: string, uso: any, bytes: Uint8Array) {
  // sem a duração no arquivo: usa a que a OpenAI devolveu ou calcula pelo tamanho (cerca de 2 KB por segundo)
  const segundos = segundosOgg(bytes) || Number(uso?.seconds || 0) || bytes.length / 2000;
  const t = uso?.input_token_details;
  const custo = modelo === "gpt-4o-mini-transcribe" && t?.audio_tokens != null
    ? (t.audio_tokens * 3 + (t.text_tokens || 0) * 1.25 + (uso.output_tokens || 0) * 5) / 1e6
    : (segundos / 60) * (POR_MINUTO[modelo] ?? 0.006);
  return { segundos, custo };
}

// áudio do cliente -> texto (OpenAI). Guarda a transcrição na própria mensagem e o gasto em ari_uso.
async function transcrever(msgId: string, mediaId: string, contatoId: string) {
  const chave = env("OPENAI_API_KEY");
  if (!chave || !conectado()) return;
  try {
    const r1 = await fetch(`${GRAPH}/${mediaId}`, { headers: { Authorization: `Bearer ${env("WA_TOKEN")}` } });
    const info = await r1.json().catch(() => ({}));
    if (!r1.ok || !info?.url || Number(info.file_size || 0) > 24 * 1024 * 1024) throw new Error("não deu para baixar o áudio");
    const r2 = await fetch(info.url, { headers: { Authorization: `Bearer ${env("WA_TOKEN")}` } });
    if (!r2.ok) throw new Error("não deu para baixar o áudio");
    const mime = String(info.mime_type || "audio/ogg").split(";")[0].trim();
    const ext = mime.includes("mpeg") ? "mp3" : mime.includes("mp4") || mime.includes("aac") ? "m4a" : mime.includes("amr") ? "amr" : "ogg";
    const bytes = new Uint8Array(await r2.arrayBuffer());
    const audio = new Blob([bytes], { type: mime });
    let texto = "", erro = "";
    // a OpenAI desliga os dois primeiros em 26/02/2027; o gpt-transcribe fica de reserva para o áudio não parar
    for (const modelo of [env("OPENAI_TRANSCRICAO_MODELO") || "gpt-4o-mini-transcribe", "whisper-1", "gpt-transcribe"]) {
      const f = new FormData();
      f.append("file", audio, `audio.${ext}`);
      f.append("model", modelo);
      if (modelo !== "gpt-transcribe") f.append("language", "pt"); // o modelo novo não aceita este campo
      f.append("response_format", "json");
      const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${chave}` }, body: f });
      const d = await r.json().catch(() => ({}));
      if (r.ok) {
        texto = String(d.text || "").trim(); erro = "";
        const g = gastoAudio(modelo, d.usage, bytes);
        const { error } = await srv.from("ari_uso").insert({ origem: "whatsapp", contato_id: contatoId, modelo, tokens_entrada: Number(d.usage?.input_tokens || 0), tokens_cache: 0, tokens_saida: Number(d.usage?.output_tokens || 0), custo_usd: g.custo.toFixed(5), segundos: g.segundos.toFixed(1) });
        if (error) console.error("gasto do áudio", error.message);
        break;
      }
      erro = d?.error?.message || `HTTP ${r.status}`;
      if (r.status === 401 || r.status === 429) break; // chave inválida ou sem crédito: não adianta outro modelo
    }
    if (erro) throw new Error(erro);
    const { data: msg } = await srv.from("ari_mensagens").select("extra").eq("id", msgId).single();
    await srv.from("ari_mensagens").update({ texto: ("🎤 " + (texto || "(áudio sem fala)")).slice(0, 4000), extra: { ...(msg?.extra || {}), transcricao: texto || "(áudio sem fala)" } }).eq("id", msgId);
  } catch (e) {
    console.error("transcrever", String(e));
    const { data: msg } = await srv.from("ari_mensagens").select("extra").eq("id", msgId).single();
    await srv.from("ari_mensagens").update({ extra: { ...(msg?.extra || {}), transcricao_erro: String((e as Error)?.message || e).slice(0, 200) } }).eq("id", msgId);
  }
}

async function chamarAri(contatoId: string, msgId: string) {
  const { data: aj } = await srv.from("ari_ajustes").select("espera_s").eq("id", 1).single();
  await dorme(Math.max(2, Math.min(20, aj?.espera_s ?? 6)) * 1000);
  // só responde se esta ainda for a última mensagem do cliente (junta mensagens seguidas)
  const { data: ult } = await srv.from("ari_mensagens").select("id").eq("contato_id", contatoId).eq("autor", "cliente").order("criado_em", { ascending: false }).limit(1).maybeSingle();
  if (ult?.id !== msgId) return;
  await fetch(`${URL_SB}/functions/v1/ari-responder`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-ari-interno": env("SUPABASE_SERVICE_ROLE_KEY") },
    body: JSON.stringify({ contato_id: contatoId }),
  }).catch((e) => console.error("ari-responder", e));
}

async function receber(valor: any) {
  for (const s of valor?.statuses || []) {
    const st = STATUS[s.status];
    if (!st || !s.id) continue;
    const muda: any = { status: st };
    if (st === "erro") muda.erro = String(s.errors?.[0]?.title || s.errors?.[0]?.message || "Falha no envio").slice(0, 300);
    await srv.from("ari_mensagens").update(muda).eq("wa_msg_id", s.id).neq("status", "lida");
    // disparos do remarketing: só avança (enviada -> entregue -> lida); erro registra o motivo
    const ordem = ["enviada", "entregue", "lida"];
    if (st === "erro") {
      const cod = Number(s.errors?.[0]?.code || 0);
      await srv.from("rmk_disparos").update({ status: "erro", erro: cod === 131049 ? "A Meta segurou a mensagem para não cansar a pessoa (limite de marketing por pessoa). Tente daqui a alguns dias." : muda.erro }).eq("wa_msg_id", s.id).in("status", ordem);
    } else await srv.from("rmk_disparos").update({ status: st }).eq("wa_msg_id", s.id).in("status", ordem.slice(0, ordem.indexOf(st)));
  }
  const nomes: Record<string, string> = {};
  for (const c of valor?.contacts || []) if (c.wa_id) nomes[c.wa_id] = c.profile?.name || "";
  const tarefas: Promise<unknown>[] = [];
  for (const m of valor?.messages || []) {
    const waId = String(m.from || "");
    if (!waId || !m.id) continue;
    const agora = new Date().toISOString();
    const janela = new Date(Date.now() + 24 * 3600e3).toISOString();
    let { data: ct } = await srv.from("ari_contatos").select("*").eq("wa_id", waId).maybeSingle();
    if (!ct) {
      const { data: porNum } = await srv.from("ari_contatos").select("*").eq("whats", await normalizar(waId)).eq("simulado", false).maybeSingle();
      if (porNum) { await srv.from("ari_contatos").update({ wa_id: waId }).eq("id", porNum.id); ct = { ...porNum, wa_id: waId }; }
    }
    let novo = false;
    if (!ct) {
      const { data, error } = await srv.from("ari_contatos").insert({
        wa_id: waId, whats: await normalizar(waId), nome: (nomes[waId] || "").slice(0, 80) || null, estado: "ativo", simulado: false,
        consentimento_em: agora, janela_ate: janela, ultima_msg_em: agora, criado_em: agora, atualizado_em: agora,
      }).select().single();
      if (error) { console.error("contato", error.message); continue; }
      ct = data; novo = true;
    }
    const { tipo, texto } = conteudoMsg(m);
    // imagem ou documento: guarda o id da mídia na Meta para o Ari poder ver
    const midia = m.type === "image" ? m.image : m.type === "document" ? m.document : m.type === "audio" ? m.audio : null;
    const extra = midia?.id ? { media_id: String(midia.id), mime: String(midia.mime_type || ""), legenda: String(midia.caption || "").slice(0, 500) } : null;
    const { data: msg, error: e2 } = await srv.from("ari_mensagens").insert({
      contato_id: ct.id, wa_msg_id: m.id, direcao: "in", autor: "cliente", tipo, texto: texto.slice(0, 4000), status: "recebida", extra,
      criado_em: m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : agora,
    }).select("id").single();
    if (e2) { if (!/duplicate|unique/i.test(e2.message)) console.error("mensagem", e2.message); continue; } // a Meta reenvia: ignora repetida
    const muda: any = { janela_ate: janela, ultima_msg_em: agora, atualizado_em: agora, lida_em: null, nao_contatar: false };
    if (!ct.nome && nomes[waId]) muda.nome = nomes[waId].slice(0, 80);
    let estado = ct.estado;
    if (estado === "encerrado") {
      estado = "ativo"; muda.estado = "ativo";
      await srv.from("ari_mensagens").insert({ contato_id: ct.id, direcao: "int", autor: "sistema", tipo: "outro", texto: "O cliente voltou a escrever. A conversa foi reaberta com o Ari.", status: "interna", criado_em: new Date(Date.now() + 5).toISOString() });
    }
    await srv.from("ari_contatos").update(muda).eq("id", ct.id);

    const rmk = await respostaRmk({ ...ct, ...muda }, m);
    const nome = muda.nome || ct.nome || "Cliente";
    if (rmk === "saiu") { await srv.rpc("notificar", { p_tipo: "ari_resposta", p_dados: { contato: ct.id, texto: `${nome} pediu para não receber mais mensagens (remarketing).`, novo } }); continue; }
    if (rmk === "sim") await srv.rpc("notificar", { p_tipo: "ari_quente", p_dados: { contato: ct.id, texto: `${nome} respondeu o remarketing: quer a cotação!` } });
    const { data: aj } = await srv.from("ari_ajustes").select("ligado").eq("id", 1).single();
    const ari = estado === "ativo" && aj?.ligado;
    if (tipo === "audio" && extra?.media_id) {
      // transcreve antes de o Ari responder (em segundo plano, a Meta já recebe o ok)
      tarefas.push((async () => {
        await transcrever(msg.id, extra.media_id, ct.id);
        if (ari) await chamarAri(ct.id, msg.id);
        else {
          const { data: t } = await srv.from("ari_mensagens").select("texto").eq("id", msg.id).single();
          await srv.rpc("notificar", { p_tipo: "ari_resposta", p_dados: { contato: ct.id, texto: `${nome}: ${String(t?.texto || texto).slice(0, 120)}`, novo } });
        }
      })());
    } else if (ari) tarefas.push(chamarAri(ct.id, msg.id));
    else await srv.rpc("notificar", { p_tipo: "ari_resposta", p_dados: { contato: ct.id, texto: `${nome}: ${texto.slice(0, 120)}`, novo } });
  }
  return tarefas;
}

/* ================= Remarketing (disparo com modelo aprovado) ================= */
const RMK_DIAS = 30;
const SP_HORA = () => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hour12: false }).format(new Date()));
const SP_DIA = () => new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short" }).format(new Date());
const conectado = () => !!(env("WA_TOKEN") && env("WA_PHONE_ID"));
const hojeBR = () => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "2-digit" }).format(new Date());
const hojeISO = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const AUTORIZADAS = ["ari", "anuncio_meta", "link"];

async function pausarRmk(motivo: string) {
  const { data: aj } = await srv.from("ari_ajustes").select("rmk_pausado").eq("id", 1).single();
  if (aj?.rmk_pausado) return;
  await srv.from("ari_ajustes").update({ rmk_pausado: true, rmk_pausa_motivo: motivo.slice(0, 300) }).eq("id", 1);
  await srv.rpc("notificar", { p_tipo: "ari_resposta", p_dados: { texto: "Disparo de remarketing pausado: " + motivo.slice(0, 120) } });
}

async function qualidadeNumero(): Promise<string> {
  try {
    const r = await fetch(`${GRAPH}/${env("WA_PHONE_ID")}?fields=quality_rating`, { headers: { Authorization: `Bearer ${env("WA_TOKEN")}` } });
    const d = await r.json().catch(() => ({}));
    return String(d?.quality_rating || "").toUpperCase();
  } catch (_) { return ""; }
}

/* ================= Modelos de mensagem (aprovados pela Meta) ================= */
// {{1}} = primeiro nome; {{2}} = veículo. "auto" = só o disparo automático usa.
const MODELOS_WA = [
  { nome: "remarketing_cotacao", titulo: "Remarketing (automático)", cat: "MARKETING", auto: true, vars: ["nome"], ex: ["Maria"],
    texto: "Oi, {{1}}! Aqui é o Jota Araújo, Executivo Loovi. Há um tempo você conversou comigo sobre o seguro do seu carro. Ainda faz sentido receber uma cotação? É rápido e sem compromisso.",
    botoes: ["Quero a cotação", "Não quero mais receber"] },
  { nome: "retomar_conversa", titulo: "Retomar conversa", cat: "MARKETING", vars: ["nome"], ex: ["Maria"],
    texto: "Oi, {{1}}! Aqui é o Jota Araújo, Executivo Loovi. Passando para saber se ficou alguma dúvida sobre o seguro do seu carro. Posso te ajudar em algo?" },
  { nome: "cotacao_pronta", titulo: "Cotação pronta", cat: "UTILITY", vars: ["nome", "veiculo"], ex: ["Maria", "HB20 2023"],
    texto: "Oi, {{1}}! A cotação do seguro do seu {{2}} está pronta. Posso te enviar os valores por aqui?", botoes: ["Pode enviar", "Agora não"] },
  { nome: "lembrete_retorno", titulo: "Lembrete de retorno", cat: "UTILITY", vars: ["nome"], ex: ["Maria"],
    texto: "Oi, {{1}}! Aqui é o Jota Araújo, Executivo Loovi. Combinamos de conversar hoje sobre o seguro do seu carro. Podemos continuar?", botoes: ["Sim, vamos", "Outro dia"] },
  { nome: "pos_pesquisa", titulo: "Depois da pesquisa", cat: "MARKETING", vars: ["nome"], ex: ["Maria"],
    texto: "Oi, {{1}}! Aqui é o Jota Araújo, Executivo Loovi. Obrigado por responder nossa pesquisa sobre seguro auto. Como combinado, posso preparar uma cotação para o seu carro. Antes, ficou alguma dúvida que eu possa esclarecer?" },
  { nome: "contato_salvo", titulo: "Contato salvo", cat: "MARKETING", vars: ["nome"], ex: ["Maria"],
    texto: "Oi, {{1}}! Aqui é o Jota Araújo, Executivo Loovi. Salvei seu contato, como você pediu. Antes de preparar sua cotação, ficou alguma dúvida que eu possa esclarecer?" },
];
const preencher = (t: string, v: string[]) => t.replace(/\{\{(\d)\}\}/g, (_, n) => v[Number(n) - 1] || "");
const graph = async (caminho: string, metodo = "GET", corpo?: unknown) => {
  const r = await fetch(`${GRAPH}/${caminho}`, { method: metodo, headers: { Authorization: `Bearer ${env("WA_TOKEN")}`, "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok, d };
};
// conta do WhatsApp (WABA) do número do Ari: WA_WABA_ID ou descoberta pela permissão do token
let wabaCache = "";
async function wabaId() {
  if (env("WA_WABA_ID")) return env("WA_WABA_ID");
  if (wabaCache) return wabaCache;
  const { data: aj } = await srv.from("ari_ajustes").select("wa_waba_id").eq("id", 1).single();
  if (aj?.wa_waba_id) { wabaCache = String(aj.wa_waba_id).trim(); return wabaCache; }
  const tk = env("WA_TOKEN");
  const { d } = await graph(`debug_token?input_token=${encodeURIComponent(tk)}`);
  if (!d?.data?.granular_scopes) console.error("debug_token", JSON.stringify(d).slice(0, 500));
  const alvos = new Set<string>();
  for (const s of d?.data?.granular_scopes || []) if (/whatsapp_business/.test(s.scope)) for (const t of s.target_ids || []) alvos.add(String(t));
  for (const w of alvos) {
    const { ok, d: nums } = await graph(`${w}/phone_numbers?fields=id`);
    if (ok && (nums?.data || []).some((n: any) => String(n.id) === env("WA_PHONE_ID"))) { wabaCache = w; return w; }
  }
  return "";
}
async function modelosStatus() {
  const w = await wabaId();
  if (!w) return { erro: "Não encontrei a conta do WhatsApp do Ari na Meta. Informe o ID da conta do WhatsApp Business (WABA) para o Claude cadastrar." };
  const { ok, d } = await graph(`${w}/message_templates?fields=name,status,category,language,rejected_reason&limit=200`);
  if (!ok) return { erro: d?.error?.message || "A Meta não respondeu." };
  const lista = (d?.data || []) as any[];
  return { modelos: MODELOS_WA.map((m) => { const x = lista.find((t) => t.name === m.nome && t.language === "pt_BR");
    return { nome: m.nome, titulo: m.titulo, auto: !!m.auto, vars: m.vars, texto: m.texto, botoes: m.botoes || [], status: x ? String(x.status) : "", categoria: x ? String(x.category) : m.cat, motivo: x && x.rejected_reason && x.rejected_reason !== "NONE" ? String(x.rejected_reason) : "" }; }) };
}
async function modelosCadastrar() {
  const st: any = await modelosStatus();
  if (st.erro) return st;
  const w = await wabaId(), feitos: string[] = [], erros: string[] = [];
  for (const m of MODELOS_WA) {
    if (st.modelos.find((x: any) => x.nome === m.nome)?.status) continue;
    const components: any[] = [{ type: "BODY", text: m.texto, example: { body_text: [m.ex] } }];
    if (m.botoes) components.push({ type: "BUTTONS", buttons: m.botoes.map((t) => ({ type: "QUICK_REPLY", text: t })) });
    const { ok, d } = await graph(`${w}/message_templates`, "POST", { name: m.nome, language: "pt_BR", category: m.cat, components });
    if (ok) feitos.push(m.titulo); else erros.push(`${m.titulo}: ${d?.error?.error_user_msg || d?.error?.message || "recusado"}`);
  }
  return { ok: true, feitos, erros };
}
async function modeloEnviar(b: any) {
  const m = MODELOS_WA.find((x) => x.nome === String(b.modelo || "") && !x.auto);
  if (!m) return { erro: "Modelo inválido." };
  const vars = (Array.isArray(b.vars) ? b.vars : []).map((v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 60));
  if (vars.length < m.vars.length || vars.slice(0, m.vars.length).some((v: string) => !v)) return { erro: "Preencha os campos do modelo." };
  let ct: any = null, crm: any = null, para = "";
  if (b.contato_id) {
    const { data } = await srv.from("ari_contatos").select("*").eq("id", String(b.contato_id)).maybeSingle();
    ct = data; if (!ct || ct.simulado) return { erro: "Conversa não encontrada." };
    if (ct.nao_contatar) return { erro: "Este cliente pediu para não ser contatado." };
    para = ct.wa_id;
    if (ct.crm_id) [crm] = await crmComPesquisa([ct.crm_id]);
  } else {
    let id = String(b.crm_id || "");
    if (!id && b.entrevista_id) { const { data } = await srv.from("crm").select("id").eq("entrevista_id", String(b.entrevista_id)).maybeSingle(); id = data?.id || ""; }
    if (id) [crm] = await crmComPesquisa([id]);
    if (!crm || crm.excluido) return { erro: "Lead não encontrado." };
    if (crm.nao_contatar) return { erro: "Este lead pediu para não ser contatado." };
    if (!crm.whats) return { erro: "Este lead está sem WhatsApp." };
    para = "55" + String(crm.whats).replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  }
  const r: any = await waEnviar(para, { type: "template", template: { name: m.nome, language: { code: "pt_BR" },
    components: [{ type: "body", parameters: vars.slice(0, m.vars.length).map((t: string) => ({ type: "text", text: t })) }] } });
  if (r.erro) return { erro: /template|132001|132000/i.test(String(r.erro) + r.codigo) ? "A Meta ainda não aprovou este modelo ou recusou o envio: " + r.erro : "O WhatsApp recusou: " + r.erro };
  const agora = new Date().toISOString(), texto = preencher(m.texto, vars) + (m.botoes ? "\n[Botões: " + m.botoes.join(" | ") + "]" : "");
  if (!ct) {
    const waId = r.waId || para;
    let { data } = await srv.from("ari_contatos").select("*").eq("wa_id", waId).maybeSingle();
    if (!data) ({ data } = await srv.from("ari_contatos").select("*").eq("whats", await normalizar(para)).eq("simulado", false).maybeSingle());
    if (!data) ({ data } = await srv.from("ari_contatos").insert({ wa_id: waId, whats: await normalizar(para), nome: crm?.nome || null, estado: "ativo", simulado: false, crm_id: crm?.id || null, ultima_msg_em: agora, criado_em: agora, atualizado_em: agora }).select("*").single());
    ct = data;
  }
  if (ct) {
    await srv.from("ari_mensagens").insert({ contato_id: ct.id, wa_msg_id: r.id, direcao: "out", autor: "jota", tipo: "texto", texto, status: "enviada", criado_em: agora, extra: { modelo: m.nome } });
    // quando o cliente responder, o Ari conduz a conversa
    await srv.from("ari_contatos").update({ estado: "ativo", crm_id: ct.crm_id || crm?.id || null, ultima_msg_em: agora, lida_em: agora, atualizado_em: agora }).eq("id", ct.id);
  }
  if (crm) {
    const notas = [...(Array.isArray(crm.notas) ? crm.notas : []), { quando: hojeBR(), txt: `Modelo "${m.titulo}" enviado pelo WhatsApp do Ari.` }];
    await srv.from("crm").update({ notas, atualizado_em: agora }).eq("id", crm.id);
  }
  return { ok: true, contato_id: ct?.id || null };
}

// Envio automático do modelo "Depois da pesquisa" (chave em Ari > Ajustes), só no horário de atendimento do Jota
const HOR_PADRAO = [{ a: false, i: "08:00", f: "14:00" }, ...Array(5).fill({ a: true, i: "08:00", f: "19:00" }), { a: true, i: "08:00", f: "14:00" }];
function abertoAgora(horariosRaw: any, folgasRaw: any) {
  const hor = Array.isArray(horariosRaw) && horariosRaw.length === 7 ? horariosRaw : HOR_PADRAO;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const iso = `${p.year}-${p.month}-${p.day}`;
  if ((Array.isArray(folgasRaw) ? folgasRaw : []).some((x: any) => String(x.data) === iso)) return false;
  const h = hor[new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay()];
  const min = +p.hour * 60 + +p.minute, m = (t: string) => { const [a, b] = String(t || "0:0").split(":"); return +a * 60 + (+b || 0); };
  return !!h?.a && min >= m(h.i) && min < m(h.f);
}
async function notaCrm(id: string, txt: string, extra: Record<string, unknown> = {}) {
  const { data: c } = await srv.from("crm").select("notas").eq("id", id).single();
  const notas = [...(Array.isArray(c?.notas) ? c.notas : []), { quando: hojeBR(), txt }];
  await srv.from("crm").update({ notas, ...extra }).eq("id", id);
}
async function autoPesquisa() {
  if (!conectado()) return { enviados: 0 };
  const { data: aj } = await srv.from("ari_ajustes").select("auto_pesquisa, horarios, folgas").eq("id", 1).single();
  if (!aj?.auto_pesquisa) return { enviados: 0, motivo: "desligado" };
  if (!abertoAgora(aj.horarios, aj.folgas)) return { enviados: 0, motivo: "fora do horário de atendimento" };
  const { data: pend } = await srv.rpc("auto_pesquisa_pendentes", { p_limite: 10 });
  let enviados = 0;
  for (const p of (pend || []) as any[]) {
    const agora = new Date().toISOString();
    const [c] = await crmComPesquisa([p.crm_id]);
    const primeiro = String(p.nome || c?.nome || "").trim().split(/\s+/)[0] || "";
    if (!c?.whats || !primeiro) { await notaCrm(p.crm_id, "Envio automático depois da pesquisa não feito: falta nome ou WhatsApp.", { auto_pesquisa_em: agora }); continue; }
    // já está conversando com o Ari (ou com o Jota pelo número do Ari): não manda
    const { data: ja } = await srv.from("ari_contatos").select("id, ultima_msg_em").eq("whats", c.whats).eq("simulado", false).maybeSingle();
    if (ja?.ultima_msg_em && Date.now() - new Date(ja.ultima_msg_em).getTime() < 30 * 86400e3) { await notaCrm(p.crm_id, "Envio automático depois da pesquisa não feito: a pessoa já conversa pelo WhatsApp do Ari.", { auto_pesquisa_em: agora }); continue; }
    const r: any = await modeloEnviar({ modelo: "pos_pesquisa", vars: [primeiro], crm_id: p.crm_id });
    if (r.erro && /aprovou|template/i.test(r.erro)) break; // modelo ainda não aprovado: tenta de novo na próxima rodada
    if (r.erro) await notaCrm(p.crm_id, "Envio automático depois da pesquisa falhou: " + String(r.erro).slice(0, 150), { auto_pesquisa_em: agora });
    else { await srv.from("crm").update({ auto_pesquisa_em: agora }).eq("id", p.crm_id); enviados++; }
    await dorme(3000);
  }
  return { enviados };
}

/* ================= Proposta em PDF (robô de cotação no Vercel) ================= */
const ROBO_URL = "https://jotaaraujo.vercel.app/api/loovi-cotacao";
const brl = (v: number) => "R$ " + Number(v || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
async function processarProposta(id: string) {
  const { data: q } = await srv.from("loovi_cotacoes").select("id, contato_id, status").eq("id", id).maybeSingle();
  if (!q || q.status !== "fila") return { ok: false, motivo: "já processada" };
  const { data: ct } = await srv.from("ari_contatos").select("*").eq("id", q.contato_id).maybeSingle();
  if (!ct) return { ok: false, motivo: "conversa não encontrada" };
  const { data: seg } = await srv.rpc("segredos_push");
  // o telefone no PDF é o do próprio Ari (o número desta conversa)
  let telAri = "";
  try {
    const tk = Deno.env.get("WA_TOKEN"), ph = Deno.env.get("WA_PHONE_ID");
    if (tk && ph) telAri = String((await (await fetch(`https://graph.facebook.com/v23.0/${ph}?fields=display_phone_number`, { headers: { Authorization: `Bearer ${tk}` }, signal: AbortSignal.timeout(8000) })).json())?.display_phone_number || "");
  } catch (_) { /* sem o número, o PDF orienta a responder nesta conversa */ }
  let r: any = {};
  try {
    const resp = await fetch(ROBO_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, segredo: seg?.notif_segredo, tel: telAri }), signal: AbortSignal.timeout(115000) });
    r = await resp.json().catch(() => ({ erro: `HTTP ${resp.status}` }));
  } catch (_) { r = { erro: "o robô de cotação não respondeu a tempo" }; }
  const nome = ct.nome || "Cliente", agora = new Date().toISOString();
  const gravar = async (linha: Record<string, unknown>) => srv.from("ari_mensagens").insert({ contato_id: ct.id, criado_em: new Date().toISOString(), ...linha });
  if (!r.ok || !r.pdf) {
    await srv.from("loovi_cotacoes").update({ status: "erro", erro: String(r.erro || "falha").slice(0, 500), entrada: null, atualizado_em: agora }).eq("id", id);
    const txt = "Tive um problema para gerar a sua proposta agora. O Jota vai preparar e te enviar em instantes.";
    if (ct.simulado) await gravar({ direcao: "out", autor: "ari", tipo: "texto", texto: txt, status: "simulada" });
    else { const env: any = await waEnviar(ct.wa_id, { type: "text", text: { body: txt } }); await gravar({ direcao: "out", autor: "ari", tipo: "texto", texto: txt, status: env.erro ? "erro" : "enviada", wa_msg_id: env.id || null }); }
    await gravar({ direcao: "int", autor: "sistema", tipo: "outro", texto: "A proposta automática falhou: " + String(r.erro || "erro desconhecido").slice(0, 200) + ". Faça pelo Escritório Virtual.", status: "interna" });
    await srv.rpc("notificar", { p_tipo: "ari_quente", p_dados: { contato: ct.id, texto: `${nome}: não consegui gerar a proposta. Faça pelo Escritório Virtual.` } });
    return { ok: false, erro: r.erro };
  }
  const bytes = Uint8Array.from(atob(r.pdf), (c) => c.charCodeAt(0));
  const path = `${ct.id}/${id}.pdf`;
  await srv.storage.from("propostas").upload(path, bytes, { contentType: "application/pdf", upsert: true });
  await srv.from("loovi_cotacoes").update({ pdf_path: path }).eq("id", id);
  const c = r.calculo, v = r.valores, plano = r.plano;
  const resumo = `Proposta em PDF enviada ao cliente: plano ${plano}, mensalidade ${brl(c.mensal)}, ativação ${brl(v.ativacao)} (cobrada uma vez), primeiro pagamento ${brl(c.primeiro)}. Valores de cada parte: base ${brl(v.base)}, colisão + terceiros + APP ${brl(v.colisao)}, vidros ${brl(v.vidros)}.`;
  const legenda = "Aqui está a sua proposta, com as coberturas que você escolheu. Se tiver qualquer dúvida, é só me chamar por aqui.";
  let status = "simulada", waMsg: string | null = null, erroEnv: string | null = null;
  if (!ct.simulado) {
    const fd = new FormData();
    fd.append("messaging_product", "whatsapp"); fd.append("type", "application/pdf");
    fd.append("file", new Blob([bytes], { type: "application/pdf" }), "Proposta.pdf");
    const up = await fetch(`${GRAPH}/${env("WA_PHONE_ID")}/media`, { method: "POST", headers: { Authorization: `Bearer ${env("WA_TOKEN")}` }, body: fd });
    const ud = await up.json().catch(() => ({}));
    if (!up.ok || !ud?.id) erroEnv = ud?.error?.message || "não foi possível subir o PDF";
    else {
      const primeiro = String(nome).trim().split(/\s+/)[0];
      const env: any = await waEnviar(ct.wa_id, { type: "document", document: { id: ud.id, filename: `Proposta Loovi - ${primeiro}.pdf`, caption: legenda } });
      if (env.erro) erroEnv = env.erro; else { status = "enviada"; waMsg = env.id; }
    }
  }
  await gravar({ direcao: "out", autor: "ari", tipo: "outro", texto: `${legenda}\n[${resumo}]`, status: erroEnv ? "erro" : status, erro: erroEnv, wa_msg_id: waMsg, extra: { proposta: true, pdf_path: path, cotacao_id: id, valores: v, calculo: c, plano } });
  await srv.from("ari_contatos").update({ ultima_msg_em: agora, atualizado_em: agora }).eq("id", ct.id);
  if (ct.simulado) {
    await gravar({ direcao: "int", autor: "sistema", tipo: "outro", texto: `Proposta gerada (${plano}, ${brl(c.mensal)}/mês). Na conexão real, o PDF iria pelo WhatsApp, o lead entraria no Funil com o link para contratar.`, status: "interna" });
    return { ok: true };
  }
  if (erroEnv) {
    await gravar({ direcao: "int", autor: "sistema", tipo: "outro", texto: "O PDF foi gerado, mas o WhatsApp recusou o envio: " + erroEnv.slice(0, 200), status: "interna" });
    await srv.rpc("notificar", { p_tipo: "ari_quente", p_dados: { contato: ct.id, texto: `${nome}: o PDF da proposta não foi enviado (${erroEnv.slice(0, 60)}).` } });
    return { ok: false, erro: erroEnv };
  }
  const { data: lid } = await srv.rpc("ari_criar_lead", { p_contato: ct.id, p_resumo: resumo, p_temp: "quente" });
  // link para contratar já com as coberturas (o robô confere os valores); sem ele, o Jota gera no Escritório Virtual
  const linkOk = typeof r.checkout === "string" && /^https:\/\/loovi\.com\.br\/checkout\/[\w.-]+$/.test(r.checkout) ? r.checkout : null;
  let noCard = false;
  if (lid) {
    // sempre troca o link anterior: ele é de outra proposta
    const { error } = await srv.from("crm").update({ proposta_link: linkOk }).eq("id", String(lid));
    noCard = !!linkOk && !error;
    await notaCrm(String(lid), `Ari enviou a proposta em PDF: ${plano}, ${brl(c.mensal)}/mês, ativação ${brl(v.ativacao)}. ` + (noCard ? "O link para contratar já está no card." : 'Gere o link no Escritório Virtual e cole em "Link da proposta".'), { atualizado_em: agora });
  }
  const falta = r.checkout_erro ? ` (o link automático não saiu: ${String(r.checkout_erro).slice(0, 120)})` : "";
  await gravar({ direcao: "int", autor: "sistema", tipo: "outro", texto: `Proposta enviada (${plano}, ${brl(c.mensal)}/mês). ${noCard ? "O lead está no Funil e o link para contratar já está no card. O Ari envia quando o cliente quiser fechar." : `O lead está no Funil: gere o link no Escritório Virtual e cole no card do lead${falta}. O Ari continua atendendo.`}`, status: "interna" });
  await srv.rpc("notificar", { p_tipo: "ari_quente", p_dados: { contato: ct.id, texto: `${nome}: proposta enviada (${plano}, ${brl(c.mensal)}/mês). ${noCard ? "O link para contratar já está no card." : "Gere o link no Escritório Virtual."}` } });
  return { ok: true };
}

// lead pode receber? perdido, sem "não contatar", com autorização e respeitando 30 dias
function rmkElegivel(c: any) {
  if (!c || c.status !== "perdido" || c.nao_contatar || c.excluido || !c.whats) return "não está mais como perdido, pediu para não ser contatado ou está sem WhatsApp";
  if (c.origem && !c.entrevista_id && !c.contato_autorizado && !AUTORIZADAS.includes(c.origem)) return "não tem autorização de contato";
  const base = Math.max(new Date(c.perdido_em || c.atualizado_em || 0).getTime(), c.remarketing_em ? new Date(c.remarketing_em).getTime() : 0);
  if (Date.now() - base < RMK_DIAS * 86400e3) return "ainda não passaram 30 dias";
  return "";
}

async function crmComPesquisa(ids: string[]) {
  const { data } = await srv.from("crm").select("id, nome, whats, status, nao_contatar, excluido, origem, entrevista_id, contato_autorizado, perdido_em, atualizado_em, remarketing_em, remarketing_qtd, notas").in("id", ids);
  const lista = data || [];
  // leads da pesquisa: nome e WhatsApp ficam na entrevista
  const ents = lista.filter((c: any) => c.entrevista_id && (!c.nome || !c.whats)).map((c: any) => c.entrevista_id);
  if (ents.length) {
    const { data: es } = await srv.from("entrevistas").select("id, nome, whats").in("id", ents);
    for (const c of lista as any[]) { const e = (es || []).find((x: any) => x.id === c.entrevista_id); if (e) { c.nome = c.nome || e.nome; c.whats = c.whats || e.whats; } }
  }
  return lista as any[];
}

async function processarFila() {
  if (!conectado()) return { ok: false, motivo: "WhatsApp não conectado" };
  const { data: aj } = await srv.from("ari_ajustes").select("rmk_pausado, rmk_modelo, rmk_idioma, rmk_lote").eq("id", 1).single();
  if (aj?.rmk_pausado) return { ok: false, motivo: "pausado" };
  const h = SP_HORA(), dia = SP_DIA();
  if (dia === "Sun" || h < 9 || h >= 19) return { ok: false, motivo: "fora do horário (seg a sáb, 9h às 19h)" };
  const q = await qualidadeNumero();
  if (q === "RED" || q === "YELLOW") { await pausarRmk(`a qualidade do número caiu (${q === "RED" ? "baixa" : "média"}). Espere melhorar antes de retomar.`); return { ok: false, motivo: "qualidade" }; }
  const { data: fila } = await srv.from("rmk_disparos").select("*").eq("status", "fila").order("criado_em").limit(Math.min(aj?.rmk_lote || 10, 12));
  let enviados = 0;
  for (const it of fila || []) {
    const [c] = await crmComPesquisa([it.crm_id]);
    const motivo = rmkElegivel(c);
    if (motivo) { await srv.from("rmk_disparos").update({ status: "cancelada", erro: "Não enviada: " + motivo }).eq("id", it.id); continue; }
    const para = "55" + String(c.whats).replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
    const primeiro = String(c.nome || "").trim().split(/\s+/)[0] || "tudo bem";
    const r: any = await waEnviar(para, {
      type: "template",
      template: {
        name: aj?.rmk_modelo || "remarketing_cotacao", language: { code: aj?.rmk_idioma || "pt_BR" },
        components: [
          { type: "body", parameters: [{ type: "text", text: primeiro }] },
          { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: "RMK_SIM" }] },
          { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: "RMK_NAO" }] },
        ],
      },
    });
    if (r.erro) {
      await srv.from("rmk_disparos").update({ status: "erro", erro: String(r.erro).slice(0, 300) }).eq("id", it.id);
      // modelo pausado/desativado/inexistente: para tudo
      if ([132000, 132001, 132015, 132016, 132005, 132012].includes(Number(r.codigo)) || /template/i.test(String(r.erro))) { await pausarRmk("o WhatsApp recusou o modelo de mensagem: " + r.erro); break; }
      continue;
    }
    const agora = new Date().toISOString();
    await srv.from("rmk_disparos").update({ status: "enviada", wa_msg_id: r.id, enviado_em: agora, erro: null }).eq("id", it.id);
    const notas = [...(Array.isArray(c.notas) ? c.notas : []), { quando: hojeBR(), txt: "Remarketing: mensagem automática enviada pelo WhatsApp." }];
    await srv.from("crm").update({ remarketing_em: agora, remarketing_qtd: (c.remarketing_qtd || 0) + 1, notas }).eq("id", c.id);
    // conversa no Ari ligada ao lead, para as respostas caírem no lugar certo
    const waId = r.waId || para;
    let { data: ct } = await srv.from("ari_contatos").select("id").eq("wa_id", waId).maybeSingle();
    if (!ct) {
      const { data: ct2 } = await srv.from("ari_contatos").select("id").eq("whats", await normalizar(para)).eq("simulado", false).maybeSingle();
      ct = ct2;
    }
    if (ct) await srv.from("ari_contatos").update({ crm_id: c.id, ultima_msg_em: agora, atualizado_em: agora }).eq("id", ct.id);
    else {
      const { data: novo } = await srv.from("ari_contatos").insert({ wa_id: waId, whats: await normalizar(para), nome: c.nome || null, estado: "ativo", simulado: false, crm_id: c.id, ultima_msg_em: agora, criado_em: agora, atualizado_em: agora }).select("id").single();
      ct = novo;
    }
    if (ct) await srv.from("ari_mensagens").insert({ contato_id: ct.id, wa_msg_id: r.id, direcao: "out", autor: "jota", tipo: "texto", texto: `[Remarketing] Modelo "${aj?.rmk_modelo}" enviado para ${primeiro}.`, status: "enviada", criado_em: agora, extra: { remarketing: true } });
    enviados++;
    await dorme(4000 + Math.floor(Math.random() * 5000)); // espaça os envios
  }
  return { ok: true, enviados };
}

// resposta a um disparo: botões do modelo ou qualquer mensagem do lead
async function respostaRmk(ct: any, m: any): Promise<"saiu" | "sim" | "" > {
  if (!ct?.crm_id) return "";
  const payload = String(m.button?.payload || m.interactive?.button_reply?.id || "");
  const { data: d } = await srv.from("rmk_disparos").select("id, status").eq("crm_id", ct.crm_id).in("status", ["enviada", "entregue", "lida", "respondeu"]).order("criado_em", { ascending: false }).limit(1).maybeSingle();
  if (!d) return "";
  const agora = new Date().toISOString();
  if (payload === "RMK_NAO") {
    await srv.from("rmk_disparos").update({ status: "saiu", respondeu_em: agora }).eq("id", d.id);
    await srv.from("crm").update({ nao_contatar: true, atualizado_em: agora }).eq("id", ct.crm_id);
    await srv.from("ari_contatos").update({ nao_contatar: true, estado: "encerrado" }).eq("id", ct.id);
    const r: any = await waEnviar(ct.wa_id, { type: "text", text: { body: "Tudo certo, não vou mais te mandar mensagens. Se um dia precisar de uma cotação de seguro, é só me chamar aqui. Obrigado!" } });
    if (r.id) await srv.from("ari_mensagens").insert({ contato_id: ct.id, wa_msg_id: r.id, direcao: "out", autor: "jota", tipo: "texto", texto: "Tudo certo, não vou mais te mandar mensagens. Se um dia precisar de uma cotação de seguro, é só me chamar aqui. Obrigado!", status: "enviada", criado_em: agora });
    return "saiu";
  }
  if (d.status !== "respondeu") await srv.from("rmk_disparos").update({ status: "respondeu", respondeu_em: agora }).eq("id", d.id);
  if (payload === "RMK_SIM") {
    const { data: c } = await srv.from("crm").select("notas").eq("id", ct.crm_id).single();
    const notas = [...(Array.isArray(c?.notas) ? c.notas : []), { quando: hojeBR(), txt: "Remarketing: respondeu que quer a cotação. Voltou ao funil." }];
    await srv.from("crm").update({ status: "novo", retorno: hojeISO(), notas, atualizado_em: agora }).eq("id", ct.crm_id);
    return "sim";
  }
  return "";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);

  // verificação do webhook
  if (req.method === "GET") {
    const ok = url.searchParams.get("hub.mode") === "subscribe" && env("WA_VERIFY_TOKEN") && url.searchParams.get("hub.verify_token") === env("WA_VERIFY_TOKEN");
    return ok ? new Response(url.searchParams.get("hub.challenge") || "", { status: 200 }) : new Response("proibido", { status: 403 });
  }
  if (req.method !== "POST") return json({ erro: "método não permitido" }, 405);

  // eventos da Meta
  const assinatura = req.headers.get("x-hub-signature-256");
  if (assinatura) {
    const corpo = await req.text();
    if (!(await assinaturaOk(corpo, assinatura))) return new Response("assinatura inválida", { status: 401 });
    let d: any = {};
    try { d = JSON.parse(corpo); } catch { return new Response("ok"); }
    const tarefas: Promise<unknown>[] = [];
    for (const e of d.entry || []) for (const ch of e.changes || []) {
      if (ch.field === "messages") tarefas.push(...(await receber(ch.value)));
      // freio: qualidade do número ou do modelo caiu
      if (ch.field === "phone_number_quality_update" && /FLAGGED|DOWNGRADE|RESTRICT/i.test(String(ch.value?.event || ""))) await pausarRmk("a Meta sinalizou queda de qualidade do número (" + ch.value?.event + ").");
      if (ch.field === "message_template_quality_update" || ch.field === "message_template_status_update") {
        const nomeMod = String(ch.value?.message_template_name || "");
        const { data: aj } = await srv.from("ari_ajustes").select("rmk_modelo").eq("id", 1).single();
        const doRmk = nomeMod === (aj?.rmk_modelo || "remarketing_cotacao");
        if (doRmk && ch.field === "message_template_quality_update" && /RED|YELLOW/i.test(String(ch.value?.new_quality_score || ""))) await pausarRmk(`o modelo "${nomeMod}" caiu de qualidade.`);
        if (doRmk && ch.field === "message_template_status_update" && /PAUSED|DISABLED|REJECTED/i.test(String(ch.value?.event || ""))) await pausarRmk(`o modelo "${nomeMod}" foi ${ch.value?.event}.`);
        if (ch.field === "message_template_status_update" && /APPROVED|REJECTED/i.test(String(ch.value?.event || ""))) {
          const t = MODELOS_WA.find((x) => x.nome === nomeMod)?.titulo || nomeMod;
          await srv.rpc("notificar", { p_tipo: "ari_resposta", p_dados: { texto: /APPROVED/i.test(String(ch.value?.event)) ? `A Meta aprovou o modelo "${t}".` : `A Meta recusou o modelo "${t}". Veja em Ari > Ajustes.` } });
        }
      }
    }
    // responde já à Meta; o Ari responde em segundo plano
    if (tarefas.length) (globalThis as any).EdgeRuntime?.waitUntil?.(Promise.all(tarefas));
    return new Response("ok");
  }

  // banco (pg_cron): processa a fila do remarketing
  if (req.headers.get("x-segredo")) {
    const { data: seg } = await srv.rpc("segredos_push");
    if (!seg?.notif_segredo || req.headers.get("x-segredo") !== seg.notif_segredo) return new Response("proibido", { status: 403 });
    const corpoInt = await req.json().catch(() => ({}));
    if (corpoInt.acao === "proposta" && corpoInt.id) return json(await processarProposta(String(corpoInt.id)));
    const ap = await autoPesquisa();
    return json({ ...(await processarFila()), auto_pesquisa: ap });
  }

  // painel: enviar como Jota
  const auth = req.headers.get("Authorization") || "";
  const usr = createClient(URL_SB, env("SUPABASE_ANON_KEY"), { auth: { persistSession: false }, global: { headers: { Authorization: auth } } });
  const { data: admin } = await usr.rpc("is_admin");
  if (admin !== true) return json({ erro: "Sem permissão." }, 403);
  const b = await req.json().catch(() => ({}));
  if (b.acao === "midia") {
    const { data: msg } = await srv.from("ari_mensagens").select("extra").eq("id", String(b.mensagem_id || "")).maybeSingle();
    const mid = msg?.extra?.media_id;
    if (!mid) return json({ erro: "Esta mensagem não tem arquivo." }, 404);
    if (!conectado()) return json({ erro: "WhatsApp não conectado." }, 409);
    const r1 = await fetch(`${GRAPH}/${mid}`, { headers: { Authorization: `Bearer ${env("WA_TOKEN")}` } });
    const info = await r1.json().catch(() => ({}));
    if (!r1.ok || !info?.url) return json({ erro: "A Meta não devolveu o arquivo (ele fica disponível por 30 dias)." }, 410);
    if (Number(info.file_size || 0) > 15 * 1024 * 1024) return json({ erro: "Arquivo grande demais para abrir aqui." }, 413);
    const r2 = await fetch(info.url, { headers: { Authorization: `Bearer ${env("WA_TOKEN")}` } });
    if (!r2.ok) return json({ erro: "Não foi possível baixar o arquivo." }, 502);
    const bytes = new Uint8Array(await r2.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return json({ mime: String(info.mime_type || "application/octet-stream").split(";")[0], data: btoa(bin) });
  }
  if (b.acao === "rmk_status") {
    const { data: aj } = await srv.from("ari_ajustes").select("rmk_pausado, rmk_pausa_motivo, rmk_modelo, rmk_lote").eq("id", 1).single();
    return json({ conectado: conectado(), qualidade: conectado() ? await qualidadeNumero() : "", ...aj });
  }
  if (b.acao === "rmk_pausar") {
    await srv.from("ari_ajustes").update({ rmk_pausado: !!b.pausar, rmk_pausa_motivo: b.pausar ? "Pausado por você." : null }).eq("id", 1);
    return json({ ok: true });
  }
  if (b.acao === "rmk_cancelar") {
    await srv.from("rmk_disparos").update({ status: "cancelada", erro: "Cancelada por você." }).eq("status", "fila");
    return json({ ok: true });
  }
  if (b.acao === "rmk_enfileirar") {
    const ids = (Array.isArray(b.crm_ids) ? b.crm_ids : []).map(String).slice(0, 500);
    if (!ids.length) return json({ erro: "Nenhum lead escolhido." }, 400);
    const { data: jaFila } = await srv.from("rmk_disparos").select("crm_id").in("crm_id", ids).eq("status", "fila");
    const naFila = new Set((jaFila || []).map((x: any) => x.crm_id));
    const lista = await crmComPesquisa(ids);
    const linhas: any[] = [], pulados: string[] = [];
    for (const c of lista) {
      const motivo = naFila.has(c.id) ? "já está na fila" : rmkElegivel(c);
      if (motivo) pulados.push(`${c.nome || "Lead"}: ${motivo}`); else linhas.push({ crm_id: c.id, whats: c.whats, nome: c.nome || null });
    }
    if (linhas.length) { const { error } = await srv.from("rmk_disparos").insert(linhas); if (error) return json({ erro: error.message }, 500); }
    return json({ ok: true, enfileirados: linhas.length, pulados });
  }
  if (b.acao === "modelos_status" || b.acao === "modelos_cadastrar" || b.acao === "modelo_enviar") {
    if (!conectado()) return json({ erro: "WhatsApp não conectado." }, 409);
    const r: any = b.acao === "modelos_status" ? await modelosStatus() : b.acao === "modelos_cadastrar" ? await modelosCadastrar() : await modeloEnviar(b);
    return json(r, r.erro ? 400 : 200);
  }
  if (b.acao !== "enviar") return json({ erro: "Ação inválida." }, 400);
  const texto = String(b.texto || "").trim().slice(0, 4000);
  if (!texto) return json({ erro: "Mensagem vazia." }, 400);
  const { data: ct } = await srv.from("ari_contatos").select("*").eq("id", String(b.contato_id || "")).maybeSingle();
  if (!ct || ct.simulado) return json({ erro: "Conversa não encontrada." }, 404);
  if (!ct.janela_ate || new Date(ct.janela_ate).getTime() < Date.now())
    return json({ erro: "Passaram 24 horas desde a última mensagem do cliente. O WhatsApp só deixa responder depois que ele escrever de novo." }, 409);
  const r = await waEnviar(ct.wa_id, { type: "text", text: { body: texto, preview_url: true } });
  if (r.erro) return json({ erro: "O WhatsApp recusou: " + r.erro }, 502);
  const agora = new Date().toISOString();
  await srv.from("ari_mensagens").insert({ contato_id: ct.id, wa_msg_id: r.id, direcao: "out", autor: "jota", tipo: "texto", texto, status: "enviada", criado_em: agora, extra: b.link ? { link: true } : null });
  const muda: any = { ultima_msg_em: agora, lida_em: agora, atualizado_em: agora };
  const passa = ct.estado === "ativo" && !b.manter; // manter: envio do link da proposta, o Ari continua
  if (passa) muda.estado = "passado";
  await srv.from("ari_contatos").update(muda).eq("id", ct.id);
  if (passa) await srv.from("ari_mensagens").insert({ contato_id: ct.id, direcao: "int", autor: "sistema", tipo: "outro", texto: "Você respondeu: o Ari parou de responder este cliente.", status: "interna", criado_em: new Date(Date.now() + 5).toISOString() });
  return json({ ok: true });
});
