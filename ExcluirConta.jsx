import { useState } from "react";
import { supabase } from "./supabaseClient.js";

// ─── EXCLUIR MINHA CONTA (motoboy e empresário) ───────────────────────────────
// Criado em 19/12/2026. Exigência da Google Play: quem tem cadastro no app precisa
// conseguir pedir a exclusão da conta de dentro do próprio app.
// Como funciona: a pessoa confirma aqui e o pedido é gravado na tabela
// solicitacoes_exclusao (status "pendente"). Quem conclui é o Admin, na aba
// "🗑️ Exclusões" (chama api/excluir-conta.js, que anonimiza os dados pessoais e
// bloqueia o login, sem mexer em pedidos, valores ou fechamentos).
// A página pública /excluir-conta diz "em até 15 dias" — mantenha igual aqui.
export default function ExcluirConta({ tipo, perfilId }) {
  const chave = `motofast_exclusao_${tipo}_${perfilId || "x"}`;
  const [aberto, setAberto] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [enviadoEm, setEnviadoEm] = useState(() => {
    try { return localStorage.getItem(chave) || ""; } catch (e) { return ""; }
  });

  const rotulo = tipo === "motoboy" ? "motoboy" : "estabelecimento";
  const podeEnviar = confirmacao.trim().toUpperCase() === "EXCLUIR" && !enviando;

  async function enviar() {
    setErro("");
    setEnviando(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !perfilId) {
        setErro("Não foi possível identificar a sua conta. Saia e entre de novo, ou fale com o suporte.");
        setEnviando(false);
        return;
      }
      const { error } = await supabase.from("solicitacoes_exclusao").insert({
        user_id: user.id,
        tipo,
        perfil_id: perfilId,
        email: user.email || null,
        motivo: motivo.trim() || null,
        origem: "site",
        status: "pendente",
      });
      if (error) {
        console.log("Erro ao pedir exclusão:", error);
        setErro("Não foi possível enviar o pedido agora. Tente de novo em alguns minutos ou fale com o suporte.");
        setEnviando(false);
        return;
      }
      const agora = new Date().toLocaleDateString("pt-BR");
      try { localStorage.setItem(chave, agora); } catch (e) {}
      setEnviadoEm(agora);
      setAberto(false);
      setEnviando(false);
    } catch (e) {
      console.log("Erro ao pedir exclusão:", e);
      setErro("Não foi possível enviar o pedido agora. Tente de novo em alguns minutos.");
      setEnviando(false);
    }
  }

  return (
    <div style={{textAlign:"center",padding:"28px 16px 36px"}}>
      {enviadoEm ? (
        <div style={{color:"#9ca3af",fontSize:12,lineHeight:1.6,maxWidth:380,margin:"0 auto"}}>
          🗑️ Pedido de exclusão de conta enviado em {enviadoEm}. A equipe da MotoFast conclui em até 15 dias.
          Se precisar, fale com o suporte.
        </div>
      ) : (
        <button onClick={()=>{setErro("");setConfirmacao("");setAberto(true);}}
          style={{background:"transparent",border:"none",color:"#6b7280",fontSize:12,textDecoration:"underline",cursor:"pointer"}}>
          Excluir minha conta
        </button>
      )}

      {aberto && (
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.85)",zIndex:600,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
          <div style={{background:"#111827",border:"1px solid #374151",borderRadius:16,width:"100%",maxWidth:440,maxHeight:"92vh",overflowY:"auto",padding:24,textAlign:"left"}}>
            <div style={{color:"#f87171",fontWeight:900,fontSize:18,marginBottom:10}}>🗑️ Excluir minha conta</div>
            <div style={{color:"#d1d5db",fontSize:13,lineHeight:1.7,marginBottom:12}}>
              Você está pedindo a exclusão da sua conta de {rotulo} na MotoFast.
            </div>
            <ul style={{color:"#d1d5db",fontSize:13,lineHeight:1.7,margin:"0 0 12px",paddingLeft:18}}>
              <li>Seus dados pessoais serão excluídos e você não conseguirá mais entrar com essa conta.</li>
              <li>O pedido é concluído pela equipe da MotoFast em até <b>15 dias</b>.</li>
              <li>Só dá para concluir sem {tipo === "motoboy" ? "corrida em andamento" : "pedido em andamento"}.</li>
              <li>Registros de entregas e valores podem ser mantidos pelo prazo exigido por lei, sem os seus dados pessoais de contato.</li>
              <li>Para entrar de novo no futuro, será preciso fazer um novo cadastro.</li>
            </ul>

            <div style={{color:"#9ca3af",fontSize:12,fontWeight:600,marginBottom:4}}>Motivo (opcional)</div>
            <textarea value={motivo} onChange={e=>setMotivo(e.target.value)} rows={2} maxLength={300}
              placeholder="Se quiser, conte por que está saindo"
              style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"10px 12px",width:"100%",fontSize:14,outline:"none",boxSizing:"border-box",marginBottom:12,resize:"vertical",fontFamily:"inherit"}}/>

            <div style={{color:"#9ca3af",fontSize:12,fontWeight:600,marginBottom:4}}>Para confirmar, digite <b style={{color:"#f87171"}}>EXCLUIR</b></div>
            <input value={confirmacao} onChange={e=>setConfirmacao(e.target.value)} placeholder="EXCLUIR"
              style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"10px 12px",width:"100%",fontSize:14,outline:"none",boxSizing:"border-box",marginBottom:12}}/>

            {erro && <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"10px 12px",marginBottom:12,color:"#f87171",fontSize:13}}>{erro}</div>}

            <div style={{display:"flex",gap:8}}>
              <button onClick={()=>setAberto(false)} disabled={enviando}
                style={{flex:1,padding:"12px",borderRadius:10,background:"#1f2937",border:"none",color:"#d1d5db",fontWeight:700,fontSize:14,cursor:"pointer"}}>
                Voltar
              </button>
              <button onClick={enviar} disabled={!podeEnviar}
                style={{flex:1,padding:"12px",borderRadius:10,background:"#dc2626",border:"none",color:"#fff",fontWeight:800,fontSize:14,cursor:podeEnviar?"pointer":"not-allowed",opacity:podeEnviar?1:0.5}}>
                {enviando ? "Enviando..." : "Pedir exclusão"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
