// Arrastar cartões do funil de uma coluna para outra.
// Mouse: clicar e mover. Celular: segurar o cartão um instante e mover (assim a rolagem normal continua funcionando).
export function criarArrasto({ podeArrastar, aoSoltar, aoTerminar }) {
  let a = null, engolirClique = false;
  const colunaEm = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest(".kanban .col[data-etapa]"); };
  const marcar = (col) => { document.querySelectorAll(".col.alvo").forEach((c) => c !== col && c.classList.remove("alvo")); if (col) col.classList.add("alvo"); };

  function comecar() {
    const r = a.card.getBoundingClientRect();
    a.on = true; clearTimeout(a.espera);
    a.dx = a.x - r.left; a.dy = a.y - r.top;
    a.fantasma = a.card.cloneNode(true);
    a.fantasma.removeAttribute("data-lead");
    Object.assign(a.fantasma.style, { width: r.width + "px", left: 0, top: 0 });
    a.fantasma.classList.add("kc-fantasma");
    document.body.appendChild(a.fantasma);
    a.card.classList.add("kc-movendo"); document.body.classList.add("arrastando");
    if (a.toque && navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
    mover(); rolar();
  }
  function mover() {
    a.fantasma.style.transform = `translate(${a.x - a.dx}px,${a.y - a.dy}px) rotate(1.5deg)`;
    a.col = colunaEm(a.x, a.y); marcar(a.col);
  }
  // perto da borda, o quadro rola sozinho
  function rolar() {
    if (!a || !a.on) return;
    const k = document.querySelector(".kanban");
    if (k) {
      const r = k.getBoundingClientRect(), esq = Math.max(r.left, 0) + 48, dir = Math.min(r.right, innerWidth) - 48;
      const passo = a.x < esq ? -9 : a.x > dir ? 9 : 0;
      if (passo) { k.scrollLeft += passo; a.col = colunaEm(a.x, a.y); marcar(a.col); }
    }
    a.quadro = requestAnimationFrame(rolar);
  }
  function fim(soltar) {
    if (!a) return;
    const f = a; a = null;
    clearTimeout(f.espera); cancelAnimationFrame(f.quadro);
    if (!f.on) return;
    engolirClique = true; setTimeout(() => { engolirClique = false; }, 60);
    f.fantasma.remove(); f.card.classList.remove("kc-movendo"); document.body.classList.remove("arrastando"); marcar(null);
    const para = soltar && f.col && f.col.dataset.etapa;
    if (para && para !== f.de) aoSoltar(f.id, para);
    aoTerminar();
  }

  document.addEventListener("pointerdown", (ev) => {
    if (a || ev.button > 0 || !ev.isPrimary) return;
    const card = ev.target.closest && ev.target.closest(".kanban .kc[data-lead]");
    if (!card || !podeArrastar(card.dataset.lead)) return;
    a = { id: card.dataset.lead, card, de: card.closest(".col").dataset.etapa, x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY, toque: ev.pointerType !== "mouse", p: ev.pointerId };
    if (a.toque) a.espera = setTimeout(() => a && !a.on && comecar(), 380);
  });
  document.addEventListener("pointermove", (ev) => {
    if (!a || ev.pointerId !== a.p) return;
    a.x = ev.clientX; a.y = ev.clientY;
    if (a.on) { mover(); return; }
    if (Math.hypot(a.x - a.x0, a.y - a.y0) < 7) return;
    if (a.toque) fim(false); else comecar(); // no toque, mexer antes da hora é rolagem
  });
  document.addEventListener("pointerup", (ev) => { if (a && ev.pointerId === a.p) fim(true); });
  document.addEventListener("pointercancel", (ev) => { if (a && ev.pointerId === a.p) fim(false); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && a && a.on) { ev.preventDefault(); fim(false); } });
  document.addEventListener("touchmove", (ev) => { if (a && a.on) ev.preventDefault(); }, { passive: false });
  document.addEventListener("contextmenu", (ev) => { if (a && a.toque) ev.preventDefault(); });
  document.addEventListener("dragstart", (ev) => { if (ev.target.closest && ev.target.closest(".kanban")) ev.preventDefault(); });
  document.addEventListener("click", (ev) => { if (engolirClique) { ev.preventDefault(); ev.stopPropagation(); engolirClique = false; } }, true);
  return { ativo: () => !!(a && a.on) };
}
