// Página pública de cotação para o tráfego pago (Meta). Fluxo separado do /r/[nome].
import { sb } from "./supabase";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const $ = s => document.querySelector(s);
const TURNSTILE_SITEKEY = "0x4AAAAAAGA10vNXSdtw_V6J";
const PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID || "").trim();
const REGIAO = "Juiz de Fora e região";
const LEGAL = "*Valores de referência. Coberturas e preço variam conforme o veículo, o CEP e o plano contratado. A Loovi (CNPJ 34.504.257/0001-00) é uma representante de seguros da LTI Seguros S.A (CNPJ 47.006.254/0001-80). A LTI Seguros é participante da 2ª edição do Sandbox Regulatório da SUSEP, tendo seu plano de seguros registrado sob o nº 15414.649321/2021-55. A Loovi e a LTI Seguros S.A. fazem parte do mesmo grupo econômico, sendo ambas controladas (de forma direta ou indireta) pela mesma sociedade holding.";

let slug = "", info = null, tela = "form", erro = "", enviando = false, tsToken = "", tsId = null, tsCarregando = null, utm = {};

const iniciais = n => String(n||"?").trim().split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0].toUpperCase()).join("") || "?";
const primeiro = n => String(n||"").trim().split(/\s+/)[0] || "";

// Meta Pixel: só carrega se a variável existir
function pixel(){
  if(!PIXEL_ID || typeof window === "undefined" || window.fbq) return;
  const n = window.fbq = function(){ n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
  if(!window._fbq) window._fbq = n;
  n.push = n; n.loaded = true; n.version = "2.0"; n.queue = [];
  const t = document.createElement("script"); t.async = true; t.src = "https://connect.facebook.net/en_US/fbevents.js";
  document.head.appendChild(t);
  window.fbq("init", PIXEL_ID);
  window.fbq("track", "PageView");
}
const evento = nome => { try{ if(PIXEL_ID && window.fbq) window.fbq("track", nome); }catch(e){} };

function carregarTurnstile(){
  if(window.turnstile) return Promise.resolve(window.turnstile);
  if(!tsCarregando) tsCarregando = new Promise(ok=>{ const sc=document.createElement("script"); sc.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; sc.async=true; sc.onload=()=>ok(window.turnstile); sc.onerror=()=>ok(null); document.head.appendChild(sc); });
  return tsCarregando;
}
async function montarTurnstile(){
  const el = $("#cq-ts"); if(!el) return;
  const ts = await carregarTurnstile(); if(!ts || !$("#cq-ts")) return;
  tsToken = "";
  try{ if(tsId!=null) ts.remove(tsId); }catch(e){}
  tsId = ts.render("#cq-ts", { sitekey:TURNSTILE_SITEKEY, language:"pt-br", theme:"light", size:"flexible",
    callback:t=>{ tsToken=t; }, "expired-callback":()=>{ tsToken=""; }, "error-callback":()=>{ tsToken=""; } });
}

const mascaraWhats = v => { const d = String(v).replace(/\D/g,"").slice(0,11); if(d.length<=2) return d.length?"("+d:""; if(d.length<=7) return `(${d.slice(0,2)}) ${d.slice(2)}`; return `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`; };
const limpaPlaca = v => String(v).toUpperCase().replace(/[^A-Z0-9]/g,"").slice(0,7);
const placaOk = p => /^[A-Z]{3}[0-9]{4}$/.test(p) || /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/.test(p);
const fmtPlaca = p => p;

function lerUtm(){
  const q = new URLSearchParams(location.search), o = {};
  for(const k of ["utm_source","utm_medium","utm_campaign","utm_content","utm_term","fbclid"]){ const v = q.get(k); if(v) o[k] = v.slice(0,200); }
  return o;
}

const ICO_ZAP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 20.5l1.7-5.4A8.4 8.4 0 1 1 21 11.5z"/></svg>';
const avatarExec = c => c.foto ? `<img class="cq-av" src="${esc(c.foto)}" alt="" decoding="async" onerror="var s=document.createElement('span');s.className='cq-av cq-ini';s.textContent='${esc(iniciais(c.nome))}';this.replaceWith(s)">` : `<span class="cq-av cq-ini" aria-hidden="true">${esc(iniciais(c.nome))}</span>`;
const hero = (titulo) => `<div class="cq-hero"><div class="cq-hero-in"><img class="cq-logo" src="/loovi-logo-branco.png" alt="Loovi" width="190" height="31">${titulo ? `<h1>Faça sua cotação de seguro auto</h1><p class="cq-hsub">Planos a partir de <span class="cq-preco">R$&nbsp;99,90/mês*</span><br>Sem análise de perfil do condutor.</p>` : ""}</div></div>`;
const execCard = () => { const c = info.consultor || {}; return `<div class="cq-exec">${avatarExec(c)}<div><b>${esc(c.nome)} | ${esc(c.titulo || "Executivo Loovi")}</b><span>${REGIAO}</span></div></div><p class="cq-aviso">Página de um Executivo Loovi. Não é a página oficial da Loovi.</p>`; };
const rodape = () => `<footer class="cq-foot"><p>${esc(LEGAL)}</p></footer>`;

function render(){
  const app = $("#cq"); if(!app) return;
  const c = info.consultor || {};
  if(tela === "off"){
    app.innerHTML = `${hero(false)}<div class="cq-w"><div class="cq-card cq-pull"><h2>Link indisponível</h2><p class="cq-sub">Esta página não está mais ativa. Fale com quem te enviou o anúncio.</p></div></div>`; return;
  }
  if(tela === "ok"){
    const msg = encodeURIComponent("Oi Jota, vim pelo anúncio e quero minha cotação de seguro auto.");
    const tel = String(c.tel || "32999819954").replace(/^55/, "");
    const zap = `https://wa.me/55${tel}?text=${msg}`;
    app.innerHTML = `${hero(false)}<div class="cq-w"><section class="cq-card cq-pull cq-okc"><div class="cq-check" aria-hidden="true">✓</div><h2>Recebi seus dados!</h2>
      <p class="cq-sub">${esc(primeiro(c.nome) || "Seu executivo")} vai te chamar no WhatsApp com a sua cotação. Para ir mais rápido, você também pode fazer agora:</p>
      <a class="cq-btn" href="${esc(info.loovi || "#")}" target="_blank" rel="noopener">Fazer minha cotação agora</a>
      <a class="cq-btn cq-btn2" href="${esc(zap)}" target="_blank" rel="noopener">${ICO_ZAP}<span>Prefiro falar no WhatsApp</span></a></section>
      ${execCard()}${rodape()}</div>`;
    return;
  }
  app.innerHTML = `${hero(true)}<div class="cq-w">${`<div class="cq-pull">${execCard().split('<p class="cq-aviso">')[0]}</div><p class="cq-aviso">Página de um Executivo Loovi. Não é a página oficial da Loovi.</p>`}
    <section class="cq-card">
    <form id="cqForm" novalidate>
      <label class="cq-l" for="cqNome">Nome</label>
      <input id="cqNome" name="nome" type="text" autocomplete="name" maxlength="80" placeholder="Seu nome" required>
      <label class="cq-l" for="cqZap">WhatsApp</label>
      <input id="cqZap" name="whats" type="text" inputmode="tel" autocomplete="tel-national" placeholder="(00) 00000-0000" maxlength="15" required>
      <label class="cq-l" for="cqPlaca">Placa do carro</label>
      <input id="cqPlaca" name="placa" type="text" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ABC1D23" maxlength="8" required>
      <label class="cq-chk"><input type="checkbox" id="cqLgpd"><i class="cq-box" aria-hidden="true"></i><span>Autorizo o ${esc(c.nome)}, ${esc(c.titulo || "Executivo Loovi")}, a entrar em contato pelo WhatsApp para enviar minha cotação.</span></label>
      <div id="cq-ts" class="cq-ts"></div>
      <p class="cq-err" id="cqErr" role="alert">${esc(erro)}</p>
      <button class="cq-btn" id="cqEnviar" type="submit">Ver minha cotação <span aria-hidden="true">→</span></button>
    </form></section>
    <ol class="cq-passos"><li><b>1</b><span>Preencha os 3 campos</span></li><li><b>2</b><span>Receba a cotação no WhatsApp</span></li></ol>
    ${rodape()}</div>`;
  montarTurnstile();
}

async function enviar(ev){
  ev.preventDefault();
  if(enviando) return;
  const nome = $("#cqNome").value.trim(), w = $("#cqZap").value.replace(/\D/g,""), pl = limpaPlaca($("#cqPlaca").value), ok = $("#cqLgpd").checked;
  const setErr = m => { erro = m; const e = $("#cqErr"); if(e) e.textContent = m; };
  if(nome.length < 2) return setErr("Informe seu nome.");
  if(w.length < 10 || w.length > 11 || /^(\d)\1+$/.test(w)) return setErr("Informe um WhatsApp válido com DDD.");
  if(!placaOk(pl)) return setErr("Informe uma placa válida (ex.: ABC1D23 ou ABC-1234).");
  if(!ok) return setErr("Marque a autorização para receber a cotação pelo WhatsApp.");
  if(!tsToken) return setErr("Aguarde a verificação de segurança terminar e toque de novo.");
  setErr(""); enviando = true;
  const b = $("#cqEnviar"); if(b){ b.disabled = true; b.textContent = "Enviando…"; }
  let r = null;
  try{ r = await sb.functions.invoke("responder-link", { body:{ slug, token:tsToken, anuncio:true, p:{ nome, whats:w, placa:pl, consent:true, utm } } }); }catch(e){}
  const d = r && r.data;
  enviando = false;
  if(d && d.ok){ evento("Lead"); tela = "ok"; render(); window.scrollTo(0,0); return; }
  erro = (d && d.erro) || "Não foi possível enviar agora. Tente de novo em instantes.";
  render();
  $("#cqNome").value = nome; $("#cqZap").value = mascaraWhats(w); $("#cqPlaca").value = fmtPlaca(pl); $("#cqLgpd").checked = true;
}

export async function iniciarCotacao(s){
  slug = s; utm = lerUtm(); pixel();
  const { data } = await sb.rpc("cotacao_info", { p_slug: slug });
  if(!data || !data.ok){ info = { consultor:{} }; tela = "off"; render(); return; }
  info = data; tela = "form"; render();
  const app = $("#cq");
  app.addEventListener("input", e => {
    if(e.target.id === "cqZap") e.target.value = mascaraWhats(e.target.value);
    if(e.target.id === "cqPlaca") e.target.value = fmtPlaca(limpaPlaca(e.target.value));
  });
  app.addEventListener("submit", e => { if(e.target.id === "cqForm") enviar(e); });
}
