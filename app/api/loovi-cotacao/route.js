// Robô de cotação: abre o link de vendas do Jota na Loovi, preenche as etapas com os dados
// que o Ari coletou e devolve o link e o texto da proposta.
// Chamado pelo Supabase com { id, segredo }. Os dados ficam na tabela loovi_cotacoes e são apagados depois do uso.
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const URL_SB = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const rpc = async (fn, args) => {
  const r = await fetch(`${URL_SB}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(args),
  });
  return r.json().catch(() => null);
};

// campos conhecidos: pedaço do rótulo/placeholder -> chave nos dados do Ari
const CAMPOS = [
  [/nome/i, "nome_completo"], [/e-?mail/i, "email"], [/telefone|celular|whats/i, "telefone"], [/cpf/i, "cpf"],
  [/placa/i, "placa"], [/cep/i, "cep"], [/n[uú]mero|^n[º°]/i, "numero"], [/complemento/i, "complemento"],
];
const BOTAO = /avan[cç]ar|continuar|pr[oó]xim|cotar|ver (o )?pre[cç]o|ver proposta|confirmar|calcular/i;

async function estado(page) {
  return page.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const rot = (e) => [e.placeholder, e.getAttribute("aria-label"), e.name, e.id && document.querySelector(`label[for="${e.id}"]`)?.innerText, e.closest("label")?.innerText].filter(Boolean).join(" | ");
    return {
      url: location.href,
      texto: document.body.innerText.slice(0, 4000),
      campos: [...document.querySelectorAll("input, select, textarea")].filter(vis).map((e) => ({ tipo: e.type || e.tagName.toLowerCase(), rotulo: rot(e), vazio: !e.value })),
      botoes: [...document.querySelectorAll("button, a[role=button]")].filter(vis).map((b) => (b.innerText || "").trim()).filter(Boolean).slice(0, 20),
    };
  });
}

async function preencher(page, d) {
  const handles = await page.$$("input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea");
  let n = 0;
  for (const h of handles) {
    const info = await h.evaluate((e) => {
      const r = e.getBoundingClientRect();
      const rot = [e.placeholder, e.getAttribute("aria-label"), e.name, e.id && document.querySelector(`label[for="${e.id}"]`)?.innerText, e.closest("label")?.innerText].filter(Boolean).join(" ");
      return { vis: r.width > 0 && r.height > 0, rot, valor: e.value, off: e.disabled || e.readOnly };
    });
    if (!info.vis || info.off || info.valor) continue;
    const campo = CAMPOS.find(([re]) => re.test(info.rot));
    const v = campo && d[campo[1]];
    if (!v) continue;
    await h.click({ clickCount: 3 });
    await h.type(String(v), { delay: 25 });
    n++;
  }
  return n;
}

// listas de escolha (ex.: "Uso do veículo"): abre a lista e escolhe a opção pelo texto
async function escolher(page, d) {
  const uso = /aplicativo|uber|99|t[aá]xi|entrega|profission|motorista/i.test(d.uso || "") ? /profissional/i : /particular/i;
  const gatilhos = await page.$$("button[role=combobox], [role=combobox]");
  let n = 0;
  for (const g of gatilhos) {
    const info = await g.evaluate((e) => ({ txt: (e.innerText || "").trim(), rot: e.getAttribute("aria-label") || "", vis: e.getBoundingClientRect().width > 0 }));
    if (!info.vis) continue;
    if (!/uso/i.test(info.txt + " " + info.rot)) continue;
    if (/particular|profissional/i.test(info.txt)) continue; // já escolhido
    await g.click();
    await new Promise((r) => setTimeout(r, 500));
    const opcoes = await page.$$("[role=option]");
    for (const o of opcoes) {
      const t = await o.evaluate((e) => e.innerText || "");
      if (uso.test(t)) { await o.click(); n++; break; }
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  // reserva: lista nativa escondida
  if (!n) n += await page.evaluate((padrao) => {
    let k = 0;
    for (const sel of document.querySelectorAll("select")) {
      const op = [...sel.options].find((o) => new RegExp(padrao, "i").test(o.text));
      if (op && sel.value !== op.value) { sel.value = op.value; sel.dispatchEvent(new Event("change", { bubbles: true })); k++; }
    }
    return k;
  }, uso.source);
  return n;
}

// valor da mensalidade mostrado na tela da proposta
async function mensalidade(page) {
  return page.evaluate(() => {
    const m = document.body.innerText.match(/R\$\s*([\d.]+,\d{2})\s*\n?\s*\/\s*M[eê]s/i);
    return m ? Number(m[1].replace(/\./g, "").replace(",", ".")) : null;
  });
}
// marca os adicionais escolhidos pelo lead (colisão + terceiros + APP, vidros) na tela da proposta
async function marcarAdicionais(page, d) {
  const quer = { colisao: !!d.colisao, vidros: !!d.vidros };
  const log = [];
  for (const [chave, re] of [["colisao", "Colis[aã]o \\+ Terceiros"], ["vidros", "Vidros completos"]]) {
    const antes = await mensalidade(page);
    // elemento clicável mais próximo do texto do adicional
    const info = await page.evaluate((re, chave) => {
      const r = new RegExp(re, "i");
      const folhas = [...document.querySelectorAll("body *")].filter((e) => r.test(e.textContent || "") && ![...e.children].some((c) => r.test(c.textContent || "")));
      const ehChave = (x) => x.matches("[role=switch],[role=checkbox],input[type=checkbox],button[aria-pressed]") || (x.matches("button") && x.getAttribute("data-slot") !== "collapsible-trigger" && /^(checked|unchecked|on|off)$/.test(x.getAttribute("data-state") || ""));
      for (const f of folhas) {
        let el = f;
        for (let i = 0; i < 7 && el; i++, el = el.parentElement) {
          const cands = [...el.querySelectorAll("[role=switch],[role=checkbox],input[type=checkbox],button")].filter(ehChave);
          if (el.matches && ehChave(el)) cands.unshift(el);
          if (cands.length) {
            const alvo = cands[0];
            const marcado = alvo.matches("input") ? alvo.checked : ["checked", "on", "true"].includes(String(alvo.getAttribute("aria-checked") || alvo.getAttribute("data-state") || alvo.getAttribute("aria-pressed")));
            alvo.setAttribute("data-robo", chave);
            return { achou: true, marcado, tag: alvo.tagName, html: alvo.outerHTML.slice(0, 300) };
          }
        }
      }
      // não achou: devolve o bloco da tela para ajustar o robô
      const f = folhas[0]; let bloco = f; for (let i = 0; i < 4 && bloco && bloco.parentElement; i++) bloco = bloco.parentElement;
      return { achou: false, bloco: bloco ? bloco.outerHTML.slice(0, 2500) : null };
    }, re, chave);
    if (!info.achou) { log.push({ chave, achou: false, bloco: info.bloco }); continue; }
    let clicou = false;
    if (info.marcado !== quer[chave]) { await page.click(`[data-robo="${chave}"]`).catch(() => {}); clicou = true; await new Promise((r) => setTimeout(r, 1800)); }
    log.push({ chave, quer: quer[chave], estava: info.marcado, clicou, antes, depois: await mensalidade(page), tag: info.tag, html: info.html });
  }
  return log;
}

// espera até 12 s o botão de continuar ficar ativo (o site consulta a placa/CEP antes de liberar)
async function avancar(page) {
  for (let t = 0; t < 24; t++) {
    const bts = await page.$$("button, a[role=button]");
    for (const b of bts) {
      const ok = await b.evaluate((e, re) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && !e.disabled && e.getAttribute("aria-disabled") !== "true" && new RegExp(re, "i").test(e.innerText || "");
      }, BOTAO.source);
      if (ok) { await b.click(); return true; }
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function robo(link0, d) {
  const link = link0;
  const etapas = [];
  let browser;
  try {
    browser = await puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true, defaultViewport: { width: 412, height: 900 } });
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    // abrir o link do vendedor grava os cookies que deixam a cotação no nome do Jota
    await page.goto(link, { waitUntil: "networkidle2" });
    // só segue quando o site gravou o vendedor e o código da adesão (senão a Loovi usa a ativação padrão)
    let vend = null;
    for (let t = 0; t < 30 && !vend; t++) {
      const ck = await page.cookies();
      const s = ck.find((c) => c.name === "loovi-seller-id"), a = ck.find((c) => c.name === "loovi-adesao-codigo");
      if (s && a) vend = { vendedor: s.value, adesao: a.value };
      else await new Promise((r) => setTimeout(r, 500));
    }
    if (!vend) return { ok: false, erro: "o link não gravou o código do vendedor/adesão", etapas };
    const u = new URL(link);
    await page.goto(`${u.origin}/cotacao/seus-dados${u.search}`, { waitUntil: "networkidle2" });
    for (let passo = 0; passo < 8; passo++) {
      await new Promise((r) => setTimeout(r, 1200));
      const st = await estado(page);
      if (/\/proposta/.test(st.url) && !/demo/.test(st.url)) {
        await new Promise((r) => setTimeout(r, 2500)); // espera os valores carregarem
        const ckAntes = ((await page.cookies()).find((c) => c.name === "loovi-proposta-id") || {}).value || null;
        const reqs = [];
        const ouvir = (r) => { if (!/\.(js|css|png|jpg|webp|svg|woff2?)(\?|$)/.test(r.url()) && !/google|facebook|tiktok|clarity|segment|kwai|taboola|hy\.loovi/.test(r.url())) reqs.push(`${r.method()} ${r.url().slice(0, 160)}${r.headers()["next-action"] ? " [server action]" : ""}`); };
        page.on("request", ouvir);
        const adicionais = await marcarAdicionais(page, d);
        await new Promise((r) => setTimeout(r, 2500));
        page.off("request", ouvir);
        const ckDepois = ((await page.cookies()).find((c) => c.name === "loovi-proposta-id") || {}).value || null;
        etapas.push({ momento: "rede ao marcar adicionais", reqs: reqs.slice(0, 30), ckAntes, ckDepois });
        await page.waitForNetworkIdle({ idleTime: 800, timeout: 8000 }).catch(() => {});
        etapas.push({ momento: "adicionais", adicionais });
        const fim = await estado(page);
        const ck = (await page.cookies()).filter((c) => /proposta|adesao|seller/i.test(c.name)).map((c) => ({ nome: c.name, valor: c.value }));
        const propostaId = (ck.find((c) => c.nome === "loovi-proposta-id") || {}).valor || null;
        etapas.push({ ...fim, campos: undefined });
        const link = propostaId ? `${new URL(link0).origin}/cotacao/proposta/cliente/${propostaId}?v=novo` : null;
        return { ok: true, proposta_url: link || fim.url, proposta_id: propostaId, mensalidade: await mensalidade(page), texto: fim.texto, cookies: ck, vendedor: vend, etapas };
      }
      if (/veiculo-nao-aceito|\/erro/.test(st.url)) return { ok: false, erro: /veiculo-nao-aceito/.test(st.url) ? "veículo não aceito" : "a Loovi mostrou erro", texto: st.texto, etapas: [...etapas, st] };
      const preenchidos = await preencher(page, d);
      await new Promise((r) => setTimeout(r, 2500)); // o site consulta placa/CEP e mostra mais perguntas
      const escolhidos = await escolher(page, d);
      const segunda = await preencher(page, d); // campos que apareceram depois (ex.: número após o CEP)
      etapas.push({ ...st, preenchidos: preenchidos + segunda, escolhidos });
      const antes = page.url();
      await new Promise((r) => setTimeout(r, 600));
      if (!(await avancar(page))) {
        const depois = await estado(page); // o que apareceu depois de preencher (para ajustar o robô)
        return { ok: false, erro: "não achei o botão para continuar", etapas: [...etapas, { ...depois, momento: "depois de preencher" }] };
      }
      await page.waitForFunction((a) => location.href !== a, { timeout: 12000 }, antes).catch(() => {});
    }
    return { ok: false, erro: "não chegou na proposta", etapas };
  } catch (e) {
    return { ok: false, erro: String(e?.message || e).slice(0, 300), etapas };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

export async function POST(req) {
  const { id, segredo } = await req.json().catch(() => ({}));
  if (!id || !segredo) return Response.json({ erro: "pedido inválido" }, { status: 400 });
  const job = await rpc("loovi_cotacao_pegar", { p_segredo: segredo, p_id: id });
  if (!job || !job.entrada || !job.link) return Response.json({ erro: "proibido" }, { status: 403 });
  const d = { ...job.entrada };
  if (d.telefone) d.telefone = String(d.telefone).replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  for (const k of ["cpf", "cep"]) if (d[k]) d[k] = String(d[k]).replace(/\D/g, "");
  const r = await robo(job.link, d);
  await rpc("loovi_cotacao_salvar", { p_segredo: segredo, p_id: id, p_res: r });
  return Response.json({ ok: r.ok, erro: r.erro || null });
}
