// Backup semanal: salva uma cópia (JSON) do Funil e das tabelas principais no bucket privado "backups".
// Chamado pelo banco (pg_cron, com x-segredo = notif_segredo). Mantém as 8 cópias mais recentes.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const TABELAS = ["crm", "entrevistas", "parceiros", "profiles", "ari_contatos", "ari_respostas", "config", "crm_tarefas", "crm_etapas"];
const MANTER = 8;

async function tudo(t: string) {
  const linhas: unknown[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await sb.from(t).select("*").range(de, de + 999);
    if (error) throw new Error(`${t}: ${error.message}`);
    linhas.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return linhas;
}

Deno.serve(async (req) => {
  const { data: seg } = await sb.rpc("segredos_push");
  if (!seg?.notif_segredo || req.headers.get("x-segredo") !== seg.notif_segredo) return new Response("proibido", { status: 403 });
  try {
    const copia: Record<string, unknown> = { gerado_em: new Date().toISOString() };
    for (const t of TABELAS) copia[t] = await tudo(t);
    const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const nome = `backup-${dia}.json`;
    const { error } = await sb.storage.from("backups").upload(nome, new Blob([JSON.stringify(copia)], { type: "application/json" }), { upsert: true, contentType: "application/json" });
    if (error) throw error;
    const { data: lista } = await sb.storage.from("backups").list("", { limit: 100, sortBy: { column: "name", order: "desc" } });
    const velhos = (lista || []).filter((f) => f.name.startsWith("backup-")).slice(MANTER).map((f) => f.name);
    if (velhos.length) await sb.storage.from("backups").remove(velhos);
    const n = Object.fromEntries(TABELAS.map((t) => [t, (copia[t] as unknown[]).length]));
    return new Response(JSON.stringify({ ok: true, arquivo: nome, linhas: n }), { headers: { "Content-Type": "application/json" } });
  } catch (e: any) {
    console.error(e);
    return new Response(JSON.stringify({ erro: String(e?.message || e) }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
