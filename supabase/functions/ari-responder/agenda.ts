// Agenda do Ari: horários livres e agendamentos no Google Agenda.
// Acesso por conta de serviço (segredo GOOGLE_AGENDA_CHAVE, o arquivo JSON do Google). O Jota compartilha com ela:
//  - a agenda "Atendimentos Ari" (ari_ajustes.agenda_google_id), com permissão para alterar eventos;
//  - as agendas pessoais (ari_ajustes.agenda_ocupado_ids), só com permissão para ver livre/ocupado.
// Sem o Google conectado, a conversa simulada usa só o horário de atendimento, como exemplo.

export const DURACAO: Record<string, number> = { ligacao: 15, video: 30 };
const NOME_TIPO: Record<string, string> = { ligacao: "Ligação", video: "Chamada de vídeo", presencial: "Reunião presencial" };
const ANTECEDENCIA = 120, INTERVALO = 15, PASSO = 30, DIAS_A_FRENTE = 14; // minutos, minutos, minutos, dias
const MIN = 60e3, DIA = 86400e3, FUSO = 3 * 3600e3; // Brasília = UTC-3, sem horário de verão
const SEMANA = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const CURTO = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

type Faixa = { i: number; f: number };
const p2 = (n: number) => String(n).padStart(2, "0");
const local = (t: number) => new Date(t - FUSO); // ler sempre com getUTC*
const isoDia = (t: number) => local(t).toISOString().slice(0, 10);
const isoLocal = (t: number) => local(t).toISOString().slice(0, 16);
const hora = (t: number) => { const d = local(t); return `${d.getUTCHours()}h${d.getUTCMinutes() ? p2(d.getUTCMinutes()) : ""}`; };
const dm = (t: number) => { const d = local(t); return `${p2(d.getUTCDate())}/${p2(d.getUTCMonth() + 1)}`; };
export const rotulo = (t: number) => `${SEMANA[local(t).getUTCDay()]} (${dm(t)}), às ${hora(t)}`;
const botao = (t: number) => `${CURTO[local(t).getUTCDay()]} ${dm(t)} às ${hora(t)}`;
const minDe = (h: string) => { const [a, b] = String(h || "0:0").split(":"); return +a * 60 + (+b || 0); };
export function lerInicio(s: string): number | null {
  const m = String(s || "").match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:00-03:00`);
  return Number.isFinite(t) && isoLocal(t) === `${m[1]}T${m[2]}:${m[3]}` ? t : null;
}

/* ---------- Google ---------- */
const b64url = (b: Uint8Array | string) => {
  const u = typeof b === "string" ? new TextEncoder().encode(b) : b;
  let s = ""; for (const c of u) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
function chaveGoogle(): { client_email: string; private_key: string } | null {
  try { const c = JSON.parse(Deno.env.get("GOOGLE_AGENDA_CHAVE") || ""); return c.client_email && c.private_key ? c : null; } catch (_) { return null; }
}
let tokenCache: { t: string; ate: number } | null = null;
async function token(): Promise<string> {
  if (tokenCache && tokenCache.ate > Date.now()) return tokenCache.t;
  const c = chaveGoogle();
  if (!c) throw new Error("sem chave do Google");
  const agora = Math.floor(Date.now() / 1000);
  const corpo = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64url(JSON.stringify({ iss: c.client_email, scope: "https://www.googleapis.com/auth/calendar", aud: "https://oauth2.googleapis.com/token", iat: agora, exp: agora + 3600 }));
  const der = Uint8Array.from(atob(c.private_key.replace(/-----[^-]+-----/g, "").replace(/\s/g, "")), (x) => x.charCodeAt(0));
  const k = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const ass = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", k, new TextEncoder().encode(corpo)));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: corpo + "." + b64url(ass) }), signal: AbortSignal.timeout(8000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error("o Google recusou a chave");
  tokenCache = { t: d.access_token, ate: Date.now() + 50 * MIN };
  return d.access_token;
}
async function google(metodo: string, caminho: string, corpo?: unknown) {
  const r = await fetch("https://www.googleapis.com/calendar/v3" + caminho, { method: metodo, headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" }, body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(8000) });
  const d = r.status === 204 ? {} : await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, d };
}
const evUrl = (cal: string, id = "") => `/calendars/${encodeURIComponent(cal)}/events${id ? "/" + id : ""}`;

export const conectada = (cfg: any) => !!(chaveGoogle() && cfg?.agenda_google_id);

/* ---------- horários ---------- */
function dentroDoExpediente(cfg: any, t: number, dur: number) {
  const h = cfg.horarios?.[local(t).getUTCDay()];
  if (!h?.a || (cfg.folgas || []).some((x: any) => String(x.data) === isoDia(t))) return false;
  const m = local(t).getUTCHours() * 60 + local(t).getUTCMinutes();
  return m >= minDe(h.i) && m + dur <= minDe(h.f);
}
export function livre(cfg: any, ocupado: Faixa[], t: number, dur: number, agora: number) {
  return t >= agora + ANTECEDENCIA * MIN && t <= agora + DIAS_A_FRENTE * DIA && dentroDoExpediente(cfg, t, dur) &&
    !ocupado.some((o) => t < o.f + INTERVALO * MIN && t + dur * MIN > o.i - INTERVALO * MIN);
}
export function horariosLivres(cfg: any, ocupado: Faixa[], dur: number, agora: number) {
  const out: number[] = [];
  for (let t = Math.ceil((agora + ANTECEDENCIA * MIN) / (PASSO * MIN)) * PASSO * MIN; t <= agora + DIAS_A_FRENTE * DIA; t += PASSO * MIN) if (livre(cfg, ocupado, t, dur, agora)) out.push(t);
  return out;
}
const manha = (t: number) => local(t).getUTCHours() < 12;
// três opções variadas: no máximo uma por manhã e uma por tarde de cada dia
export function sugestoes(livres: number[], dia?: string, periodo?: string) {
  const l = livres.filter((t) => (!dia || isoDia(t) === dia) && (!periodo || manha(t) === (periodo === "manha")));
  // em cada manhã ou tarde, o horário livre mais perto das 10h ou das 15h
  const melhor = new Map<string, number>();
  const longe = (t: number) => Math.abs(local(t).getUTCHours() * 60 + local(t).getUTCMinutes() - (manha(t) ? 600 : 900));
  for (const t of l) { const k = isoDia(t) + manha(t), m = melhor.get(k); if (m === undefined || longe(t) < longe(m)) melhor.set(k, t); }
  const out = [...melhor.values()].slice(0, 3);
  for (const t of l) if (out.length < 3 && out.every((x) => Math.abs(x - t) >= 60 * MIN)) out.push(t);
  return out.slice(0, 3).sort((a, b) => a - b);
}

/* ---------- banco + Google ---------- */
async function ocupados(srv: any, cfg: any, ct: any, agora: number, meu: any): Promise<Faixa[]> {
  const ate = agora + (DIAS_A_FRENTE + 1) * DIA;
  const { data, error } = await srv.from("ari_agendamentos").select("id, inicio, fim").eq("status", "marcado").eq("simulado", false).gte("fim", new Date(agora).toISOString());
  if (error) throw new Error("não foi possível ler os agendamentos");
  const out: Faixa[] = (data || []).filter((x: any) => x.id !== meu?.id).map((x: any) => ({ i: Date.parse(x.inicio), f: Date.parse(x.fim) }));
  if (!conectada(cfg)) { if (!ct.simulado) throw new Error("agenda do Google não conectada"); return out; }
  const ids = [...new Set([cfg.agenda_google_id, ...(cfg.agenda_ocupado_ids || [])])];
  const r = await google("POST", "/freeBusy", { timeMin: new Date(agora).toISOString(), timeMax: new Date(ate).toISOString(), items: ids.map((id) => ({ id })) });
  if (!r.ok) throw new Error("o Google não respondeu a consulta");
  for (const id of ids) {
    const c = r.d.calendars?.[id as string];
    // sem acesso a uma das agendas, não dá para garantir que o horário está livre
    if (!c || c.errors?.length) throw new Error("sem acesso a uma das agendas");
    for (const b of c.busy || []) {
      const f = { i: Date.parse(b.start), f: Date.parse(b.end) };
      if (meu && f.i === Date.parse(meu.inicio) && f.f === Date.parse(meu.fim)) continue; // o próprio agendamento, ao remarcar
      out.push(f);
    }
  }
  return out;
}

// agendamento em aberto do cliente, conferido no Google (o Jota pode ter apagado ou mudado o horário lá)
export async function agendamentoAtual(srv: any, cfg: any, ct: any) {
  const { data: a } = await srv.from("ari_agendamentos").select("*").eq("contato_id", ct.id).in("status", ["marcado", "pendente"]).order("criado_em", { ascending: false }).limit(1).maybeSingle();
  if (!a) return null;
  if (a.status === "marcado" && Date.parse(a.fim) < Date.now()) return null;
  if (a.status === "marcado" && a.google_event_id && conectada(cfg)) {
    try {
      const r = await google("GET", evUrl(cfg.agenda_google_id, a.google_event_id));
      if (r.status === 404 || r.status === 410 || r.d?.status === "cancelled") {
        await srv.from("ari_agendamentos").update({ status: "cancelado", atualizado_em: new Date().toISOString() }).eq("id", a.id);
        return null;
      }
      const i = Date.parse(r.d?.start?.dateTime || ""), f = Date.parse(r.d?.end?.dateTime || "");
      if (r.ok && i && f > i && (i !== Date.parse(a.inicio) || f !== Date.parse(a.fim))) {
        a.inicio = new Date(i).toISOString(); a.fim = new Date(f).toISOString();
        await srv.from("ari_agendamentos").update({ inicio: a.inicio, fim: a.fim, atualizado_em: new Date().toISOString() }).eq("id", a.id);
      }
    } catch (_) { /* Google fora do ar: vale o que está no banco */ }
  }
  return a;
}

const falha = (motivo: string) => ({ ok: false, falhou: true, motivo, texto: "Não foi possível usar a agenda agora. Não diga que está marcado nem invente horários: pergunte o melhor dia e horário e diga que o Jota confirma por aqui. O Jota já foi avisado. Continue atendendo (não passe a conversa)." });
const lista = (ts: number[]) => ts.map((t) => ({ inicio: isoLocal(t), como_dizer: rotulo(t), botao: botao(t) }));

export async function verHorarios(srv: any, cfg: any, ct: any, e: any, agora = Date.now()): Promise<any> {
  const dur = DURACAO[e.tipo];
  if (!dur) return { ok: false, texto: "Reunião presencial não tem horário automático: pergunte a preferência de dia, período e bairro/cidade e chame agendar com tipo presencial." };
  try {
    const livres = horariosLivres(cfg, await ocupados(srv, cfg, ct, agora, await agendamentoAtual(srv, cfg, ct)), dur, agora);
    let s = sugestoes(livres, e.dia, e.periodo), aviso = "";
    if (!s.length && (e.dia || e.periodo)) { s = sugestoes(livres); aviso = "Não há horário livre no dia ou período pedido. Diga isso e ofereça estas opções. "; }
    if (!s.length) return { ok: true, n: 0, texto: "Não há horário livre nos próximos dias. Pergunte a preferência do cliente e chame avisar_jota." };
    return { ok: true, n: s.length, texto: JSON.stringify({ instrucao: aviso + "Ofereça só estes horários, exatamente como estão, e termine com BOTOES usando o texto de cada botao. Ainda não está marcado.", horarios: lista(s) }) };
  } catch (x) { return falha((x as Error).message); }
}

function evento(ct: any, k: any, a: any) {
  const nome = k?.nome_completo || ct.nome || "Cliente";
  return {
    summary: `${ct.simulado ? "[TESTE] " : ""}${NOME_TIPO[a.tipo]}: ${nome}${k?.veiculo ? " · " + k.veiculo : ""}`,
    description: [`WhatsApp: ${ct.simulado ? "cliente simulado" : ct.whats || ""}`, k?.veiculo && `Veículo: ${k.veiculo}`, a.assunto && `Assunto: ${a.assunto}`, "Marcado pelo Ari."].filter(Boolean).join("\n"),
    start: { dateTime: a.inicio, timeZone: "America/Sao_Paulo" }, end: { dateTime: a.fim, timeZone: "America/Sao_Paulo" },
    transparency: ct.simulado ? "transparent" : "opaque", // teste não ocupa horário de verdade
    visibility: "private",
  };
}

export async function agendar(srv: any, cfg: any, ct: any, e: any, agora = Date.now()): Promise<any> {
  const assunto = String(e.assunto || "").slice(0, 300) || null, quando = new Date().toISOString();
  const atual = await agendamentoAtual(srv, cfg, ct);
  if (e.tipo === "presencial") {
    const preferencia = String(e.preferencia || "").trim().slice(0, 300);
    if (!preferencia) return { ok: false, texto: "Pergunte antes a preferência de dia, período e bairro/cidade." };
    const linha = { contato_id: ct.id, tipo: "presencial", status: "pendente", assunto, preferencia, simulado: !!ct.simulado, atualizado_em: quando };
    const { error } = atual?.status === "pendente" ? await srv.from("ari_agendamentos").update(linha).eq("id", atual.id) : await srv.from("ari_agendamentos").insert(linha);
    if (error) return falha("não foi possível guardar o pedido");
    return { ok: true, aviso: `Pedido de reunião presencial: ${preferencia}`, texto: "Pedido anotado e o Jota foi avisado. Diga que o Jota confirma o local e o horário por aqui. A reunião ainda NÃO está marcada." };
  }
  const dur = DURACAO[e.tipo], t = lerInicio(e.inicio);
  if (!dur || t === null) return { ok: false, texto: "Dados incompletos: informe tipo e inicio no formato AAAA-MM-DDTHH:MM, vindo de ver_horarios ou do dia e horário que o cliente disse." };
  const meu = atual?.status === "marcado" ? atual : null;
  if (meu && Date.parse(meu.inicio) === t && meu.tipo === e.tipo) return { ok: true, repetido: true, texto: `Já está marcado: ${NOME_TIPO[e.tipo]}, ${rotulo(t)}. Confirme ao cliente.` };
  let linha: any = null;
  try {
    const oc = await ocupados(srv, cfg, ct, agora, meu);
    if (!livre(cfg, oc, t, dur, agora)) {
      const livres = horariosLivres(cfg, oc, dur, agora), noDia = sugestoes(livres, isoDia(t));
      return { ok: false, texto: JSON.stringify({ instrucao: "Esse horário não está disponível. Não foi marcado. Ofereça estas opções, terminando com BOTOES.", horarios: lista(noDia.length ? noDia : sugestoes(livres)) }) };
    }
    const novo = { tipo: e.tipo, status: "marcado", inicio: new Date(t).toISOString(), fim: new Date(t + dur * MIN).toISOString(), assunto: assunto || meu?.assunto || null, atualizado_em: quando };
    const g = meu ? await srv.from("ari_agendamentos").update(novo).eq("id", meu.id).select("*").single() : await srv.from("ari_agendamentos").insert({ ...novo, contato_id: ct.id, simulado: !!ct.simulado }).select("*").single();
    if (g.error) {
      if (g.error.code === "23P01") return { ok: false, texto: "Outro cliente acabou de marcar esse horário. Não foi marcado. Chame ver_horarios e ofereça outras opções." };
      return falha("não foi possível guardar o agendamento");
    }
    linha = g.data;
    if (conectada(cfg)) {
      const { data: k } = await srv.from("ari_cotacao").select("nome_completo, veiculo").eq("contato_id", ct.id).maybeSingle();
      const id = linha.google_event_id || String(linha.id).replace(/-/g, "");
      const r = linha.google_event_id ? await google("PATCH", evUrl(cfg.agenda_google_id, id), evento(ct, k, linha)) : await google("POST", evUrl(cfg.agenda_google_id), { id, ...evento(ct, k, linha) });
      if (!r.ok && r.status !== 409) throw new Error("o Google não aceitou o compromisso");
      await srv.from("ari_agendamentos").update({ google_event_id: id }).eq("id", linha.id);
    }
    return { ok: true, aviso: `${NOME_TIPO[e.tipo]} ${meu ? "remarcada" : "marcada"}: ${rotulo(t)}`, texto: `${meu ? "Remarcado" : "Marcado"}: ${NOME_TIPO[e.tipo]}, ${rotulo(t)}. Confirme ao cliente em uma ou duas frases, com o dia e a hora exatamente assim, e diga que o Jota chama neste número do WhatsApp.` };
  } catch (x) {
    // não entrou no Google: desfaz no banco para não prometer um horário que o Jota não vê
    if (linha) {
      if (meu) await srv.from("ari_agendamentos").update({ tipo: meu.tipo, inicio: meu.inicio, fim: meu.fim, assunto: meu.assunto }).eq("id", meu.id);
      else await srv.from("ari_agendamentos").delete().eq("id", linha.id);
    }
    return falha((x as Error).message);
  }
}

export async function cancelar(srv: any, cfg: any, ct: any): Promise<any> {
  const a = await agendamentoAtual(srv, cfg, ct);
  if (!a) return { ok: false, texto: "Este cliente não tem agendamento em aberto." };
  try {
    if (a.google_event_id) {
      const r = await google("DELETE", evUrl(cfg.agenda_google_id, a.google_event_id));
      if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error("o Google não cancelou o compromisso");
    }
  } catch (x) { return { ...falha((x as Error).message), texto: "Não foi possível cancelar na agenda agora. Diga que você avisou o Jota sobre o cancelamento. Continue atendendo." }; }
  await srv.from("ari_agendamentos").update({ status: "cancelado", atualizado_em: new Date().toISOString() }).eq("id", a.id);
  return { ok: true, aviso: `Cancelou: ${NOME_TIPO[a.tipo]}${a.inicio ? ", " + rotulo(Date.parse(a.inicio)) : ""}`, texto: "Cancelado. Confirme em uma frase e pergunte se prefere outro horário ou continuar por aqui." };
}

// pedido de APAGAR (LGPD): tira também os compromissos do Google, que têm nome e telefone
export async function apagarAgenda(srv: any, cfg: any, contatoId: string) {
  const { data } = await srv.from("ari_agendamentos").select("id, google_event_id").eq("contato_id", contatoId);
  let falhou = false;
  for (const a of data || []) if (a.google_event_id) {
    try { const r = await google("DELETE", evUrl(cfg.agenda_google_id, a.google_event_id)); if (!r.ok && r.status !== 404 && r.status !== 410) falhou = true; } catch (_) { falhou = true; }
  }
  await srv.from("ari_agendamentos").delete().eq("contato_id", contatoId);
  return !falhou;
}

// botão "Testar conexão" dos Ajustes: só leitura
export async function testarAgenda(cfg: any) {
  const c = chaveGoogle();
  if (!c) return { ok: false, passo: "chave", texto: "O acesso do Google ainda não foi cadastrado." };
  const base = { email: c.client_email };
  if (!cfg.agenda_google_id) return { ...base, ok: false, passo: "agenda", texto: "Falta informar o ID da agenda Atendimentos Ari." };
  try {
    const l = await google("GET", evUrl(cfg.agenda_google_id) + "?maxResults=1");
    if (!l.ok) return { ...base, ok: false, passo: "agenda", texto: "Sem acesso à agenda Atendimentos Ari. Confira o ID e o compartilhamento." };
    if (!["writer", "owner"].includes(l.d.accessRole)) return { ...base, ok: false, passo: "permissao", texto: "A agenda Atendimentos Ari precisa da permissão “Fazer alterações nos eventos”." };
    const ids = cfg.agenda_ocupado_ids || [];
    if (ids.length) {
      const r = await google("POST", "/freeBusy", { timeMin: new Date().toISOString(), timeMax: new Date(Date.now() + DIA).toISOString(), items: ids.map((id: string) => ({ id })) });
      const ruim = ids.filter((id: string) => !r.d?.calendars?.[id] || r.d.calendars[id].errors?.length);
      if (!r.ok || ruim.length) return { ...base, ok: false, passo: "ocupado", texto: "Sem acesso a: " + (ruim.join(", ") || "agendas pessoais") + ". Confira o compartilhamento “Ver só livre/ocupado”." };
    }
    return { ...base, ok: true, texto: ids.length ? "Tudo certo: o Ari consegue marcar e ver os seus horários ocupados." : "O Ari consegue marcar, mas falta informar a sua agenda pessoal para ele ver os horários ocupados." };
  } catch (x) { return { ...base, ok: false, passo: "google", texto: "Falha ao falar com o Google: " + (x as Error).message + "." }; }
}

/* ---------- o que o Ari sabe ---------- */
export const FERR_AGENDA = [
  { name: "ver_horarios", description: "Mostra horários livres do Jota para ligação ou chamada de vídeo.", input_schema: { type: "object", properties: { tipo: { type: "string", enum: ["ligacao", "video"] }, dia: { type: "string", description: "dia que o cliente pediu, AAAA-MM-DD (opcional)" }, periodo: { type: "string", enum: ["manha", "tarde"], description: "opcional" } }, required: ["tipo"] } },
  { name: "agendar", description: "Marca ou remarca (se já houver um) o horário que o cliente ESCOLHEU. Para reunião presencial, só anota o pedido para o Jota confirmar.", input_schema: { type: "object", properties: { tipo: { type: "string", enum: ["ligacao", "video", "presencial"] }, inicio: { type: "string", description: "ligação e vídeo: AAAA-MM-DDTHH:MM, horário de Brasília" }, preferencia: { type: "string", description: "presencial: dia, período e bairro/cidade que o cliente prefere" }, assunto: { type: "string", description: "em poucas palavras, o que o cliente quer tratar" } }, required: ["tipo"] } },
  { name: "cancelar_agendamento", description: "Cancela o agendamento em aberto, quando o cliente pedir.", input_schema: { type: "object", properties: {} } },
];
export const REGRAS_AGENDA = `

AGENDAMENTO COM O JOTA
Você pode marcar ligação (15 minutos) ou chamada de vídeo pelo WhatsApp (30 minutos) com o Jota, e anotar pedidos de reunião presencial.
- Ofereça só se o cliente pedir, quiser falar com o Jota em outro momento, ou continuar inseguro depois que você já esclareceu a dúvida. Nunca ofereça a quem já quer contratar nem no lugar da proposta: isso atrasa a contratação.
- Se o cliente quer falar com o Jota agora e o Jota está em horário de atendimento, passe a conversa (passar_para_jota). Se ele prefere marcar um horário, ou se o Jota está fora do horário, use a agenda e não passe a conversa.
- Se não estiver claro, pergunte se ele prefere ligação ou chamada de vídeo. Depois chame ver_horarios e ofereça as opções. Nunca invente horário nem diga que um horário está livre sem consultar.
- Quando o cliente escolher, chame agendar. Só diga que está marcado se a ferramenta responder que marcou.
- Reunião presencial: pergunte a preferência de dia, período e bairro/cidade e chame agendar com tipo presencial. Quem confirma local e horário é o Jota.
- Para remarcar, ofereça horários e chame agendar de novo. Para cancelar, chame cancelar_agendamento.
- Depois de marcar, continue atendendo normalmente.`;
export function contextoAgenda(a: any, agora = Date.now()) {
  const dias = Array.from({ length: DIAS_A_FRENTE + 1 }, (_, n) => { const t = agora + n * DIA; return `${SEMANA[local(t).getUTCDay()]} ${dm(t)} = ${isoDia(t)}`; }).join("; ");
  return `\nDIAS PARA AGENDAMENTO: ${dias}.\nAGENDAMENTO DESTE CLIENTE: ` + (!a ? "nenhum em aberto." : a.status === "pendente" ? `pedido de reunião presencial aguardando o Jota confirmar (${a.preferencia}).` : `${NOME_TIPO[a.tipo]}, ${rotulo(Date.parse(a.inicio))}, já marcado.`);
}
