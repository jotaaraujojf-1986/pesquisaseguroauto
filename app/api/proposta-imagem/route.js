// Transforma o PDF da proposta em imagens (uma por página), para o cliente que não consegue abrir o PDF.
// Chamado pela função ari-responder com { url }: link temporário e assinado do bucket privado "propostas".
// Só aceita links desse bucket; sem a assinatura do Supabase o arquivo não abre.
import { getDocumentProxy, renderPageAsImage } from "unpdf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const BASE = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/sign/propostas/`;
const LARGURA = 1500, MAX_PAGINAS = 3;

export async function POST(req) {
  const { url } = await req.json().catch(() => ({}));
  if (typeof url !== "string" || !URL.canParse(url) || !new URL(url).href.startsWith(BASE)) return Response.json({ erro: "pedido inválido" }, { status: 400 });
  try {
    const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!r.ok) return Response.json({ erro: "proposta não encontrada" }, { status: 404 });
    const bytes = new Uint8Array(await r.arrayBuffer());
    const { createCanvas, loadImage } = await import("@napi-rs/canvas");
    const paginas = Math.min((await getDocumentProxy(bytes.slice())).numPages, MAX_PAGINAS);
    const imagens = [];
    for (let n = 1; n <= paginas; n++) {
      const png = await renderPageAsImage(bytes.slice(), n, { canvasImport: () => import("@napi-rs/canvas"), width: LARGURA });
      // fundo branco e JPEG, que fica leve para o WhatsApp
      const img = await loadImage(Buffer.from(png));
      const tela = createCanvas(img.width, img.height), ctx = tela.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, img.width, img.height); ctx.drawImage(img, 0, 0);
      imagens.push((await tela.encode("jpeg", 88)).toString("base64"));
    }
    return Response.json({ ok: true, imagens });
  } catch (e) {
    return Response.json({ erro: "não consegui transformar o PDF em imagem: " + String(e?.message || e).slice(0, 200) }, { status: 500 });
  }
}
