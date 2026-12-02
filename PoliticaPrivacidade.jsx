import { useEffect } from "react"

// ─── POLÍTICA DE PRIVACIDADE (página pública, sem login) ─────────────────────
// Criada em 02/12/2026 — exigida pela Google Play Store.
// Endereço: /privacidade. Precisa abrir sem login para qualquer pessoa.
// Se o sistema passar a coletar algo novo (dado, permissão, serviço de terceiros),
// atualize os itens abaixo e a data de "Última atualização".

const EMAIL = "contato.motofastentregas@gmail.com"
const WHATS_TXT = "(12) 99121-3656"
const WHATS_LINK = "https://wa.me/5512991213656"

const cor = { fundo: "#0a0f1a", card: "#111827", borda: "#1f2937", titulo: "#f9fafb", texto: "#d1d5db", suave: "#9ca3af", verde: "#34d399" }

function Secao({ n, titulo, children }) {
  return (
    <section style={{ background: cor.card, border: `1px solid ${cor.borda}`, borderRadius: 14, padding: "20px 22px", marginBottom: 14 }}>
      <h2 style={{ color: cor.verde, fontSize: 17, fontWeight: 800, margin: "0 0 10px" }}>{n}. {titulo}</h2>
      <div style={{ color: cor.texto, fontSize: 14.5, lineHeight: 1.7 }}>{children}</div>
    </section>
  )
}

const P = ({ children }) => <p style={{ margin: "0 0 10px" }}>{children}</p>
const Lista = ({ children }) => <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>{children}</ul>
const Li = ({ children }) => <li style={{ marginBottom: 6 }}>{children}</li>
const Forte = ({ children }) => <strong style={{ color: cor.titulo }}>{children}</strong>
const Link = ({ href, children }) => <a href={href} style={{ color: cor.verde, fontWeight: 700 }}>{children}</a>

export default function PoliticaPrivacidade() {
  useEffect(() => {
    const tituloAntes = document.title
    document.title = "Política de Privacidade – MotoFast Entregas"
    return () => { document.title = tituloAntes }
  }, [])

  return (
    <div style={{ minHeight: "100vh", background: cor.fundo, fontFamily: "'Inter','Segoe UI',sans-serif", padding: "28px 16px 48px" }}>
      <div style={{ maxWidth: 760, margin: "0 auto" }}>

        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <div style={{ color: cor.verde, fontWeight: 900, fontSize: 28, letterSpacing: -1 }}>⚡ MotoFast</div>
          <h1 style={{ color: cor.titulo, fontSize: 24, fontWeight: 800, margin: "12px 0 4px" }}>Política de Privacidade</h1>
          <div style={{ color: cor.suave, fontSize: 13 }}>MotoFast Entregas · Última atualização: 02/12/2026</div>
        </div>

        <Secao n="1" titulo="Quem somos">
          <P>A MotoFast Entregas é uma plataforma que conecta lojistas e motoboys para entregas, nas cidades onde estiver disponível.</P>
          <P><Forte>Responsável:</Forte> Alessandro Andrade da Hora (MotoFast Entregas), São Sebastião/SP.</P>
          <P><Forte>Contato:</Forte> <Link href={`mailto:${EMAIL}`}>{EMAIL}</Link> · WhatsApp <Link href={WHATS_LINK}>{WHATS_TXT}</Link></P>
        </Secao>

        <Secao n="2" titulo="Dados que coletamos">
          <Lista>
            <Li><Forte>Cadastro de motoboys:</Forte> nome completo, CPF, RG, data de nascimento, nome do pai e da mãe, endereço e bairro, telefone, e-mail, chave PIX (para receber os pagamentos) e tipo de celular.</Li>
            <Li><Forte>Cadastro de lojistas:</Forte> nome do estabelecimento, CNPJ, endereço e ponto de referência, telefone, horário de funcionamento, e nome, CPF, RG, WhatsApp e e-mail do responsável.</Li>
            <Li><Forte>Pedidos:</Forte> nome e telefone do cliente final, endereço de entrega (e a localização desse endereço no mapa), valor e forma de pagamento, e os horários de cada etapa da entrega.</Li>
            <Li><Forte>Localização do motoboy:</Forte> coletada somente enquanto há uma entrega em andamento, para acompanhar o pedido, e no momento em que ele marca a chegada na loja. Guardamos apenas a última posição enviada.</Li>
            <Li><Forte>Notificações:</Forte> um identificador do aparelho/conta, necessário para enviar os alertas de chamadas e avisos do app.</Li>
            <Li><Forte>Acesso:</Forte> e-mail e senha da conta (a senha fica guardada de forma protegida, criptografada).</Li>
          </Lista>
          <P>A plataforma é destinada a maiores de 18 anos. Não coletamos dados de menores de idade de forma intencional.</P>
        </Secao>

        <Secao n="3" titulo="Para que usamos">
          <P>Para cadastrar e verificar usuários, enviar chamadas de entrega aos motoboys, informar o andamento dos pedidos, calcular taxas e repasses, pagar os motoboys, dar suporte, prevenir fraudes e cumprir obrigações legais.</P>
        </Secao>

        <Secao n="4" titulo="Compartilhamento">
          <P>Os dados são compartilhados só no necessário para a entrega (por exemplo, o motoboy recebe o endereço e o nome do cliente; o lojista vê o nome do motoboy que fez a entrega).</P>
          <P>Usamos provedores de tecnologia para o sistema funcionar: <Forte>Supabase</Forte> (banco de dados e login), <Forte>Vercel</Forte> (hospedagem), <Forte>OneSignal</Forte> (notificações) e <Forte>Google Maps</Forte> (cálculo de distância a partir dos endereços). Eles recebem apenas o necessário para prestar o serviço.</P>
          <P><Forte>Não vendemos dados pessoais.</Forte></P>
        </Secao>

        <Secao n="5" titulo="Armazenamento e segurança">
          <P>Os dados ficam em servidores seguros, com acesso restrito. Mantemos os dados enquanto a conta estiver ativa e pelo prazo exigido por lei.</P>
        </Secao>

        <Secao n="6" titulo="Seus direitos (LGPD)">
          <P>Você pode pedir acesso, correção, exclusão dos seus dados e a exclusão da sua conta, a qualquer momento, pelo e-mail ou WhatsApp acima. Respondemos em até 15 dias.</P>
        </Secao>

        <Secao n="7" titulo="Exclusão da conta">
          <P>Para excluir sua conta e seus dados, envie o pedido para <Link href={`mailto:${EMAIL}`}>{EMAIL}</Link> ou WhatsApp <Link href={WHATS_LINK}>{WHATS_TXT}</Link>, com o nome e telefone do cadastro. Você também pode usar a página <Link href="/excluir-conta">Excluir conta</Link>.</P>
        </Secao>

        <Secao n="8" titulo="Alterações">
          <P>Podemos atualizar esta política. A versão atual fica sempre nesta página.</P>
        </Secao>

        <div style={{ textAlign: "center", marginTop: 20 }}>
          <a href="/" style={{ color: cor.suave, fontSize: 13, textDecoration: "none" }}>← Voltar para o início</a>
        </div>
      </div>
    </div>
  )
}
