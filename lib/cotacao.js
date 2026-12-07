// Página pública de cotação para o tráfego pago (Meta). Fluxo separado do /r/[nome].
import { sb } from "./supabase";
import { FLOW } from "./link";

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
const $ = s => document.querySelector(s);
const PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID || "").trim();
const REGIAO = "Juiz de Fora e região";
const LEGAL = "*Valores de referência. Coberturas e preço variam conforme o veículo, o CEP e o plano contratado. A Loovi (CNPJ 34.504.257/0001-00) é uma representante de seguros da LTI Seguros S.A (CNPJ 47.006.254/0001-80). A LTI Seguros é participante da 2ª edição do Sandbox Regulatório da SUSEP, tendo seu plano de seguros registrado sob o nº 15414.649321/2021-55. A Loovi e a LTI Seguros S.A. fazem parte do mesmo grupo econômico, sendo ambas controladas (de forma direta ou indireta) pela mesma sociedade holding.";

let slug = "", info = null, tela = "form", erro = "", enviando = false, utm = {}, leadId = null, ps = null, psHist = [];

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

// tira o código do país (+55 / 0055) e o 0 de operadora que o preenchimento automático do celular costuma trazer
const soNumero = v => { let d = String(v).replace(/\D/g,""); if(d.length >= 12 && d.startsWith("0055")) d = d.slice(4); else if(d.length >= 12 && d.startsWith("55")) d = d.slice(2); if(d.length >= 11 && d.startsWith("0")) d = d.slice(1); return d.slice(0,11); };
const mascaraWhats = v => { const d = soNumero(v); if(d.length<=2) return d.length?"("+d:""; if(d.length<=7) return `(${d.slice(0,2)}) ${d.slice(2)}`; return `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`; };

function lerUtm(){
  const q = new URLSearchParams(location.search), o = {};
  for(const k of ["utm_source","utm_medium","utm_campaign","utm_content","utm_term","fbclid"]){ const v = q.get(k); if(v) o[k] = v.slice(0,200); }
  return o;
}

const ICO_ZAP = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 20.5l1.7-5.4A8.4 8.4 0 1 1 21 11.5z"/></svg>';
const avatarExec = c => c.foto ? `<img class="cq-av" src="${esc(c.foto)}" alt="" decoding="async" onerror="var s=document.createElement('span');s.className='cq-av cq-ini';s.textContent='${esc(iniciais(c.nome))}';this.replaceWith(s)">` : `<span class="cq-av cq-ini" aria-hidden="true">${esc(iniciais(c.nome))}</span>`;
const hero = (titulo, quem) => { const c = info.consultor || {}; return `<div class="cq-hero${titulo ? "" : " mini"}"><div class="cq-hero-in"><img class="cq-logo" src="/loovi-logo-branco.png" alt="Loovi" width="216" height="31">${quem ? `<div class="cq-quem">${avatarExec(c)}<div class="cq-nome">${esc(c.nome)} | ${esc(c.titulo || "Executivo Loovi")}</div><div class="cq-reg">${REGIAO}</div></div>` : ""}${titulo ? `<h1>Faça sua cotação de seguro auto</h1><p class="cq-hsub">Planos a partir de <span class="cq-preco">R$&nbsp;99,90/mês*</span><br>Sem análise de perfil do condutor.</p>` : ""}</div></div>`; };
const aviso = () => "";
const rodape = () => `<footer class="cq-foot"><p>${esc(LEGAL)}</p><p class="cq-foot-av">Página de um Executivo Loovi. Não é a página oficial da Loovi.</p></footer>`;

const ICO_PRESENTE = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12v10H4V12"/><path d="M2 7h20v5H2z"/><path d="M12 22V7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/></svg>';
const brl = v => Number(v).toLocaleString("pt-BR", { style:"currency", currency:"BRL" });
// desconto da ativação (o "presente"): só vale para quem responde a pesquisa
function desconto(){ const a = info && info.ativacao, c = info && info.ativacao_cheia; if(a==null || c==null || !info.loovi_desconto) return null; const d = Math.round((c-a)*100)/100; return d>0 ? { de:+c, por:+a, d } : null; }
const textoDesc = x => x.por===0 ? `Ativação grátis: você economiza ${brl(x.d)}` : `${brl(x.d)} de desconto na ativação`;
const ZAP_JOTA = "https://wa.me/5532999819954?text=" + encodeURIComponent("Oi Jota, vim pelo anúncio e quero falar sobre seguro auto.");
const zapUrl = () => { const c = info.consultor || {}; const tel = String(c.tel || "32999819954").replace(/^55/, ""); return `https://wa.me/55${tel}?text=${encodeURIComponent("Oi Jota, vim pelo anúncio e quero minha cotação de seguro auto.")}`; };
// perguntas da pesquisa (as mesmas do link), sem a do carro (já veio no formulário) nem a do dono do carro
const prox = id => id==="carro" ? prox(FLOW.carro.next) : id==="c_dono" ? "c_seg" : id;
const faltam = id => { id = prox(id); const n = FLOW[id]; if(!n) return 0; if(!n.opts) return 1 + (n.next ? faltam(n.next) : 0); return 1 + Math.max(...n.opts.map(o => o[2]==="FIM" ? 0 : faltam(o[2]))); };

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
      <div class="cq-conv"><span class="cq-pi">${ICO_PRESENTE}</span><div><b>Desconto na ativação para quem responder uma pesquisa rápida</b></div></div>
      <button class="cq-btn" type="button" data-a="pesq">Responder e ganhar o desconto</button>
      <a class="cq-btn cq-btn2" href="${esc(info.loovi || "#")}" target="_blank" rel="noopener">Fazer minha cotação agora</a>
      <a class="cq-btn cq-btn3" href="${esc(zapUrl())}" target="_blank" rel="noopener">Prefiro falar no WhatsApp</a></section>
      ${aviso()}${rodape()}</div>`;
    return;
  }
  if(tela === "q"){
    const n = FLOW[ps.node], falta = faltam(ps.node), feito = ps.n - 1, pr = Math.round(feito/(feito+falta)*100);
    app.innerHTML = `${hero(false,true)}<div class="cq-w"><section class="cq-card cq-pull"><div class="cq-prog"><span>${falta===1 ? "Última pergunta" : `Pergunta ${ps.n}`}</span><span>${pr}%</span></div><div class="cq-bar"><i style="width:${pr}%"></i></div>
      <h2 class="cq-q">${esc(n.q)}</h2>${n.opts ? n.opts.map((o,k)=>`<button class="cq-op" type="button" data-o="${k}">${esc(o[0])}</button>`).join("")
        : `<label class="cq-l" for="cqCarro">Modelo e ano</label><input id="cqCarro" type="text" maxlength="60" placeholder="Ex.: Onix 2019" value="${esc(ps.campos.carro || "")}"><p class="cq-err" id="cqErrC" role="alert"></p><button class="cq-btn" type="button" data-a="carroOk">Continuar <span aria-hidden="true">→</span></button>`}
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
      <label class="cq-l" for="cqNome">Nome</label>
      <input id="cqNome" name="nome" type="text" autocomplete="name" autocapitalize="words" maxlength="80" placeholder="Seu nome" required>
      <label class="cq-l" for="cqZap">WhatsApp</label>
      <input id="cqZap" name="whats" type="text" inputmode="tel" autocomplete="tel" placeholder="(00) 00000-0000" maxlength="20" required>
      <label class="cq-l" for="cqCarroF">Modelo e ano do veículo</label>
      <input id="cqCarroF" name="carro" type="text" autocomplete="off" maxlength="60" placeholder="Ex.: Onix 2019" required>
      <p class="cq-info">Ao enviar, autorizo o ${esc(c.nome)}, ${esc(c.titulo || "Executivo Loovi")}, a entrar em contato pelo WhatsApp para enviar minha cotação.</p>
      <input type="text" id="cqSite" name="site" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0">
      <p class="cq-err" id="cqErr" role="alert">${esc(erro)}</p>
      <button class="cq-btn" id="cqEnviar" type="submit">Enviar</button>
    </form>
    <a class="cq-btn cq-btn2 cq-zapj" href="${ZAP_JOTA}" target="_blank" rel="noopener" data-a="zapJota"><img class="cq-zapico" src="/whatsapp-icon.png" alt="" width="24" height="24"><span>Falar agora</span></a></section>
    ${aviso()}
    <ol class="cq-passos"><li><b>1</b><span>Preencha os 3 campos</span></li><li><b>2</b><span>Receba a cotação no WhatsApp</span></li></ol>
    ${rodape()}</div>`;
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
  const cc = ps.campos, obs = [cc.obs, cc.carro && "Modelo: "+cc.carro, cc.posse && "Carro: "+cc.posse, cc.veiculo && cc.veiculo!=="carro" && "Veículo: "+cc.veiculo, cc.venc && "Seguro vence: "+cc.venc].filter(Boolean).join(" ");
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
  const nome = $("#cqNome").value.trim(), w = soNumero($("#cqZap").value), carro = $("#cqCarroF").value.trim().replace(/\s+/g," ");
  const setErr = m => { erro = m; const e = $("#cqErr"); if(e) e.textContent = m; };
  if(nome.length < 2) return setErr("Informe seu nome.");
  if(w.length < 10 || w.length > 11 || /^(\d)\1+$/.test(w)) return setErr("Informe um WhatsApp válido com DDD.");
  if(carro.length < 2) return setErr("Informe o modelo e o ano do veículo.");
  // campo isca invisível: robôs que o preenchem recebem "sucesso" sem gravar nada
  if($("#cqSite") && $("#cqSite").value){ tela = "ok"; render(); return; }
  setErr(""); enviando = true;
  const b = $("#cqEnviar"); if(b){ b.disabled = true; b.textContent = "Enviando…"; }
  let r = null;
  try{ r = await sb.functions.invoke("responder-link", { body:{ slug, anuncio:true, p:{ nome, whats:w, carro, consent:true, utm } } }); }catch(e){}
  const d = r && r.data;
  enviando = false;
  if(d && d.ok){ evento("Lead"); leadId = d.id || null; ps = { node:"inicio", n:1, score:0, respostas:[], campos:{}, nome }; psHist = []; tela = desconto() ? "conv" : "ok"; render(); window.scrollTo(0,0); return; }
  erro = (d && d.erro) || "Não foi possível enviar agora. Tente de novo em instantes.";
  render();
  $("#cqNome").value = nome; $("#cqZap").value = mascaraWhats(w); $("#cqCarroF").value = carro;
}

export async function iniciarCotacao(s){
  slug = s; utm = lerUtm(); pixel();
  const { data } = await sb.rpc("cotacao_info", { p_slug: slug });
  if(!data || !data.ok){ info = { consultor:{} }; tela = "off"; render(); return; }
  info = data; tela = "form"; render();
  const app = $("#cq");
  // o preenchimento automático às vezes só dispara "change" (não "input"): formata nos dois
  const fmtZap = e => { if(e.target.id === "cqZap") e.target.value = mascaraWhats(e.target.value); };
  app.addEventListener("input", fmtZap);
  app.addEventListener("change", fmtZap);
  app.addEventListener("submit", e => { if(e.target.id === "cqForm") enviar(e); });
  app.addEventListener("click", e => {
    const o = e.target.closest("[data-o]"); if(o){ responderQ(+o.dataset.o); return; }
    const b = e.target.closest("[data-a]"); if(!b) return;
    const a = b.dataset.a;
    if(a === "pesq"){ tela = "q"; render(); window.scrollTo(0,0); }
    else if(a === "voltar" && psHist.length){ const nome = ps.nome; ps = JSON.parse(psHist.pop()); ps.nome = nome; render(); window.scrollTo(0,0); }
    else if(a === "tentar"){ finalizarPesquisa(); }
    else if(a === "carroOk"){
      const v = ($("#cqCarro") || {}).value || "";
      if(v.trim().length < 2){ const er = $("#cqErrC"); if(er) er.textContent = "Escreva o modelo do carro."; return; }
      psHist.push(JSON.stringify(ps));
      ps.campos.carro = v.trim().slice(0, 60); ps.respostas.push({ p:FLOW[ps.node].q, r:ps.campos.carro });
      ps.node = prox(FLOW[ps.node].next); ps.n++; render(); window.scrollTo(0,0);
    }
    else if(a === "zapJota"){ evento("Contact"); }
  });
}
