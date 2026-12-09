import { useEffect } from "react"

// ─── POLÍTICA DE PRIVACIDADE (página pública, sem login) ─────────────────────
// Criada em 02/12/2026. Atualizada em 04/12/2026: localização do motoboy durante a entrega (app nativo 1.0.9).
// Atualizada em 08/12/2026: o serviço de notificações (OneSignal) pode receber registros técnicos de erro/diagnóstico e estatísticas de abertura de notificações (app nativo 1.0.11).
// Endereço: /privacidade. Precisa abrir sem login para qualquer pessoa (exigência da Google Play).
// Se o sistema ou o app passar a coletar algo novo (dado, permissão, serviço de terceiros),
// atualize os itens abaixo e a data de "Última atualização".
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

export default function PoliticaPrivacidade() {
  useTitulo("Política de Privacidade – MotoFast Entregas")
  return (
    <Pagina>
      <Topo titulo="Política de Privacidade" sub="MotoFast Entregas · Última atualização: 08/12/2026" />

      <Secao n="1" titulo="Quem somos">
        <P>A MotoFast Entregas é uma plataforma que conecta lojistas e motoboys para entregas, nas cidades onde estiver disponível. Funciona pelo site e pelo aplicativo.</P>
        <P><Forte>Responsável:</Forte> Alessandro Andrade da Hora (MotoFast Entregas), com sede em São Sebastião/SP. Atuação em Ilhabela/SP e nas demais cidades onde a plataforma estiver disponível.</P>
        <P><Forte>Contato:</Forte> <Link href={`mailto:${EMAIL}`}>{EMAIL}</Link> · WhatsApp <Link href={WHATS_LINK}>{WHATS_TXT}</Link></P>
      </Secao>

      <Secao n="2" titulo="Dados que coletamos">
        <Lista>
          <Li><Forte>Login:</Forte> e-mail e senha. A senha fica guardada no serviço de autenticação, de forma protegida (criptografada). O aplicativo não guarda a senha no aparelho; se você aceitar, o Gerenciador de Senhas do Google pode salvá-la na sua conta Google.</Li>
          <Li><Forte>Motoboy, no cadastro:</Forte> nome completo, CPF, RG, data de nascimento, nome do pai e da mãe, endereço e bairro, telefone, tipo de celular e chave PIX (um texto cadastrado, usado só para pagar os repasses).</Li>
          <Li><Forte>Localização do motoboy:</Forte> veja o item 3 abaixo.</Li>
          <Li><Forte>Status do motoboy:</Forte> se ele está online ou offline.</Li>
          <Li><Forte>Estabelecimento, no cadastro:</Forte> nome, CNPJ, endereço, ponto de referência, bairro, telefone, horário de funcionamento, e nome, CPF, RG e telefone do dono e, se houver, do sócio.</Li>
          <Li><Forte>Pedidos:</Forte> nome, telefone e endereço do cliente final (e a localização desse endereço no mapa), observação do pedido, forma de pagamento, valores e taxas, e os horários de cada etapa da entrega.</Li>
          <Li><Forte>Notificações:</Forte> o identificador do usuário e o código (token) do aparelho para enviar os alertas de chamadas e avisos. O serviço de notificações (OneSignal) também pode receber registros técnicos de erro e diagnóstico (modelo do aparelho, versão do Android e identificadores) e estatísticas de abertura e clique nas notificações, apenas para o funcionamento e a estabilidade das notificações.</Li>
        </Lista>
        <P>O aplicativo <Forte>não processa pagamentos e não guarda dados de cartão</Forte>. Não pede acesso à câmera, fotos, arquivos, contatos, telefone nem microfone, e não envia fotos ou documentos.</P>
        <P>A plataforma é destinada a maiores de 18 anos. Não coletamos dados de menores de idade de forma intencional.</P>
      </Secao>

      <Secao n="3" titulo="Localização do motoboy">
        <P>A localização do motoboy, precisa e aproximada, é usada somente durante a entrega.</P>
        <Lista>
          <Li><Forte>Quando coletamos:</Forte> somente durante a entrega, desde o momento em que o motoboy aceita a corrida até ela ser finalizada ou cancelada, ou até o motoboy ficar offline ou sair do aplicativo. Fora desse período, a localização não é coletada.</Li>
          <Li><Forte>Com o aplicativo minimizado ou a tela apagada:</Forte> a coleta continua enquanto a entrega estiver em andamento. Nesse período o Android mostra uma notificação fixa: "MotoFast está usando sua localização durante a entrega". O aplicativo não usa a permissão de localização em segundo plano.</Li>
          <Li><Forte>Permissão opcional:</Forte> antes de pedir a permissão, o aplicativo mostra uma explicação com os botões "Permitir" e "Agora não". Se o motoboy negar, ele continua trabalhando normalmente, apenas sem o rastreio da entrega. A localização é opcional. O motoboy também pode retirar a permissão a qualquer momento nas configurações do aparelho.</Li>
          <Li><Forte>Para que serve:</Forte> para o empresário e o cliente acompanharem a entrega, para confirmar a chegada do motoboy na loja e para organizar as chamadas.</Li>
          <Li><Forte>Quem vê:</Forte> o empresário daquele pedido, a administração da MotoFast e quem receber o link de rastreio que o empresário envia ao cliente.</Li>
          <Li><Forte>Onde fica guardada:</Forte> no banco de dados do sistema, com a conexão protegida (criptografada). Guardamos apenas a última posição enviada, que é substituída a cada atualização, sem histórico de trajeto. A posição do momento em que o motoboy marca "cheguei na loja" fica registrada no pedido.</Li>
        </Lista>
      </Secao>

      <Secao n="4" titulo="Para que usamos os dados">
        <P>Para cadastrar e verificar usuários, enviar chamadas de entrega aos motoboys, informar o andamento dos pedidos, calcular taxas e repasses, pagar os motoboys, dar suporte, prevenir fraudes e cumprir obrigações legais.</P>
      </Secao>

      <Secao n="5" titulo="Compartilhamento">
        <P>Os dados são compartilhados só no necessário para a entrega (por exemplo, o motoboy recebe o endereço e o nome do cliente; o lojista vê o nome do motoboy que fez a entrega; o cliente final pode acompanhar o andamento do pedido por um link).</P>
        <P>Usamos provedores de tecnologia para o sistema funcionar:</P>
        <Lista>
          <Li><Forte>Supabase:</Forte> banco de dados e login.</Li>
          <Li><Forte>OneSignal e Firebase Cloud Messaging (Google):</Forte> envio das notificações e, no caso do OneSignal, registros técnicos de erro e estatísticas de abertura das notificações.</Li>
          <Li><Forte>Vercel:</Forte> servidor do sistema.</Li>
          <Li><Forte>Google:</Forte> cálculo da localização e da distância a partir de endereços, e o Gerenciador de Senhas, se você aceitar salvar a senha.</Li>
        </Lista>
        <P>Esses provedores só tratam os dados para o funcionamento do serviço. <Forte>Não há anúncios e não vendemos dados pessoais.</Forte> O aplicativo não usa Analytics (estatísticas de uso) nem ferramenta de relatório de erros próprios. Os únicos registros técnicos de erro e diagnóstico, e as estatísticas de abertura e clique em notificações, são os do serviço de notificações (OneSignal), usados apenas para o funcionamento e a estabilidade das notificações.</P>
      </Secao>

      <Secao n="6" titulo="Armazenamento e segurança">
        <P>Os dados ficam em servidores seguros, com acesso restrito. Mantemos os dados enquanto a conta estiver ativa e, depois, apenas pelo prazo exigido por lei.</P>
      </Secao>

      <Secao n="7" titulo="Seus direitos (LGPD)">
        <P>Você pode pedir acesso, correção e exclusão dos seus dados e a exclusão da sua conta, a qualquer momento, pelo e-mail ou WhatsApp acima. Respondemos em até 15 dias.</P>
      </Secao>

      <Secao n="8" titulo="Exclusão da conta">
        <P>No aplicativo, motoboys e empresários têm o botão <Forte>"Excluir minha conta"</Forte>, com confirmação. O pedido é concluído pela administração em até 15 dias.</P>
        <P>Você também pode pedir por e-mail (<Link href={`mailto:${EMAIL}`}>{EMAIL}</Link>) ou WhatsApp (<Link href={WHATS_LINK}>{WHATS_TXT}</Link>), informando o nome e o telefone do cadastro. As instruções estão na página <Link href="/excluir-conta">Excluir conta</Link>.</P>
        <P>Alguns dados podem ser mantidos pelo prazo exigido por lei.</P>
      </Secao>

      <Secao n="9" titulo="Alterações">
        <P>Podemos atualizar esta política. A versão atual fica sempre nesta página.</P>
      </Secao>

      <Voltar />
    </Pagina>
  )
}
