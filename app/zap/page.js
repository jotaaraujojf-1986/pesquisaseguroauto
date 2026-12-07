"use client";
// Página do anúncio que leva ao WhatsApp do Jota. A pessoa toca no botão (o navegador interno
// do Facebook/Instagram bloqueia o pulo automático para outro app). O Pixel registra a visita
// (PageView) e, separado, quem tocou no botão (Contact).
import { useEffect } from "react";

const PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID || "").trim();
const ZAP = "https://api.whatsapp.com/send?phone=5532999819954&text=" + encodeURIComponent("Oi Jota, vim pelo anúncio e quero minha cotação de seguro auto.");
const VERDE = "#25D366";

function iniciarPixel() {
  try {
    if (!PIXEL_ID || window.fbq) return;
    const n = (window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); });
    if (!window._fbq) window._fbq = n;
    n.push = n; n.loaded = true; n.version = "2.0"; n.queue = [];
    const t = document.createElement("script"); t.async = true; t.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(t);
    window.fbq("init", PIXEL_ID);
    window.fbq("track", "PageView");
  } catch (e) {}
}

const IconeZap = () => (
  <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true" fill="#fff">
    <path d="M16 3C8.8 3 3 8.7 3 15.8c0 2.5.7 4.9 2 7L3 29l6.4-2c2 1.1 4.3 1.7 6.6 1.7 7.2 0 13-5.7 13-12.8S23.2 3 16 3zm0 23.4c-2.1 0-4.1-.6-5.8-1.6l-.4-.2-3.8 1.2 1.2-3.7-.3-.4c-1.2-1.8-1.8-3.8-1.8-5.9C5.1 9.9 10 5.2 16 5.2s10.9 4.7 10.9 10.6S22 26.4 16 26.4zm6-7.9c-.3-.2-1.9-.9-2.2-1-.3-.1-.5-.2-.7.2-.2.3-.8 1-1 1.2-.2.2-.4.2-.7.1-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.2-.2-.3 0-.5.1-.7l.5-.6c.2-.2.2-.3.3-.6.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.8s1.2 3.2 1.4 3.5c.2.2 2.4 3.6 5.8 5 2.9 1.1 3.4.9 4.1.8.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.4.2-1.5-.1-.2-.3-.3-.7-.5z"/>
  </svg>
);

export default function Zap() {
  useEffect(() => { iniciarPixel(); }, []);
  const tocar = () => { try { if (PIXEL_ID && window.fbq) window.fbq("track", "Contact"); } catch (e) {} };

  return (
    <main style={{ minHeight: "100vh", background: "#f3f5f9", display: "flex", alignItems: "center", justifyContent: "center", padding: "28px 18px", fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif", color: "#14181f" }}>
      <section style={{ width: "100%", maxWidth: 400, background: "#fff", borderRadius: 20, padding: "32px 24px 26px", boxShadow: "0 6px 24px rgba(20,24,31,.08)", textAlign: "center" }}>
        <img src="/jota.jpg" alt="Jota Araújo" width="128" height="128" style={{ width: 128, height: 128, borderRadius: "50%", objectFit: "cover", border: `4px solid ${VERDE}`, display: "block", margin: "0 auto 16px" }} />
        <h1 style={{ fontSize: 24, margin: "0 0 4px", fontWeight: 800 }}>Jota Araújo</h1>
        <p style={{ fontSize: 15, margin: 0, color: "#5b6472" }}>Executivo Loovi · Juiz de Fora e região</p>

        <p style={{ fontSize: 18, lineHeight: 1.4, margin: "22px 0 22px" }}>
          Me chama no WhatsApp que eu faço a <b>cotação do seu seguro auto</b> na hora.
        </p>

        <a href={ZAP} onClick={tocar} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10, background: VERDE, color: "#fff", padding: "17px 20px", borderRadius: 14, fontWeight: 800, fontSize: 19, textDecoration: "none", boxShadow: "0 4px 14px rgba(37,211,102,.35)" }}>
          <IconeZap /> Chamar no WhatsApp
        </a>

        <ul style={{ listStyle: "none", padding: 0, margin: "22px 0 0", textAlign: "left", fontSize: 15, color: "#2b3240", display: "grid", gap: 10 }}>
          <li>✓ Atendimento por mim, sem robô</li>
          <li>✓ Cotação sem compromisso</li>
          <li>✓ Planos a partir de R$ 99,90/mês*</li>
        </ul>

        <p style={{ fontSize: 13, color: "#5b6472", margin: "20px 0 0" }}>(32) 99981-9954</p>
        <p style={{ fontSize: 11, color: "#8a93a1", margin: "14px 0 0", lineHeight: 1.4 }}>
          *Valores de referência. Coberturas e preço variam conforme o veículo, o CEP e o plano contratado. A Loovi (CNPJ 34.504.257/0001-00) é uma representante de seguros da LTI Seguros S.A (CNPJ 47.006.254/0001-80). A LTI Seguros é participante da 2ª edição do Sandbox Regulatório da SUSEP, tendo seu plano de seguros registrado sob o nº 15414.649321/2021-55. A Loovi e a LTI Seguros S.A. fazem parte do mesmo grupo econômico, sendo ambas controladas (de forma direta ou indireta) pela mesma sociedade holding.
        </p>
      </section>
    </main>
  );
}
