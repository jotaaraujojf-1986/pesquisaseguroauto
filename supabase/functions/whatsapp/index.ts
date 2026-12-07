// WhatsApp (API oficial da Meta, Cloud API) para o Ari – etapa 3.
//  - GET: verificação do webhook pela Meta (hub.verify_token = WA_VERIFY_TOKEN).
//  - POST da Meta (com X-Hub-Signature-256): mensagens recebidas e status das enviadas.
//  - POST do painel (administrador logado): { acao: "enviar", contato_id, texto, link? } envia como Jota.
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
    return { id: d?.messages?.[0]?.id as string };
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
    const { data: msg, error: e2 } = await srv.from("ari_mensagens").insert({
      contato_id: ct.id, wa_msg_id: m.id, direcao: "in", autor: "cliente", tipo, texto: texto.slice(0, 4000), status: "recebida",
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

    const { data: aj } = await srv.from("ari_ajustes").select("ligado").eq("id", 1).single();
    const nome = muda.nome || ct.nome || "Cliente";
    if (estado === "ativo" && aj?.ligado) tarefas.push(chamarAri(ct.id, msg.id));
    else await srv.rpc("notificar", { p_tipo: "ari_resposta", p_dados: { contato: ct.id, texto: `${nome}: ${texto.slice(0, 120)}`, novo } });
  }
  return tarefas;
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
    for (const e of d.entry || []) for (const ch of e.changes || []) if (ch.field === "messages") tarefas.push(...(await receber(ch.value)));
    // responde já à Meta; o Ari responde em segundo plano
    if (tarefas.length) (globalThis as any).EdgeRuntime?.waitUntil?.(Promise.all(tarefas));
    return new Response("ok");
  }

  // painel: enviar como Jota
  const auth = req.headers.get("Authorization") || "";
  const usr = createClient(URL_SB, env("SUPABASE_ANON_KEY"), { auth: { persistSession: false }, global: { headers: { Authorization: auth } } });
  const { data: admin } = await usr.rpc("is_admin");
  if (admin !== true) return json({ erro: "Sem permissão." }, 403);
  const b = await req.json().catch(() => ({}));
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
  if (ct.estado === "ativo") muda.estado = "passado";
  await srv.from("ari_contatos").update(muda).eq("id", ct.id);
  if (ct.estado === "ativo") await srv.from("ari_mensagens").insert({ contato_id: ct.id, direcao: "int", autor: "sistema", tipo: "outro", texto: "Você respondeu: o Ari parou de responder este cliente.", status: "interna", criado_em: new Date(Date.now() + 5).toISOString() });
  return json({ ok: true });
});
