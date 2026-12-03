import { useEffect } from "react"

// ─── COMO EXCLUIR A CONTA (página pública, sem login) ────────────────────────
// Atualizada em 02/12/2026 — exigida pela Google Play (link separado da política).
// Endereço: /excluir-conta. Precisa abrir sem login para qualquer pessoa.
const EMAIL = "contato.motofastentregas@gmail.com"
const WHATS_TXT = "(12) 99121-3656"
const WHATS_LINK = "https://wa.me/5512991213656"

const cor = { fundo: "#0a0f1a", card: "#111827", borda: "#1f2937", titulo: "#f9fafb", texto: "#d1d5db", suave: "#9ca3af", verde: "#34d399" }

function Secao({ n, titulo, children }) {
  return (
    <section style={{ background: cor.card, border: `1px solid ${cor.borda}`, borderRadius: 14, padding: "20px 22px", marginBottom: 14 }}>
      <h2 style={{ color: cor.verde, fontSize: 17, fontWeight: 800, margin: "0 0 10px" }}>{n ? `${n}. ` : ""}{titulo}</h2>
      <div style={{ color: cor.texto, fontSize: 14.5, lineHeight: 1.7 }}>{children}</div>
    </section>
  )
}

const P = ({ children }) => <p style={{ margin: "0 0 10px" }}>{children}</p>
const Lista = ({ children }) => <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>{children}</ul>
const Li = ({ children }) => <li style={{ marginBottom: 6 }}>{children}</li>
const Forte = ({ children }) => <strong style={{ color: cor.titulo }}>{children}</strong>
const Link = ({ href, children }) => <a href={href} style={{ color: cor.verde, fontWeight: 700 }}>{children}</a>

function Topo({ titulo, sub }) {
  return (
    <div style={{ textAlign: "center", marginBottom: 24 }}>
      <div style={{ color: cor.verde, fontWeight: 900, fontSize: 28, letterSpacing: -1 }}>⚡ MotoFast</div>
      <h1 style={{ color: cor.titulo, fontSize: 24, fontWeight: 800, margin: "12px 0 4px" }}>{titulo}</h1>
      <div style={{ color: cor.suave, fontSize: 13 }}>{sub}</div>
    </div>
  )
}

function Voltar() {
  return (
    <div style={{ textAlign: "center", marginTop: 20 }}>
      <a href="/" style={{ color: cor.suave, fontSize: 13, textDecoration: "none" }}>← Voltar para o início</a>
    </div>
  )
}

function useTitulo(t) {
  useEffect(() => {
    const antes = document.title
    document.title = t
    return () => { document.title = antes }
  }, [])
}

const Pagina = ({ children }) => (
  <div style={{ minHeight: "100vh", background: cor.fundo, fontFamily: "'Inter','Segoe UI',sans-serif", padding: "28px 16px 48px" }}>
    <div style={{ maxWidth: 760, margin: "0 auto" }}>{children}</div>
  </div>
)

export default function ExcluirContaWeb() {
  useTitulo("Excluir conta – MotoFast Entregas")
  return (
    <Pagina>
      <Topo titulo="Excluir minha conta" sub="MotoFast Entregas · Como pedir a exclusão da conta e dos dados" />

      <Secao titulo="Pelo aplicativo">
        <P>Motoboys e empresários podem pedir a exclusão direto no aplicativo:</P>
        <Lista>
          <Li>Entre na sua conta.</Li>
          <Li>Toque em <Forte>"Excluir minha conta"</Forte> (nas telas do Motoboy e do Empresário).</Li>
          <Li>Confirme o pedido.</Li>
        </Lista>
        <P>O pedido é concluído pela administração da MotoFast em até <Forte>15 dias</Forte>.</P>
      </Secao>

      <Secao titulo="Por e-mail ou WhatsApp">
        <P>Se não consegue entrar no aplicativo, envie o pedido para:</P>
        <Lista>
          <Li>E-mail: <Link href={`mailto:${EMAIL}`}>{EMAIL}</Link></Li>
          <Li>WhatsApp: <Link href={WHATS_LINK}>{WHATS_TXT}</Link></Li>
        </Lista>
        <P>Informe o <Forte>nome e o telefone do cadastro</Forte>, para localizarmos a sua conta. Respondemos em até 15 dias.</P>
      </Secao>

      <Secao titulo="O que acontece com os seus dados">
        <P>Sua conta e seus dados pessoais são excluídos. Alguns dados podem ser mantidos pelo prazo exigido por lei.</P>
        <P>Para saber quais dados coletamos e como usamos, leia a <Link href="/privacidade">Política de Privacidade</Link>.</P>
      </Secao>

      <Voltar />
    </Pagina>
  )
}
