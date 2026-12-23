// Robô de cotação: abre o link de vendas do Jota na Loovi, preenche as etapas com os dados
// que o Ari coletou e devolve o link e o texto da proposta.
// Chamado pelo Supabase com { id, segredo }. Os dados ficam na tabela loovi_cotacoes e são apagados depois do uso.
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 100;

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

// preços da tela da proposta: base (sem adicionais), adicionais e ativação
const num = (t) => (t ? Number(String(t).replace(/\./g, "").replace(",", ".")) : null);
function lerValores(t) {
  const m = (re) => { const x = t.match(re); return x ? num(x[1]) : null; };
  return {
    base: m(/R\$\s*([\d.]+,\d{2})\s*\n?\s*\/\s*M[eê]s/i),
    colisao: m(/Colis[aã]o[^\n]*\n\s*\+\s*R\$\s*([\d.]+,\d{2})/i),
    vidros: m(/Vidros[^\n]*\n\s*\+\s*R\$\s*([\d.]+,\d{2})/i),
    ativacao: m(/ativa[cç][aã]o\s*\n?\s*R\$\s*([\d.]+,\d{2})/i),
  };
}
function lerVeiculo(t) {
  const x = t.match(/Meu plano\s*\n\s*(.+?)\s+-\s+[A-Z0-9]{7}/i);
  return x ? x[1].trim() : "";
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

/* ---------- link para contratar (tela de pagamento da Loovi, já com as coberturas escolhidas) ---------- */
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
// marca ou desmarca um adicional na tela da proposta
async function marcar(page, chave, re, quer) {
  const estava = await page.evaluate((re, chave) => {
    const r = new RegExp(re, "i");
    const folhas = [...document.querySelectorAll("body *")].filter((e) => r.test(e.textContent || "") && ![...e.children].some((c) => r.test(c.textContent || "")));
    for (const f of folhas) {
      let el = f;
      for (let i = 0; i < 7 && el; i++, el = el.parentElement) {
        const c = el.querySelector("[role=checkbox],[role=switch],input[type=checkbox]");
        if (!c) continue;
        c.setAttribute("data-robo", chave);
        return c.matches("input") ? c.checked : c.getAttribute("aria-checked") === "true";
      }
    }
    return null;
  }, re, chave);
  if (estava === null) return false;
  if (estava !== quer) { await page.click(`[data-robo="${chave}"]`); await espera(1200); }
  return page.evaluate((chave, quer) => { const c = document.querySelector(`[data-robo="${chave}"]`); return !!c && (c.matches("input") ? c.checked : c.getAttribute("aria-checked") === "true") === quer; }, chave, quer);
}
// o link só vale se a tela de pagamento mostrar as mesmas coberturas e os mesmos valores do PDF
function conferirCheckout(t, e, c, ativacao) {
  const valor = (re) => { const x = t.match(re); return x ? num(x[1]) : null; };
  const resumo = (t.split(/Resumo da contrata[cç][aã]o/i)[1] || "").split(/Resumo da compra/i)[0];
  if (!resumo) return "não achei o resumo da contratação";
  if (/Colis[aã]o/i.test(resumo) !== e.colisao) return "a colisão ficou diferente do escolhido";
  if (/Vidros/i.test(resumo) !== e.vidros) return "os vidros ficaram diferentes do escolhido";
  const compra = t.split(/Resumo da compra/i)[1] || "";
  t = compra;
  if (valor(/Mensalidade\s*R\$\s*([\d.]+,\d{2})/i) !== c.mensal) return "a mensalidade ficou diferente do PDF";
  if (valor(/ativa[cç][aã]o\s*R\$\s*([\d.]+,\d{2})/i) !== ativacao) return "a ativação ficou diferente do PDF";
  if (valor(/Total:?\s*R\$\s*([\d.]+,\d{2})/i) !== c.primeiro) return "o total ficou diferente do PDF";
  return "";
}
// marca as coberturas, clica em Contratar e para na tela de pagamento: nada é aceito, preenchido nem pago aqui
async function linkContratar(page, d, valores) {
  const e = { colisao: !!d.colisao, vidros: !!d.vidros };
  try {
    if (!(await marcar(page, "colisao", "Colis[aã]o \\+ Terceiros", e.colisao))) return { erro: "não consegui marcar a colisão" };
    if (!(await marcar(page, "vidros", "Vidros completos", e.vidros))) return { erro: "não consegui marcar os vidros" };
    const achou = await page.evaluate(() => {
      const b = [...document.querySelectorAll("button, a")].find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !x.disabled && /^\s*contratar\s*$/i.test(x.innerText || ""); });
      if (b) b.setAttribute("data-robo", "contratar");
      return !!b;
    });
    if (!achou) return { erro: "não achei o botão Contratar" };
    await page.click('[data-robo="contratar"]');
    await page.waitForFunction(() => /\/checkout\/[\w.-]{20,}/.test(location.pathname) && /Resumo da compra[\s\S]*Total/i.test(document.body.innerText), { timeout: 20000 });
    await espera(800);
    const { texto, url } = await page.evaluate(() => ({ texto: document.body.innerText, url: location.origin + location.pathname }));
    const difere = conferirCheckout(texto, e, calcular(valores, e), valores.ativacao);
    return difere ? { erro: difere } : { url };
  } catch (err) { return { erro: String(err?.message || err).slice(0, 200) }; }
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
        const fim = await estado(page);
        const valores = lerValores(fim.texto);
        const ck = (await page.cookies()).find((c) => c.name === "loovi-proposta-id");
        etapas.push({ url: fim.url, momento: "proposta" });
        if (!valores.base || !valores.ativacao) return { ok: false, erro: "não consegui ler os valores da proposta", texto: fim.texto, etapas };
        // se o link falhar, a proposta sai do mesmo jeito e o Jota gera o link no Escritório Virtual
        const ct = await linkContratar(page, d, valores);
        return { ok: true, checkout: ct.url || null, checkout_erro: ct.erro || null, valores, veiculo: lerVeiculo(fim.texto), proposta_id: ck ? ck.value : null, vendedor: vend, etapas };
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

/* ---------- PDF da proposta (visual parecido com a proposta da Loovi, assinado pelo Executivo) ---------- */
const EXEC = { nome: "Jonathas Antonio de Araujo", titulo: "Jota Araújo" };
// telefone do Ari (vem da função do WhatsApp): "+55 32 99999-9999" -> "(32) 99999-9999"
const telFmt = (t) => { const d = String(t || "").replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, ""); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : ""; };
const brl = (v) => "R$ " + Number(v || 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function planoNome(e) { return e.colisao && e.vidros ? "Completo" : e.colisao ? "Melhor custo-benefício" : e.vidros ? "Intermediário" : "Básico"; }
function calcular(v, e) {
  const mensal = Math.round((v.base + (e.colisao ? v.colisao || 0 : 0) + (e.vidros ? v.vidros || 0 : 0)) * 100) / 100;
  return { mensal, primeiro: Math.round((mensal + v.ativacao) * 100) / 100 };
}
function htmlProposta(p) {
  const { v, e, c } = p, tel = telFmt(p.tel);
  const linhaAd = (ok, nome, val) => (ok ? `<div class="linha"><span>${nome}</span><b>${brl(val)}</b></div>` : "");
  const cob = (tit, sub, itens, tag = "Incluído") => `<div class="cob"><div class="cab"><div><h4>${tit}</h4><div class="sub">${sub}</div></div><span class="chip">✓ ${tag}</span></div><ul>${itens.map((i) => `<li>${i}</li>`).join("")}</ul></div>`;
  const legal = "CW Technology Ltda. (Loovi), CNPJ nº 34.504.257/0001-00, Rua Queluzita, nº 34, sala 1801, Bloco 02, Belo Horizonte/MG, CEP 31920-011, é representante de seguros da LTI Seguros S.A. (CNPJ nº 47.006.254/0001-80), nos termos da Resolução CNSP nº 431/2021. A Loovi não é seguradora e não assume os riscos das coberturas. Os seguros são subscritos pela LTI Seguros S.A., autorizada a funcionar pela Susep, a quem cabe a decisão sobre aceitação do risco, regulação e liquidação de sinistros. A Loovi e a LTI Seguros S.A. integram o mesmo grupo econômico. O controlador da seguradora detém, direta ou indiretamente, o controle da Loovi. A Loovi é remunerada pela LTI Seguros S.A. pela atividade de representação. O registro do produto é automático e não representa aprovação ou recomendação por parte da Susep. A aceitação da proposta está sujeita à análise do risco. Processo Susep nº 15414.662276/2026-39. Situação cadastral da seguradora em https://www.gov.br/susep/pt-br.";
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap" rel="stylesheet"><style>
@page{size:A4;margin:0}*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Poppins,sans-serif;color:#141a2e;font-size:10pt;line-height:1.45}
.pg{width:210mm;height:297mm;padding:14mm 12mm 12mm;position:relative;page-break-after:always;overflow:hidden}.pg:last-child{page-break-after:auto}
.top{display:flex;align-items:center;gap:10px;margin-bottom:16px}.top b{font-size:12pt;font-weight:700}.top b span{color:#5468ef;font-weight:600}
.top i{font-style:normal;font-size:8.5pt;color:#5f6680;border-left:1px solid #cfd5e6;padding-left:10px}
.ola{color:#5f6680;margin-bottom:6px}h1{font-size:23pt;font-weight:600;line-height:1.12}h1 span{color:#5468ef;display:block}
.desc{color:#5f6680;font-size:9.5pt;margin:8px 0 12px}
.dados{border-top:1px solid #e3e7f1;border-bottom:1px solid #e3e7f1;padding:10px 0;margin-bottom:16px;font-size:9.5pt}.dados span{color:#5f6680;margin-right:5px}.dados b{margin-right:14px;font-weight:600}
.card{background:#f6f8fd;border:1px solid #dfe5f3;border-radius:14px;padding:16px 18px;margin-bottom:14px}.etq{font-size:8.5pt;color:#5468ef}.card h2{font-size:14pt;font-weight:500;margin:4px 0 2px}
.mens{font-size:8.5pt;color:#5f6680;margin-top:10px}.valor{font-size:26pt;font-weight:600}.valor small{font-size:14pt;font-weight:400;color:#5f6680}
.linha{display:flex;justify-content:space-between;font-size:9pt;color:#5f6680;padding:3px 0}.linha b{color:#141a2e;font-weight:600}.sep{border-top:1px solid #dfe5f3;margin:10px 0 6px}
.total{background:#fff;border:1px solid #dfe5f3;border-radius:10px;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;margin-top:8px}.total b{font-size:10.5pt;font-weight:600}.total small{display:block;font-size:8pt;color:#5f6680}.total .v{font-size:14pt;font-weight:600}
.quando{font-size:8.5pt;color:#5f6680;margin-top:10px}.quando b{color:#141a2e;font-weight:600}
.nota{background:#f6f8fd;border:1px solid #dfe5f3;border-radius:12px;padding:12px 16px;margin-bottom:14px}.nota b{font-size:10.5pt;font-weight:600}.nota p{font-size:8.5pt;color:#5f6680;margin-top:3px}
.h3t{font-size:8.5pt;color:#5f6680;margin-bottom:4px}.big{font-size:17pt;font-weight:600;line-height:1.15;display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px}
.chip{font-size:8pt;font-weight:500;color:#1e8a4e;background:#e8f7ee;border-radius:6px;padding:3px 9px;white-space:nowrap}
.cob{background:#fff;border:1px solid #dfe5f3;border-radius:12px;padding:12px 16px;margin-bottom:10px}.cob .cab{display:flex;justify-content:space-between;align-items:flex-start}
.cob h4{font-size:11pt;font-weight:600}.cob .sub{font-size:8.5pt;color:#5468ef}.cob ul{list-style:none;font-size:9pt;margin-top:4px}.cob li{padding-left:16px;position:relative;margin:2px 0}.cob li:before{content:"✓";position:absolute;left:0;color:#5468ef;font-weight:700}
.secao{font-size:8pt;letter-spacing:.8px;color:#5f6680;margin:12px 0 8px}
.passos{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:10px 0 16px}.passo{background:#f6f8fd;border:1px solid #dfe5f3;border-radius:12px;padding:12px 14px}
.passo .n{display:inline-block;width:20px;height:20px;border-radius:50%;background:#5468ef;color:#fff;font-size:9pt;text-align:center;line-height:20px;margin-right:6px}.passo b{font-size:10pt}.passo p{font-size:8.5pt;color:#5f6680;margin:4px 0}.passo .v{font-size:13pt;font-weight:600}
.exec{background:#141a2e;color:#fff;border-radius:14px;padding:14px 18px;display:flex;justify-content:space-between;align-items:center}.exec small{color:#b9c0ff;font-size:8pt;letter-spacing:.6px}.exec b{display:block;font-size:12pt;font-weight:600}.exec p{font-size:8.5pt;color:#cfd3e6;max-width:105mm}.exec .tel{font-size:14pt;font-weight:600;white-space:nowrap}
.fim{font-size:11pt;font-weight:600;margin:14px 0 6px}.legal{position:absolute;bottom:9mm;left:12mm;right:12mm;font-size:6.2pt;color:#7a8299;line-height:1.35}
</style></head><body>
<section class="pg">
  <div class="top"><b>${EXEC.titulo} <span>| Executivo Loovi</span></b><i>Sua proposta</i></div>
  <p class="ola">Preparada para você, ${esc(p.nome)}.</p>
  <h1>Seu carro. Seus planos.<span>Sua cobertura.</span></h1>
  <p class="desc">Confira a cobertura escolhida para o seu veículo, os valores e o próximo passo.</p>
  <div class="dados"><span>Cliente</span><b>${esc(p.nome)}</b><span>Veículo</span><b>${esc(p.veiculo)}</b><span>Placa</span><b>${esc(p.placa)}</b></div>
  <div class="card"><div class="etq">Sua escolha · ${esc(planoNome(e))}</div><h2>Cobertura para o seu veículo</h2><div style="font-size:8.5pt;color:#5f6680">Assinatura mensal · Uso ${esc(p.uso)}</div>
    <div class="mens">Mensalidade</div><div class="valor">${brl(c.mensal)} <small>/mês</small></div><div class="sep"></div>
    <div class="linha"><span>Proteção base (roubo, furto, assistência 24h e carro reserva)</span><b>${brl(v.base)}</b></div>
    ${linhaAd(e.colisao, "Colisão completa + Terceiros + APP", v.colisao)}${linhaAd(e.vidros, "Vidros completos", v.vidros)}
    <div class="sep"></div><div class="linha"><span>1ª mensalidade</span><b>${brl(c.mensal)}</b></div><div class="linha"><span>Ativação (cobrada uma vez)</span><b>${brl(v.ativacao)}</b></div>
    <div class="total"><div><b>Total do primeiro pagamento</b><small>1ª mensalidade + ativação</small></div><div class="v">${brl(c.primeiro)}</div></div>
    <div class="quando">Valores calculados em <b>${esc(p.quando)}</b> (horário de Brasília).</div></div>
  <div class="nota"><b>Valores calculados para você.</b><p>Os valores foram calculados no sistema da Loovi com os dados do seu veículo. Seu executivo confirma tudo com você antes da contratação.</p></div>
  <div class="h3t">Seu plano, por dentro</div><div class="big"><div>Mais segurança.<br>Menos imprevistos.</div></div>
  ${cob("Roubo, furto e perda total", "Cobertura para o seu patrimônio", ["Indenização integral pela Tabela FIPE até o limite contratado.", "100% de indenização para Uber, táxi e entregas.", "70% de indenização para PCD, modificados, rebaixados ou de leilão."])}
</section>
<section class="pg">
  <div class="top"><b>${EXEC.titulo} <span>| Executivo Loovi</span></b><i>Sua proposta</i></div>
  ${cob("Assistência 24 horas", "Reboque de até 400 km", ["Atendimento via 0800.", "Reboque de até 400 km.", "Hospedagem para até 5 pessoas.", "Chaveiro, panes elétricas e mecânicas e falta de combustível.", "Troca de pneus em emergências e recarga de bateria."])}
  ${cob("Carro reserva", "Até 7 dias", ["Disponibilidade e acionamento conforme as condições da cobertura contratada."])}
  ${e.colisao || e.vidros ? '<div class="secao">SERVIÇOS ADICIONAIS SELECIONADOS</div>' : ""}
  ${e.colisao ? cob("Colisão completa + Terceiros + APP", "Incluída na sua escolha", ["Colisão e fenômenos naturais pela Tabela FIPE, até o limite contratado.", "Até R$ 100.000 para danos materiais e corporais a terceiros.", "R$ 10.000 por morte ou invalidez de passageiros + até R$ 3.000 de despesas hospitalares.", "Franquia de 5% para leves nacionais, 8% para transporte profissional e camionetas e 10% para importados."]) : ""}
  ${e.vidros ? cob("Vidros completos", "Adicional incluído", ["Troca ou reparo de para-brisa, vidros laterais e traseiro, retrovisores, lanternas e faróis."]) : ""}
  <p style="font-size:8pt;color:#5f6680;margin:4px 0 12px">Coberturas, limites, carências e condições comerciais seguem o contrato confirmado na contratação.</p>
  <div class="h3t">Sem letras pequenas nos valores</div><div class="big" style="margin-bottom:4px">Saiba o que você paga.</div>
  <div class="passos"><div class="passo"><span class="n">1</span><b>Na contratação</b><p>1ª mensalidade ${brl(c.mensal)} + ativação ${brl(v.ativacao)}</p><div class="v">${brl(c.primeiro)}</div></div>
    <div class="passo"><span class="n">2</span><b>A partir do segundo mês</b><p>Mensalidade regular. A ativação não se repete.</p><div class="v">${brl(c.mensal)}/mês</div></div></div>
  <div class="exec"><div><small>SEU EXECUTIVO LOOVI</small><b>${EXEC.nome}</b><p>Quer entender uma cobertura ou contratar? Fale direto com quem preparou esta proposta para você.</p></div><div class="tel">${tel ? "WhatsApp " + tel : "Responda nesta conversa"}</div></div>
  <p class="fim">Seu próximo caminho começa com uma boa escolha.</p>
  <div class="legal">* Seguros garantidos pela LTI Seguros S.A., uma empresa do Grupo Loovi. ${legal}</div>
</section></body></html>`;
}
async function gerarPdf(html) {
  const browser = await puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle0", timeout: 15000 }).catch(() => {});
    const buf = await page.pdf({ format: "A4", printBackground: true });
    return Buffer.from(buf).toString("base64");
  } finally { await browser.close().catch(() => {}); }
}
const mascaraPlaca = (p) => { const x = String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); return x.length === 7 ? `${x.slice(0, 3)} ••${x.slice(5)}` : x; };

export async function POST(req) {
  const { id, segredo, tel: telAri } = await req.json().catch(() => ({}));
  if (!id || !segredo) return Response.json({ erro: "pedido inválido" }, { status: 400 });
  const job = await rpc("loovi_cotacao_pegar", { p_segredo: segredo, p_id: id });
  if (!job || !job.entrada || !job.link) return Response.json({ erro: "proibido" }, { status: 403 });
  const d = { ...job.entrada };
  if (d.telefone) d.telefone = String(d.telefone).replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  for (const k of ["cpf", "cep"]) if (d[k]) d[k] = String(d[k]).replace(/\D/g, "");
  const e = { colisao: !!d.colisao, vidros: !!d.vidros };
  // conversa de teste: não cota na Loovi, usa valores de exemplo (ativação real do link)
  const r = d.simular
    ? { ok: true, simulado: true, valores: { base: 202.9, colisao: 278, vidros: 39, ativacao: Number(d.ativacao_link) || 399.9 }, veiculo: d.veiculo || "VEÍCULO DE TESTE" }
    : await robo(job.link, d);
  let pdf = null;
  if (r.ok) {
    const c = calcular(r.valores, e);
    r.escolha = e; r.plano = planoNome(e); r.calculo = c;
    const quando = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date());
    try {
      pdf = await gerarPdf(htmlProposta({ v: r.valores, e, c, nome: String(d.nome || d.nome_completo || "").trim().split(/\s+/)[0] || "cliente", veiculo: r.veiculo || d.veiculo || "", placa: mascaraPlaca(d.placa), uso: /aplicativo|uber|99|t[aá]xi|entrega|profission|motorista/i.test(d.uso || "") ? "profissional" : "particular", quando, tel: telAri }));
    } catch (err) { r.ok = false; r.erro = "não consegui montar o PDF: " + String(err?.message || err).slice(0, 200); }
  }
  await rpc("loovi_cotacao_salvar", { p_segredo: segredo, p_id: id, p_res: r });
  return Response.json({ ok: r.ok, erro: r.erro || null, valores: r.valores || null, plano: r.plano || null, calculo: r.calculo || null, veiculo: r.veiculo || null, checkout: r.checkout || null, checkout_erro: r.checkout_erro || null, pdf });
}
