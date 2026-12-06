"use client";
// Ponte do anúncio para o WhatsApp do Jota: a Meta não aceita link direto para o wa.me,
// então o anúncio aponta para cá, o Pixel registra a visita e o contato, e a pessoa segue para o WhatsApp.
import { useEffect } from "react";

const PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID || "").trim();
const ZAP = "https://wa.me/5532999819954?text=" + encodeURIComponent("Oi Jota, vim pelo anúncio e quero minha cotação de seguro auto.");

export default function Zap() {
  useEffect(() => {
    try {
      if (PIXEL_ID && !window.fbq) {
        const n = (window.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); });
        if (!window._fbq) window._fbq = n;
        n.push = n; n.loaded = true; n.version = "2.0"; n.queue = [];
        const t = document.createElement("script"); t.async = true; t.src = "https://connect.facebook.net/en_US/fbevents.js";
        document.head.appendChild(t);
        window.fbq("init", PIXEL_ID);
        window.fbq("track", "PageView");
        window.fbq("track", "Contact");
      }
    } catch (e) {}
    const id = setTimeout(() => { window.location.replace(ZAP); }, 700);
    return () => clearTimeout(id);
  }, []);

  return (
    <main style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, fontFamily: "system-ui, sans-serif", textAlign: "center" }}>
      <div>
        <p style={{ fontSize: 18, margin: "0 0 16px" }}>Abrindo o WhatsApp do Jota Araújo…</p>
        <a href={ZAP} style={{ display: "inline-block", background: "#25D366", color: "#fff", padding: "14px 22px", borderRadius: 10, fontWeight: 700, textDecoration: "none" }}>
          Abrir WhatsApp
        </a>
        <p style={{ fontSize: 13, color: "#666", marginTop: 16 }}>Jota Araújo | Executivo Loovi · Juiz de Fora e região</p>
      </div>
    </main>
  );
}
