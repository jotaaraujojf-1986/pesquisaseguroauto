"use client";
import { useEffect } from "react";
import { useParams } from "next/navigation";

export default function Cotacao() {
  const { slug } = useParams();
  useEffect(() => {
    import("../../../lib/cotacao").then((m) => m.iniciarCotacao(String(slug || "")));
  }, [slug]);
  return (
    <div className="cq">
      <main id="cq"><div className="cq-load">Carregando…</div></main>
    </div>
  );
}
