// Política de privacidade (pedida pela Meta para o app do WhatsApp e útil para as páginas de anúncio).
export const metadata = {
  title: "Política de privacidade | Jota Araújo, Executivo Loovi",
  description: "Como Jota Araújo, Executivo Loovi, trata os dados de quem pede cotação de seguro auto.",
};

const ATUALIZADA = "7 de dezembro de 2026";
const ZAP = "(32) 99981-9954";

const S = {
  main: { minHeight: "100vh", background: "#f3f5f9", padding: "28px 16px 40px", fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif", color: "#1c2230", lineHeight: 1.6 },
  card: { maxWidth: 760, margin: "0 auto", background: "#fff", borderRadius: 16, padding: "28px 24px", boxShadow: "0 6px 24px rgba(20,24,31,.06)" },
  h1: { fontSize: 26, margin: "0 0 4px", lineHeight: 1.25 },
  h2: { fontSize: 18, margin: "26px 0 6px" },
  meta: { color: "#5b6472", fontSize: 14, margin: "0 0 18px" },
  p: { margin: "0 0 10px", fontSize: 15.5 },
  ul: { margin: "0 0 10px", paddingLeft: 20, fontSize: 15.5 },
  aviso: { background: "#eef1ff", borderRadius: 10, padding: "10px 12px", fontSize: 14.5, margin: "0 0 18px" },
};

export default function Privacidade() {
  return (
    <main style={S.main}>
      <article style={S.card}>
        <h1 style={S.h1}>Política de privacidade</h1>
        <p style={S.meta}>Jota Araújo, Executivo Loovi · Juiz de Fora (MG) · Atualizada em {ATUALIZADA}</p>
        <p style={S.aviso}>Esta é a página de um Executivo Loovi, não a página oficial da Loovi. A Loovi e a LTI Seguros S.A. têm políticas de privacidade próprias para quem contrata.</p>

        <h2 style={S.h2}>1. Quem cuida dos seus dados</h2>
        <p style={S.p}>Jota Araújo, Executivo Loovi, responsável por este site, pelas pesquisas e pelo atendimento no WhatsApp {ZAP}. Para qualquer assunto sobre os seus dados, fale por esse WhatsApp.</p>

        <h2 style={S.h2}>2. Quais dados coletamos</h2>
        <ul style={S.ul}>
          <li>Os que você informa nos formulários e pesquisas: nome, WhatsApp, modelo e ano do veículo, placa (quando informada) e as respostas da pesquisa.</li>
          <li>As mensagens que você troca com o atendimento no WhatsApp, inclusive com o Ari, assistente virtual.</li>
          <li>Os dados que você enviar para a cotação, se escolher que o Jota faça por você: nome completo, CPF, e-mail e endereço. O CPF fica guardado de forma criptografada.</li>
          <li>Dados de navegação nas páginas de anúncio, pelo Pixel da Meta (páginas visitadas e se você enviou o formulário), usados para medir os anúncios.</li>
        </ul>

        <h2 style={S.h2}>3. Para que usamos</h2>
        <ul style={S.ul}>
          <li>Preparar e enviar a sua cotação de seguro auto e tirar suas dúvidas.</li>
          <li>Entrar em contato pelo WhatsApp, como você autorizou ao enviar seus dados.</li>
          <li>Acompanhar o seu atendimento até a contratação, se você quiser contratar.</li>
          <li>Medir e melhorar os anúncios.</li>
        </ul>
        <p style={S.p}>Não vendemos seus dados e não enviamos propaganda de outras empresas.</p>

        <h2 style={S.h2}>4. Atendimento com assistente virtual</h2>
        <p style={S.p}>O primeiro atendimento no WhatsApp pode ser feito pelo Ari, um assistente virtual com inteligência artificial. Ele se apresenta como assistente virtual, responde com base nos materiais oficiais e passa a conversa para o Jota quando necessário. Para gerar as respostas, o texto da conversa é processado pela Anthropic, fornecedora da tecnologia de IA, que, pelas regras do serviço, não usa esses dados para treinar a IA.</p>

        <h2 style={S.h2}>5. Com quem compartilhamos</h2>
        <ul style={S.ul}>
          <li>Loovi e LTI Seguros S.A., quando você pede a cotação ou decide contratar.</li>
          <li>Fornecedores que fazem o serviço funcionar: Meta (WhatsApp e Pixel), Supabase (banco de dados), Vercel (hospedagem do site), Cloudflare (proteção contra robôs) e Anthropic (assistente virtual).</li>
          <li>Autoridades, quando a lei exigir.</li>
        </ul>

        <h2 style={S.h2}>6. Por quanto tempo guardamos</h2>
        <p style={S.p}>Conversas do WhatsApp que não viram atendimento são apagadas automaticamente depois de 90 dias sem mensagens. Os dados de quem pediu cotação ficam guardados enquanto houver atendimento ou relação comercial, ou pelo prazo que a lei exigir. Você pode pedir para apagar a qualquer momento.</p>

        <h2 style={S.h2}>7. Seus direitos (LGPD)</h2>
        <p style={S.p}>Você pode pedir para ver, corrigir ou apagar seus dados, saber com quem foram compartilhados e retirar a autorização de contato. No WhatsApp, basta escrever <b>APAGAR</b> para que a conversa e os dados da cotação sejam apagados. Para os outros pedidos, fale pelo WhatsApp {ZAP}.</p>

        <h2 style={S.h2}>8. Segurança</h2>
        <p style={S.p}>Os dados ficam em serviços com acesso restrito e conexão protegida. Só o Jota tem acesso às conversas e aos dados de cotação.</p>

        <h2 style={S.h2}>9. Mudanças</h2>
        <p style={S.p}>Esta política pode ser atualizada. A data no topo mostra a última atualização.</p>
      </article>
    </main>
  );
}
