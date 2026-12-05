// Página pública de cotação para o tráfego pago (Meta). Fluxo separado do /r/[nome].
import { sb } from "./supabase";
import { FLOW } from "./link";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const $ = s => document.querySelector(s);
const TURNSTILE_SITEKEY = "0x4AAAAAAGA10vNXSdtw_V6J";
const PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID || "").trim();
const REGIAO = "Juiz de Fora e região";
const LEGAL = "*Valores de referência. Coberturas e preço variam conforme o veículo, o CEP e o plano contratado. A Loovi (CNPJ 34.504.257/0001-00) é uma representante de seguros da LTI Seguros S.A (CNPJ 47.006.254/0001-80). A LTI Seguros é participante da 2ª edição do Sandbox Regulatório da SUSEP, tendo seu plano de seguros registrado sob o nº 15414.649321/2021-55. A Loovi e a LTI Seguros S.A. fazem parte do mesmo grupo econômico, sendo ambas controladas (de forma direta ou indireta) pela mesma sociedade holding.";

let slug = "", info = null, tela = "form", erro = "", enviando = false, tsToken = "", tsId = null, tsCarregando = null, utm = {}, leadId = null, ps = null, psHist = [];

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
  tsId = ts.render("#cq-ts", { sitekey:TURNSTILE_SITEKEY, language:"pt-br", theme:"light", size:"flexible", appearance:"interaction-only",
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
const hero = (titulo, quem) => { const c = info.consultor || {}; return `<div class="cq-hero${titulo ? "" : " mini"}"><div class="cq-hero-in"><img class="cq-logo" src="/loovi-logo-branco.png" alt="Loovi" width="190" height="31">${quem ? `<div class="cq-quem">${avatarExec(c)}<div class="cq-nome">${esc(c.nome)} | ${esc(c.titulo || "Executivo Loovi")}</div><div class="cq-reg">${REGIAO}</div></div>` : ""}${titulo ? `<h1>Faça sua cotação de seguro auto</h1><p class="cq-hsub">Planos a partir de <span class="cq-preco">R$&nbsp;99,90/mês*</span><br>Sem análise de perfil do condutor.</p>` : ""}</div></div>`; };
const aviso = () => `<p class="cq-aviso">Página de um Executivo Loovi. Não é a página oficial da Loovi.</p>`;
const rodape = () => `<footer class="cq-foot"><p>${esc(LEGAL)}</p></footer>`;

const ICO_PRESENTE = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12v10H4V12"/><path d="M2 7h20v5H2z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>';
const brl = v => Number(v).toLocaleString("pt-BR", { style:"currency", currency:"BRL" });
// desconto da ativação (o "presente"): só vale para quem responde a pesquisa
function desconto(){ const a = info && info.ativacao, c = info && info.ativacao_cheia; if(a==null || c==null || !info.loovi_desconto) return null; const d = Math.round((c-a)*100)/100; return d>0 ? { de:+c, por:+a, d } : null; }
const textoDesc = x => x.por===0 ? `Ativação grátis: você economiza ${brl(x.d)}` : `${brl(x.d)} de desconto na ativação`;
const zapUrl = () => { const c = info.consultor || {}; const tel = String(c.tel || "32999819954").replace(/^55/, ""); return `https://wa.me/55${tel}?text=${encodeURIComponent("Oi Jota, vim pelo anúncio e quero minha cotação de seguro auto.")}`; };
// perguntas da pesquisa (as mesmas do link), sem a do carro (já temos a placa) nem a do dono do carro
const prox = id => id==="carro" ? FLOW.carro.next : id==="c_dono" ? "c_seg" : id;
const faltam = id => { id = prox(id); const n = FLOW[id]; if(!n || !n.opts) return 0; return 1 + Math.max(...n.opts.map(o => o[2]==="FIM" ? 0 : faltam(o[2]))); };

function render(){
  const app = $("#cq"); if(!app) return;
  const c = info.consultor || {}, dc = desconto();
  if(tela === "off"){
    app.innerHTML = `${hero(false,false)}<div class="cq-w"><div class="cq-card cq-pull"><h2>Link indisponível</h2><p class="cq-sub">Esta página não está mais ativa. Fale com quem te enviou o anúncio.</p></div></div>`; return;
  }
  if(tela === "ok"){
    app.innerHTML = `${hero(false,true)}<div class="cq-w"><section class="cq-card cq-pull cq-okc"><div class="cq-check" aria-hidden="true">✓</div><h2>Recebi seus dados!</h2>
      <p class="cq-sub">${esc(primeiro(c.nome) || "Seu executivo")} vai te chamar no WhatsApp com a sua cotação. Para ir mais rápido, você também pode fazer agora:</p>
      <a class="cq-btn" href="${esc(info.loovi || "#")}" target="_blank" rel="noopener">Fazer minha cotação agora</a>
      <a class="cq-btn cq-btn2" href="${esc(zapUrl())}" target="_blank" rel="noopener">${ICO_ZAP}<span>Prefiro falar no WhatsApp</span></a></section>
      ${aviso()}${rodape()}</div>`;
    return;
  }
  if(tela === "conv"){
    app.innerHTML = `${hero(false,true)}<div class="cq-w"><section class="cq-card cq-pull cq-okc"><div class="cq-check" aria-hidden="true">✓</div><h2>Recebi seus dados!</h2>
      <p class="cq-sub">${esc(primeiro(c.nome) || "Seu executivo")} vai te chamar no WhatsApp com a sua cotação.</p>
      <div class="cq-conv"><span class="cq-pi">${ICO_PRESENTE}</span><div><b>Falta pouco para o seu presente</b><span>Responda umas perguntinhas de tocar, leva 1 minuto, e ganhe ${esc(textoDesc(dc).replace(/^A/,"a"))}.</span></div></div>
      <button class="cq-btn" type="button" data-a="pesq">Responder e ganhar o desconto</button>
      <a class="cq-btn cq-btn2" href="${esc(info.loovi || "#")}" target="_blank" rel="noopener">Fazer minha cotação agora</a>
      <a class="cq-btn cq-btn3" href="${esc(zapUrl())}" target="_blank" rel="noopener">Prefiro falar no WhatsApp</a></section>
      ${aviso()}${rodape()}</div>`;
    return;
  }
  if(tela === "q"){
    const n = FLOW[ps.node], falta = faltam(ps.node), feito = ps.n - 1, pr = Math.round(feito/(feito+falta)*100);
    app.innerHTML = `${hero(false,true)}<div class="cq-w"><section class="cq-card cq-pull"><div class="cq-prog"><span>${falta===1 ? "Última pergunta" : `Pergunta ${ps.n}`}</span><span>${pr}%</span></div><div class="cq-bar"><i style="width:${pr}%"></i></div>
      <h2 class="cq-q">${esc(n.q)}</h2>${n.opts.map((o,k)=>`<button class="cq-op" type="button" data-o="${k}">${esc(o[0])}</button>`).join("")}
      ${psHist.length ? `<button class="cq-voltar" type="button" data-a="voltar">← Voltar</button>` : ""}</section>${aviso()}${rodape()}</div>`;
    return;
  }
  if(tela === "salvando"){
    app.innerHTML = `${hero(false,true)}<div class="cq-w"><section class="cq-card cq-pull cq-okc"><h2>${erro ? "Não foi possível salvar" : "Salvando suas respostas…"}</h2>
      ${erro ? `<p class="cq-sub">${esc(erro)}</p><button class="cq-btn" type="button" data-a="tentar">Tentar de novo</button>` : ""}</section>${rodape()}</div>`;
    return;
  }
  if(tela === "fim"){
    app.innerHTML = `${hero(false,true)}<div class="cq-w"><section class="cq-card cq-pull cq-okc"><div class="cq-check" aria-hidden="true">✓</div><h2>Obrigado, ${esc(primeiro(ps.nome))}!</h2>
      <div class="cq-desc"><b>${esc(textoDesc(dc))}</b>${dc.por===0 ? `De ${brl(dc.de)} por <b>R$ 0,00</b>.` : `De ${brl(dc.de)} por <b>${brl(dc.por)}</b>.`} Garantido por você ter respondido a pesquisa.</div>
      <p class="cq-sub">${esc(primeiro(c.nome) || "Seu executivo")} vai te chamar no WhatsApp com a cotação, já com o desconto. Para ir mais rápido, faça agora:</p>
      <a class="cq-btn" href="${esc(info.loovi_desconto)}" target="_blank" rel="noopener">Fazer minha cotação com o desconto</a>
      <a class="cq-btn cq-btn2" href="${esc(zapUrl())}" target="_blank" rel="noopener">${ICO_ZAP}<span>Prefiro falar no WhatsApp</span></a></section>
      ${aviso()}${rodape()}</div>`;
    return;
  }
  app.innerHTML = `${hero(true,true)}<div class="cq-w">
    <section class="cq-card cq-pull">
    <form id="cqForm" novalidate>
      ${dc ? `<div class="cq-presente"><span class="cq-pi">${ICO_PRESENTE}</span><div><b>Presente: ${esc(textoDesc(dc))}</b><span>Responda umas perguntinhas depois do envio e garanta o seu.</span></div></div>` : ""}
      <label class="cq-l" for="cqNome">Nome</label>
      <input id="cqNome" name="nome" type="text" autocomplete="name" maxlength="80" placeholder="Seu nome" required>
      <label class="cq-l" for="cqZap">WhatsApp</label>
      <input id="cqZap" name="whats" type="text" inputmode="tel" autocomplete="tel-national" placeholder="(00) 00000-0000" maxlength="15" required>
      <label class="cq-l" for="cqPlaca">Placa do carro</label>
      <input id="cqPlaca" name="placa" type="text" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ABC1D23" maxlength="8" required>
      <label class="cq-chk"><input type="checkbox" id="cqLgpd"><i class="cq-box" aria-hidden="true"></i><span>Autorizo o ${esc(c.nome)}, ${esc(c.titulo || "Executivo Loovi")}, a entrar em contato pelo WhatsApp para enviar minha cotação.</span></label>
      <div id="cq-ts" class="cq-ts"></div>
      <p class="cq-err" id="cqErr" role="alert">${esc(erro)}</p>
      <button class="cq-btn" id="cqEnviar" type="submit">Quero minha cotação <span aria-hidden="true">→</span></button>
    </form></section>
    ${aviso()}
    <ol class="cq-passos"><li><b>1</b><span>Preencha os 3 campos</span></li><li><b>2</b><span>Receba a cotação no WhatsApp</span></li></ol>
    ${rodape()}</div>`;
  montarTurnstile();
}

function responderQ(i){
  const n = FLOW[ps.node], [t,p,next,cc] = n.opts[i];
  psHist.push(JSON.stringify(ps));
  ps.score += p; ps.respostas.push({ p:n.q, r:t });
  if(cc) Object.keys(cc).forEach(k => k==="obs" ? ps.campos.obs = ((ps.campos.obs||"")+" "+cc.obs).trim() : ps.campos[k] = cc[k]);
  if(next === "FIM"){ finalizarPesquisa(); return; }
  ps.node = prox(next); ps.n++;
  render(); window.scrollTo(0,0);
}
async function finalizarPesquisa(){
  const cc = ps.campos, obs = [cc.obs, cc.posse && "Carro: "+cc.posse, cc.veiculo && cc.veiculo!=="carro" && "Veículo: "+cc.veiculo, cc.venc && "Seguro vence: "+cc.venc].filter(Boolean).join(" ");
  tela = "salvando"; erro = ""; render(); window.scrollTo(0,0);
  let r = null;
  try{ r = await sb.functions.invoke("responder-link", { body:{ slug, completar:true, p:{ id:leadId, respostas:ps.respostas, perfil:cc.perfil||null, seg:cc.seg||null, obs } } }); }catch(e){}
  const d = r && r.data;
  if(d && d.ok){ tela = "fim"; erro = ""; render(); window.scrollTo(0,0); return; }
  erro = (d && d.erro) || "Verifique sua internet e tente de novo."; render();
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
  setErr(""); enviando = true;
  const b = $("#cqEnviar"); if(b){ b.disabled = true; b.textContent = "Enviando…"; }
  // a verificação roda sozinha em segundo plano: espera até 10 s pelo resultado
  for(let k=0; k<50 && !tsToken; k++) await new Promise(r=>setTimeout(r,200));
  if(!tsToken){ enviando = false; if(b){ b.disabled = false; b.innerHTML = 'Quero minha cotação <span aria-hidden="true">→</span>'; } return setErr("Não foi possível concluir a verificação de segurança. Toque de novo; se continuar, abra esta página no Chrome ou no Safari."); }
  let r = null;
  try{ r = await sb.functions.invoke("responder-link", { body:{ slug, token:tsToken, anuncio:true, p:{ nome, whats:w, placa:pl, consent:true, utm } } }); }catch(e){}
  const d = r && r.data;
  enviando = false;
  if(d && d.ok){ evento("Lead"); leadId = d.id || null; ps = { node:"inicio", n:1, score:0, respostas:[], campos:{}, nome }; psHist = []; tela = desconto() ? "conv" : "ok"; render(); window.scrollTo(0,0); return; }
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
  app.addEventListener("click", e => {
    const o = e.target.closest("[data-o]"); if(o){ responderQ(+o.dataset.o); return; }
    const b = e.target.closest("[data-a]"); if(!b) return;
    const a = b.dataset.a;
    if(a === "pesq"){ tela = "q"; render(); window.scrollTo(0,0); }
    else if(a === "voltar" && psHist.length){ const nome = ps.nome; ps = JSON.parse(psHist.pop()); ps.nome = nome; render(); window.scrollTo(0,0); }
    else if(a === "tentar"){ finalizarPesquisa(); }
  });
}
