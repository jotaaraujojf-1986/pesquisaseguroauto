// Modelos de mensagem do WhatsApp (aprovados pela Meta): situação, cadastro e envio.
// Usado na conversa do Ari (janela de 24h fechada) e no card do lead no funil.
export function criarModelos({ sb, esc, toast, abrirSheet, fecharSheet }) {
  let cache = null, quando = 0;

  async function chamar(body) {
    const { data, error } = await sb.functions.invoke("whatsapp", { body });
    let erro = data && data.erro;
    if (error) { try { erro = (await error.context.json()).erro; } catch (_) { erro = erro || error.message; } }
    return erro ? { erro } : data;
  }
  async function status(forcar) {
    if (cache && !forcar && Date.now() - quando < 60e3) return { modelos: cache };
    const r = await chamar({ acao: "modelos_status" });
    if (!r.erro) { cache = r.modelos; quando = Date.now(); }
    return r;
  }
  const SIT = { APPROVED: ["Aprovado", "ok"], PENDING: ["Em análise", "warn"], IN_APPEAL: ["Em recurso", "warn"], REJECTED: ["Recusado", "bad"], PAUSED: ["Pausado", "bad"], DISABLED: ["Desativado", "bad"], "": ["Não cadastrado", ""] };
  const sitHtml = (m) => { const [t, c] = SIT[m.status] || [m.status, ""]; return `<span class="md-sit ${c}">${t}</span>`; };
  const preencher = (t, v) => t.replace(/\{\{(\d)\}\}/g, (_, n) => v[Number(n) - 1] || `{{${n}}}`);
  const ROT = { nome: "Primeiro nome", veiculo: "Veículo (ex.: HB20 2023)" };

  /* ---------- Ajustes: situação e cadastro (botões com data-ar, tratados pelo Ari) ---------- */
  let ajEstado = { carregando: false, erro: "", ocupado: false, avisos: [] };
  function cardAjustes() {
    const e = ajEstado;
    let corpo;
    if (e.carregando) corpo = `<div class="meta">Consultando a Meta…</div>`;
    else if (e.erro) corpo = `<div class="notice bad">${esc(e.erro)}</div><button class="btn" type="button" data-ar="mdAtu" style="margin-top:8px">Tentar de novo</button>`;
    else if (!cache) corpo = `<button class="btn" type="button" data-ar="mdAtu">Ver situação dos modelos</button>`;
    else {
      const faltam = cache.filter((m) => !m.status).length;
      corpo = `${e.avisos.length ? `<div class="notice bad" style="margin-bottom:8px">${e.avisos.map(esc).join("<br>")}</div>` : ""}
        <div class="list">${cache.map((m) => `<div class="md-it"><div class="row" style="justify-content:space-between;gap:8px"><b>${esc(m.titulo)}</b>${sitHtml(m)}</div>
          <div class="meta" style="margin-top:4px">${esc(m.texto)}${m.botoes.length ? `<br>Botões: ${m.botoes.map(esc).join(" · ")}` : ""}</div>
          ${m.motivo ? `<div class="meta" style="color:#e05555">Motivo: ${esc(m.motivo)}</div>` : ""}
          ${m.status ? `<div class="meta">Categoria: ${m.categoria === "UTILITY" ? "Utilidade" : m.categoria === "MARKETING" ? "Marketing" : esc(m.categoria)}</div>` : ""}</div>`).join("")}</div>
        <div class="row" style="gap:8px;margin-top:10px">${faltam ? `<button class="btn pri" type="button" data-ar="mdCad" ${e.ocupado ? "disabled" : ""}>${e.ocupado ? "Enviando para a Meta…" : `Cadastrar ${faltam} ${faltam === 1 ? "modelo" : "modelos"} na Meta`}</button>` : ""}<button class="btn" type="button" data-ar="mdAtu" ${e.ocupado ? "disabled" : ""}>Atualizar</button></div>
        <div class="meta" style="margin-top:6px">A Meta costuma aprovar em minutos, às vezes em até 24 horas. Você recebe uma notificação quando sair o resultado.</div>`;
    }
    return `<div class="card"><h3>Modelos de mensagem do WhatsApp</h3>
      <div class="meta">Depois de 24 horas sem o cliente escrever, o WhatsApp só deixa chamar com um modelo aprovado pela Meta. Quando o cliente responder, o Ari continua a conversa.</div>
      <div style="margin-top:10px">${corpo}</div></div>`;
  }
  // a: "mdAtu" | "mdCad"; redesenhar: função que desenha a tela de novo
  async function acaoAjustes(a, redesenhar) {
    if (a === "mdAtu") {
      ajEstado = { carregando: true, erro: "", ocupado: false, avisos: [] }; redesenhar();
      const r = await status(true); ajEstado = { carregando: false, erro: r.erro || "", ocupado: false, avisos: [] }; redesenhar(); return;
    }
    if (a === "mdCad") {
      ajEstado.ocupado = true; redesenhar();
      const x = await chamar({ acao: "modelos_cadastrar" });
      if (x.erro) { ajEstado.ocupado = false; toast(x.erro); redesenhar(); return; }
      toast(x.feitos.length ? `${x.feitos.length} ${x.feitos.length === 1 ? "modelo enviado" : "modelos enviados"} para aprovação` : "Nada para cadastrar");
      const r = await status(true); ajEstado = { carregando: false, erro: r.erro || "", ocupado: false, avisos: x.erros || [] }; redesenhar();
    }
  }

  /* ---------- Enviar um modelo ---------- */
  // alvo: { contato_id } ou { crm_id, entrevista_id }, mais nome e veiculo para preencher; aoEnviar(resultado)
  async function abrirEnvio(alvo) {
    abrirSheet(`<h2>Enviar modelo aprovado</h2><div class="meta" style="margin-bottom:10px">Vai pelo WhatsApp do Ari (${esc(alvo.nome || "cliente")}). Quando o cliente responder, o Ari continua a conversa.</div><div id="mdEnv"><div class="meta">Carregando os modelos…</div></div>`);
    const r = await status(false), el = document.getElementById("mdEnv"); if (!el) return;
    if (r.erro) { el.innerHTML = `<div class="notice bad">${esc(r.erro)}</div>`; return; }
    const ms = r.modelos.filter((m) => !m.auto), ok = ms.filter((m) => m.status === "APPROVED");
    if (!ok.length) { el.innerHTML = `<div class="notice warn">Nenhum modelo aprovado ainda. Veja a situação em Ari &gt; Ajustes &gt; Modelos de mensagem.</div>`; return; }
    const primeiro = String(alvo.nome || "").trim().split(/\s+/)[0] || "";
    const valor = { nome: primeiro, veiculo: String(alvo.veiculo || "").trim() };
    let sel = ok[0].nome;
    const desenhar = () => {
      const m = ok.find((x) => x.nome === sel);
      el.innerHTML = `<label class="f" for="mdSel">Modelo</label><select id="mdSel">${ms.map((x) => `<option value="${x.nome}" ${x.nome === sel ? "selected" : ""} ${x.status === "APPROVED" ? "" : "disabled"}>${esc(x.titulo)}${x.status === "APPROVED" ? "" : " (" + (SIT[x.status] || [x.status])[0].toLowerCase() + ")"}</option>`).join("")}</select>
        ${m.vars.map((v, i) => `<label class="f" for="mdV${i}">${ROT[v] || v}</label><input type="text" id="mdV${i}" data-v="${v}" maxlength="60" value="${esc(valor[v] || "")}">`).join("")}
        <div class="md-prev" id="mdPrev"></div>
        <button class="btn pri full" type="button" id="mdEnviar" style="margin-top:10px">Enviar pelo WhatsApp</button>`;
      const prev = () => { const p = document.getElementById("mdPrev"); if (p) p.innerHTML = `${esc(preencher(m.texto, m.vars.map((v) => valor[v] || "")))}${m.botoes.length ? `<div class="md-bts">${m.botoes.map((b) => `<span>${esc(b)}</span>`).join("")}</div>` : ""}`; };
      prev();
      el.querySelector("#mdSel").onchange = (e) => { sel = e.target.value; desenhar(); };
      el.querySelectorAll("input[data-v]").forEach((inp) => { inp.oninput = () => { valor[inp.dataset.v] = inp.value; prev(); }; });
      el.querySelector("#mdEnviar").onclick = async (e) => {
        const vars = m.vars.map((v) => String(valor[v] || "").trim());
        if (vars.some((v) => !v)) return toast("Preencha os campos do modelo.");
        e.target.disabled = true; e.target.textContent = "Enviando…";
        const x = await chamar({ acao: "modelo_enviar", modelo: m.nome, vars, contato_id: alvo.contato_id, crm_id: alvo.crm_id, entrevista_id: alvo.entrevista_id });
        if (x.erro) { toast(x.erro); e.target.disabled = false; e.target.textContent = "Enviar pelo WhatsApp"; return; }
        fecharSheet(); toast("Modelo enviado"); if (alvo.aoEnviar) alvo.aoEnviar(x);
      };
    };
    desenhar();
  }

  return { abrirEnvio, cardAjustes, acaoAjustes, status };
}

// estilos pequenos dos modelos (uma vez)
if (typeof document !== "undefined" && !document.getElementById("mdCss")) {
  const st = document.createElement("style"); st.id = "mdCss";
  st.textContent = `.md-it{padding:10px 0;border-bottom:1px solid rgba(127,127,127,.18)}.md-sit{flex:none;font-size:12px;padding:2px 8px;border-radius:99px;background:rgba(127,127,127,.18);white-space:nowrap}.md-sit.ok{background:rgba(40,170,90,.2)}.md-sit.warn{background:rgba(230,170,30,.22)}.md-sit.bad{background:rgba(220,60,60,.22)}.md-prev{margin-top:12px;padding:10px 12px;border-radius:10px;background:rgba(127,127,127,.12);white-space:pre-wrap;font-size:14px}.md-bts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.md-bts span{border:1px solid rgba(127,127,127,.35);border-radius:8px;padding:4px 10px;font-size:13px}`;
  document.head.appendChild(st);
}
