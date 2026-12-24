import { useState, useEffect, useRef } from "react";
import { supabase } from "./supabaseClient.js";
import ExcluirConta from "./ExcluirConta.jsx";


// 20/12/2026: números com ponto de milhar e vírgula decimal (1.052,80), pra bater o olho
const milhar = (v) => Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const milharInt = (v) => Number(v || 0).toLocaleString("pt-BR");

// Adicionado em 24/09/2026 a pedido do Alessandro: detecta sozinho se está
// no verão (alta temporada em Ilhabela), sem precisar lembrar de avisar
// ninguém. Verão no Brasil = 21/dez a 20/mar (datas praticamente fixas todo
// ano). Fora disso (outono, inverno, primavera) = baixa temporada.
function estamosNoVerao() {
  const agora = new Date();
  const mes = agora.getMonth() + 1;
  const dia = agora.getDate();
  if (mes === 12 && dia >= 21) return true;
  if (mes === 1 || mes === 2) return true;
  if (mes === 3 && dia <= 20) return true;
  return false;
}
function prazoChegadaMotoboyMin() {
  return 15; // sempre 15 min (verão e baixa temporada) — decisão 04/11
}
// Busca TODAS as linhas de uma consulta do Supabase, em páginas de 1.000.
// Adicionado em 28/09/2026: o Supabase devolve no MÁXIMO 1.000 linhas por
// consulta e não avisa quando corta. Quando a tabela de pedidos passou de
// 1.000, as linhas mais antigas simplesmente pararam de chegar — sumiu um mês
// inteiro do Dashboard (e podia errar ranking e totais em dinheiro). Esta
// função pede página por página até acabar. "montarConsulta" precisa devolver
// a consulta COM ordem fixa (incluindo desempate por id), senão as páginas
// podem repetir ou pular linhas.
async function buscarTodasPaginado(montarConsulta, tamanhoPagina = 1000) {
  const todas = [];
  for (let pagina = 0; pagina < 200; pagina++) {
    const inicio = pagina * tamanhoPagina;
    const { data, error } = await montarConsulta().range(inicio, inicio + tamanhoPagina - 1);
    if (error) { console.error("Erro ao buscar página de dados:", error); return { data: null, error }; }
    if (!data || data.length === 0) break;
    todas.push(...data);
    if (data.length < tamanhoPagina) break;
  }
  return { data: todas, error: null };
}

// Formata minutos de atraso de um jeito fácil de ler: "5 min", "45 min",
// "1h 5min", "2h" — sem precisar ninguém fazer conta na cabeça.
function formatarAtraso(minutosAtraso) {
  const min = Math.floor(minutosAtraso);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}min`;
}

function dataLocalISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth()+1).padStart(2,"0");
  const d = String(date.getDate()).padStart(2,"0");
  return `${y}-${m}-${d}`;
}

function segundaFeiraDaSemana(date) {
  const d = new Date(date);
  const diaSemana = d.getDay();
  const diff = diaSemana === 0 ? -6 : 1 - diaSemana;
  const segunda = new Date(d);
  segunda.setDate(d.getDate() + diff);
  return dataLocalISO(segunda);
}

const MOTOBOY_VAZIO = {
  id: null,
  nomeCompleto: "Carregando...",
  tel: "",
  pix: "",
  bairroBase: "",
};

const PG = {
  pix:      { label:"Pix",      icon:"💠", cor:"#34d399" },
  dinheiro: { label:"Dinheiro", icon:"💵", cor:"#fbbf24" },
  cartao:   { label:"Cartão",   icon:"💳", cor:"#60a5fa" },
};

const CONTAS_MONITORAMENTO_IDS = [
  "c98107a7-1fd1-4429-9502-d8496501347d",
  "a8cc6740-ca4d-4bb1-9292-0b81ce8f18be",
];

function Card({ children, style={} }) {
  return <div style={{background:"#111827",border:"1px solid #1f2937",borderRadius:12,padding:"18px 22px",...style}}>{children}</div>;
}
function Btn({ children, onClick, cor="verde", small, full, disabled }) {
  const cores = {verde:{bg:"#10b981",c:"#fff"},perigo:{bg:"#ef4444",c:"#fff"},cinza:{bg:"#1f2937",c:"#d1d5db"},amarelo:{bg:"#f59e0b",c:"#000"},azul:{bg:"#3b82f6",c:"#fff"}};
  const c = cores[cor]||cores.verde;
  return (
    <button onClick={onClick} disabled={disabled}
      style={{background:c.bg,color:c.c,border:"none",borderRadius:8,padding:small?"6px 14px":"10px 18px",fontSize:small?12:14,fontWeight:700,cursor:disabled?"not-allowed":"pointer",opacity:disabled?0.4:1,width:full?"100%":"auto"}}>
      {children}
    </button>
  );
}
function Tag({ label, cor="#34d399" }) {
  return <span style={{background:cor+"22",color:cor,padding:"3px 10px",borderRadius:12,fontSize:12,fontWeight:700,border:`1px solid ${cor}44`}}>{label}</span>;
}
function Overlay({ children, maxW=480, borderColor="#1f2937" }) {
  return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.92)",zIndex:300,display:"flex",alignItems:"center",justifyContent:"center",padding:14}}>
      <div style={{background:"#111827",border:`2px solid ${borderColor}`,borderRadius:16,width:"100%",maxWidth:maxW,maxHeight:"94vh",overflow:"auto",padding:24}}>
        {children}
      </div>
    </div>
  );
}

const SONS = {
  two_tone: {
    label:"Dois Tons", emoji:"🎵", descricao:"Alternância entre dois tons — estilo ambulância",
    tocarCtx:(ctx)=>{
      [700,900,700,900].forEach((f,i)=>{
        const o=ctx.createOscillator(),g=ctx.createGain();
        o.connect(g);g.connect(ctx.destination);
        o.frequency.value=f;o.type="square";
        g.gain.setValueAtTime(0.9,ctx.currentTime+i*0.2);
        g.gain.exponentialRampToValueAtTime(0.001,ctx.currentTime+i*0.2+0.18);
        o.start(ctx.currentTime+i*0.2);o.stop(ctx.currentTime+i*0.2+0.18);
      });
    }
  },
};

const TEMPO_PEDIDO = 30;
const INTERVALO_SOM = 5;
const MAX_TENTATIVAS = 10;
const TEMPO_COOLDOWN_RECUSA_MS = 60 * 1000;
const SUPORTE_TEL = "5512991213656";
const SUPORTE_HORARIO = "Seg-Sex 9h-22h • Sáb 9h-19h • Dom/feriados: fechado";

let _audioCtx = null;

function getAudioCtx() {
  if (!_audioCtx) {
    _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (_audioCtx.state === "suspended") {
    _audioCtx.resume();
  }
  return _audioCtx;
}

// Adicionado em 20/09/2026: o navegador só libera tocar som sozinho depois
// de alguma interação da pessoa na página (política de autoplay). O alarme
// de cancelamento dispara sozinho, sem clique nenhum na hora — então sem
// isso aqui, ele podia ficar mudo se o motoboy não tivesse tocado em nada
// há um tempo. Essa função "destrava" o áudio a cada toque na tela,
// garantindo que na hora do alarme o som já esteja liberado.
function destravarAudioNoToque() {
  try { getAudioCtx(); } catch(e) { /* silencioso — só uma tentativa de destravar */ }
}

function tocarSomEscolhido(tipoSom) {
  try {
    const ctx = getAudioCtx();
    SONS[tipoSom]?.tocarCtx(ctx);
  } catch(e) { console.log("Som bloqueado:", e); }
}

async function dispararNotificacaoPush(titulo, corpo) {
  try {
    if (window.OneSignal) {
      console.log("Push OneSignal:", titulo);
    }
    if (!("Notification" in window)) return;
    if (Notification.permission !== "granted") return;
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.ready;
    reg.showNotification(titulo, {
      body: corpo,
      icon: "/favicon.svg",
      badge: "/favicon.svg",
      vibrate: [200, 100, 200, 100, 200],
      requireInteraction: true,
      data: { url: "/motoboy" },
    });
  } catch(e) { console.log("Push bloqueado:", e); }
}

function ModalPedidoDisponivel({ pedido, tipoSom, onAceitar, onRecusar }) {
  const [tick, setTick] = useState(0);
  const [pulsando, setPulsando] = useState(true);

  useEffect(()=>{
    const t = setInterval(()=>setTick(x=>x+1), 1000);
    return ()=>clearInterval(t);
  },[]);

  const ultimoToqueRef = useRef(-1);
  useEffect(()=>{
    const intervalo = setInterval(()=>{
      const decorrido = Math.floor((Date.now()-pedido.criadoEm)/1000);
      const toqueAtual = Math.floor(decorrido / INTERVALO_SOM);
      if (toqueAtual !== ultimoToqueRef.current && decorrido < TEMPO_PEDIDO) {
        ultimoToqueRef.current = toqueAtual;
        tocarSomEscolhido(tipoSom);
      }
    }, 500);
    return ()=>clearInterval(intervalo);
  },[pedido.criadoEm, tipoSom]);

  useEffect(()=>{
    const t = setInterval(()=>setPulsando(x=>!x), 500);
    return ()=>clearInterval(t);
  },[]);

  const decorrido = Math.floor((Date.now()-pedido.criadoEm)/1000);
  const restantes = Math.max(0, TEMPO_PEDIDO - decorrido);
  const pct = (restantes/TEMPO_PEDIDO)*100;
  const corTimer = pct>50?"#34d399":pct>25?"#fbbf24":"#ef4444";

  // Adicionado em 07/09/2026: conta de monitoramento vendo um pedido que
  // ainda é prioridade de outro motoboy — toca e mostra igual normal, só que
  // sem poder aceitar até a janela de prioridade passar. `tick` (acima) já
  // força rerender a cada segundo, então esse cálculo atualiza sozinho.
  const segundosBloqueado = pedido.bloqueadoAtePrioridade
    ? Math.max(0, Math.ceil((new Date(pedido.bloqueadoAtePrioridade).getTime() - Date.now())/1000))
    : 0;
  const aindaBloqueado = segundosBloqueado > 0;

  return (
    <Overlay maxW={460} borderColor={pulsando?"#34d399":"#1a5c3a"}>
      <div style={{textAlign:"center",marginBottom:16}}>
        <div style={{fontSize:52,marginBottom:8}}>🏍️</div>
        <div style={{color:"#34d399",fontWeight:900,fontSize:24}}>Novo Pedido!</div>
        <div style={{color:"#6b7280",fontSize:13,marginTop:4}}>
          {aindaBloqueado ? "Prioridade de outro motoboy agora — só acompanhando" : "Aceite rápido — primeiro a aceitar fica com a entrega"}
        </div>
      </div>

      <div style={{marginBottom:16}}>
        <div style={{background:"#1f2937",borderRadius:6,height:10,overflow:"hidden",marginBottom:6}}>
          <div style={{background:corTimer,height:10,width:`${pct}%`,transition:"width 1s linear",borderRadius:6}}/>
        </div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <span style={{color:corTimer,fontWeight:700,fontSize:14}}>⏱ {restantes}s para expirar</span>
          <span style={{color:"#4b5563",fontSize:11}}>🔔 som a cada 5s</span>
        </div>
      </div>

      <div style={{background:"#0f172a",borderRadius:12,padding:"16px",marginBottom:14}}>
        <div style={{textAlign:"center",marginBottom:14,paddingBottom:14,borderBottom:"1px solid #1f2937"}}>
          <div style={{color:"#6b7280",fontSize:12,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:4}}>Você vai receber</div>
          <div style={{color:"#34d399",fontWeight:900,fontSize:48,lineHeight:1}}>R${pedido.taxa}</div>
          {(pedido.taxaRetorno>0 || pedido.taxaDeslocamento>0) && (
            <div style={{color:"#9ca3af",fontSize:12,marginTop:6,lineHeight:1.5}}>
              R${milhar((Number(pedido.taxa)-Number(pedido.taxaRetorno||0)-Number(pedido.taxaDeslocamento||0)))} da entrega
              {pedido.taxaDeslocamento>0 && <> + <span style={{color:"#93c5fd",fontWeight:700}}>R${milhar(Number(pedido.taxaDeslocamento))} de deslocamento</span></>}
              {pedido.taxaRetorno>0 && <> + <span style={{color:"#93c5fd",fontWeight:700}}>R${milhar(Number(pedido.taxaRetorno))} de retorno</span></>}
            </div>
          )}
        </div>

        <div style={{marginBottom:10}}>
          <div style={{color:"#60a5fa",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>🏪 1º — Buscar no estabelecimento</div>
          <div style={{color:"#f9fafb",fontWeight:700,fontSize:15}}>{pedido.empresaNome}</div>
          <div style={{color:"#9ca3af",fontSize:13,marginTop:2}}>{pedido.empresaEndereco||"Perequê, Ilhabela/SP"}{pedido.empresaBairro ? ` — ${pedido.empresaBairro}` : ""}</div>
          {pedido.empresaRef && <div style={{color:"#fbbf24",fontSize:12,marginTop:3}}>📌 Ref: {pedido.empresaRef}</div>}
          {pedido.empresaTel && (
            <a href={`https://wa.me/55${pedido.empresaTel.replace(/\D/g,"")}`} target="_blank" rel="noreferrer"
              style={{display:"inline-block",marginTop:8,background:"#0f2540",color:"#60a5fa",padding:"5px 12px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none"}}>
              💬 Falar com o estabelecimento
            </a>
          )}
        </div>

        <div style={{marginBottom:12}}>
          <div style={{color:"#34d399",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>🏠 2º — Entregar para</div>
          <div style={{color:"#f9fafb",fontWeight:700,fontSize:16}}>{pedido.clienteNome}</div>
          <div style={{color:"#f9fafb",fontWeight:600,fontSize:14,marginTop:2}}>{pedido.rua}, {pedido.num}</div>
          <div style={{color:"#34d399",fontSize:14,marginTop:2}}>{pedido.bairro} — Ilhabela/SP</div>
          {pedido.ref && <div style={{color:"#fbbf24",fontSize:13,marginTop:4}}>📌 {pedido.ref}</div>}
          {pedido.obs && <div style={{color:"#a78bfa",fontSize:13,marginTop:4,background:"#1a1a2e",borderRadius:6,padding:"6px 10px"}}>💬 Obs: {pedido.obs}</div>}
        </div>

        <div style={{textAlign:"center",background:"#111827",borderRadius:10,padding:"12px",marginBottom:0}}>
          <div style={{color:"#6b7280",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:4}}>Forma de pagamento</div>
          <div style={{color:PG[pedido.pagamento]?.cor,fontWeight:900,fontSize:22}}>{PG[pedido.pagamento]?.icon} {PG[pedido.pagamento]?.label}</div>
        </div>
        {pedido.pagamento==="dinheiro" && (
          <div style={{background:"#3d2a00",border:"1px solid #fbbf24",borderRadius:8,padding:"10px 14px",marginTop:10}}>
            {pedido.valorPedido ? (
              <>
                <div style={{color:"#fbbf24",fontSize:13,fontWeight:900,marginBottom:2}}>💵 Cobrar R${milhar(pedido.valorPedido)}</div>
                {pedido.troco ? (
                  <div style={{color:"#fbbf24",fontSize:13,fontWeight:700}}>🪙 Cliente paga com R${milhar(pedido.valorReceber)} — levar troco de R${milhar(pedido.troco)}</div>
                ) : (
                  <div style={{color:"#fbbf24",fontSize:12}}>Sem troco — valor exato</div>
                )}
              </>
            ) : (
              <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>💵 Cobrar na entrega e retornar com o dinheiro</div>
            )}
          </div>
        )}
        {pedido.pagamento==="cartao" && (
          <div style={{background:"#1a2f4a",border:"1px solid #60a5fa",borderRadius:8,padding:"10px 14px",marginTop:10}}>
            {pedido.valorPedido ? (
              <div style={{color:"#60a5fa",fontSize:13,fontWeight:900}}>💳 Cobrar R${milhar(pedido.valorPedido)} na maquininha</div>
            ) : (
              <div style={{color:"#60a5fa",fontSize:12,fontWeight:700}}>💳 Pegar a maquininha no estabelecimento</div>
            )}
          </div>
        )}
        {pedido.taxaRetorno>0 && (
          <div style={{background:"#1a2f4a",border:"1px dashed #60a5fa",borderRadius:8,padding:"8px 14px",marginTop:10,color:"#93c5fd",fontSize:12,fontWeight:700,lineHeight:1.5}}>
            ↩️ Depois da entrega, volte ao estabelecimento para devolver {pedido.pagamento==="cartao"?"a maquininha":"o dinheiro"}. Você ganha +R${milhar(Number(pedido.taxaRetorno))} de retorno.
          </div>
        )}
        {pedido.pagamento==="pix" && <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:8,padding:"8px 12px",marginTop:10}}><div style={{color:"#34d399",fontSize:12,fontWeight:700}}>💠 Pix já pago — só entregar</div></div>}
      </div>

      <div style={{display:"flex",gap:10}}>
        <button onClick={()=>{
          if (!window.confirm("Tem certeza que quer recusar essa corrida?")) return;
          onRecusar();
        }} style={{flex:1,padding:"14px",borderRadius:10,background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",fontWeight:700,fontSize:15,cursor:"pointer"}}>
          ❌ Recusar
        </button>
        {aindaBloqueado ? (
          <button disabled style={{flex:2,padding:"14px",borderRadius:10,background:"#1f2937",border:"1px solid #f59e0b66",color:"#fbbf24",fontWeight:800,fontSize:15,cursor:"not-allowed"}}>
            ⏳ Aguarde {segundosBloqueado}s — prioridade de outro
          </button>
        ) : (
          <button onClick={onAceitar} style={{flex:2,padding:"14px",borderRadius:10,background:"#10b981",border:"none",color:"#fff",fontWeight:900,fontSize:20,cursor:"pointer"}}>
            ✅ ACEITAR
          </button>
        )}
      </div>
    </Overlay>
  );
}


// ============================================================
// TURNOS (04/11/2026) — o motoboy reserva sozinho um turno com garantia.
// Regra (desde 02/12/2026): ficar ONLINE e disponível durante o turno; só perde a garantia se ficar
// OFFLINE por mais de 10 minutos SEGUIDOS dentro do turno. Pausas curtas não contam; cada saída é contada separada.
// ============================================================
// Janela (inicio/fim) de um turno, igual a funcao turno_janela do banco (horario de Brasilia; se o fim e <= inicio, vira o dia seguinte).
function janelaTurno(c, data, turno) {
  if (!c) return null;
  const hm = (t) => String(t || "").slice(0, 5);
  const ini = new Date(`${data}T${hm(turno === "almoco" ? c.almoco_inicio : c.noite_inicio)}:00-03:00`);
  let fim = new Date(`${data}T${hm(turno === "almoco" ? c.almoco_fim : c.noite_fim)}:00-03:00`);
  if (isNaN(ini) || isNaN(fim)) return null;
  if (fim <= ini) fim = new Date(fim.getTime() + 24 * 3600 * 1000);
  return { ini, fim };
}

// 10/12/2026: aviso na tela inicial quando o motoboy tem turno com garantia em andamento e esta OFFLINE
// (por exemplo, depois de cancelar uma corrida, que deixa o app offline sozinho). Mostra quanto tempo falta
// para completar 10 minutos seguidos offline. A hora da saida vem do banco (saiu_offline_em, gravada pelo
// gatilho turnos_livres_offline), entao vale tambem se ele fechar e abrir o app.
// ─── AVISO DE FECHAMENTO (24/12/2026) ─────────────────────────────────────────
// Igual ao da loja: lê periodos_fechamento (cadastrado pelo Admin/SQL). Antes do horário
// avisa que a MotoFast para de receber pedidos; durante o período mostra "fechada".
// Quem recusa pedido novo das lojas é o banco (trigger trg_aa_bloquear_fechamento);
// aqui o motoboy só é avisado. Imagem opcional: /fim-de-ano-2026.png (pasta public).
function fmtHoraFech(iso) {
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t) => p.find(x => x.type === t)?.value || "";
  return { data: `${g("day")}/${g("month")}`, hora: g("minute") === "00" ? `${Number(g("hour"))}h` : `${Number(g("hour"))}h${g("minute")}` };
}
function AvisoFechamento({ motoboyId }) {
  const [periodos, setPeriodos] = useState([]);
  const [agora, setAgora] = useState(Date.now());
  const [visto, setVisto] = useState(true);
  const [semImagem, setSemImagem] = useState(false);

  useEffect(() => {
    if (!motoboyId) return;
    let vivo = true;
    async function ler() {
      const { data } = await supabase.from("periodos_fechamento")
        .select("id, titulo, mensagem, aviso_a_partir_de, inicio, fim")
        .eq("ativo", true).gt("fim", new Date().toISOString()).order("inicio");
      if (vivo) setPeriodos(data || []);
    }
    ler();
    const t = setInterval(ler, 300000);
    const r = setInterval(() => setAgora(Date.now()), 15000);
    return () => { vivo = false; clearInterval(t); clearInterval(r); };
  }, [motoboyId]);

  const ativo = periodos.find(p => agora >= new Date(p.inicio).getTime() && agora < new Date(p.fim).getTime());
  const proximo = periodos.find(p => agora < new Date(p.inicio).getTime() && agora >= new Date(p.aviso_a_partir_de || p.inicio).getTime());
  const p = ativo || proximo;
  const chave = p ? `aviso_fech_mb_${p.id}_${ativo ? "f" : "a"}` : null;

  useEffect(() => {
    if (!chave) return;
    let jaViu = false;
    try { jaViu = sessionStorage.getItem(chave) === "1"; } catch (e) {}
    setVisto(jaViu);
  }, [chave]);

  if (!p) return null;
  const fechaEm = fmtHoraFech(p.inicio);
  const reabreEm = fmtHoraFech(p.fim);
  const faltam = Math.max(0, Math.floor((new Date(p.inicio).getTime() - agora) / 60000));
  const faltamTxt = faltam >= 60 ? `${Math.floor(faltam / 60)} h e ${faltam % 60} min` : `${faltam} min`;
  const titulo = ativo
    ? `⏸️ MotoFast fechada: sem entregas novas até ${reabreEm.data}`
    : `⏰ Às ${fechaEm.hora} de ${fechaEm.data} não entram mais entregas na MotoFast`;
  const adiante = ativo
    ? `Horário de fim de ano: as lojas não conseguem chamar motoboy agora. As entregas voltam em ${reabreEm.data}, a partir das ${reabreEm.hora}.`
    : `Horário de fim de ano: depois das ${fechaEm.hora} não entram entregas novas das lojas, até ${reabreEm.data} às ${reabreEm.hora}. Faltam ${faltamTxt}.`;
  const cor = ativo ? "#ef4444" : "#f59e0b";

  function fechar() {
    try { sessionStorage.setItem(chave, "1"); } catch (e) {}
    setVisto(true);
  }

  return (
    <>
      <div style={{background: ativo ? "#3d1010" : "#2a1a00", borderBottom: `2px solid ${cor}`, padding: "12px 20px"}}>
        <div style={{maxWidth: 600, margin: "0 auto"}}>
          <div style={{color: ativo ? "#f87171" : "#fbbf24", fontWeight: 800, fontSize: 14}}>{titulo}</div>
          <div style={{color: "#e5e7eb", fontSize: 13, marginTop: 3, lineHeight: 1.5}}>{adiante}</div>
        </div>
      </div>

      {!visto && (
        <div style={{position: "fixed", inset: 0, background: "rgba(0,0,0,0.88)", zIndex: 500, display: "flex", alignItems: "center", justifyContent: "center", padding: 16, overflowY: "auto"}}>
          <div style={{background: "#111827", border: `2px solid ${cor}`, borderRadius: 16, maxWidth: 440, width: "100%", padding: "22px 20px", margin: "auto"}}>
            <div style={{color: ativo ? "#f87171" : "#fbbf24", fontWeight: 900, fontSize: 18, lineHeight: 1.3}}>{titulo}</div>
            {!semImagem && (
              <img src="/fim-de-ano-2026.png" alt="Horário de fim de ano" onError={() => setSemImagem(true)}
                style={{width: "100%", borderRadius: 10, marginTop: 14, display: "block"}}/>
            )}
            <div style={{color: "#e5e7eb", fontSize: 14, marginTop: 14, lineHeight: 1.6}}>{adiante}</div>
            {ativo
              ? <div style={{color: "#9ca3af", fontSize: 13, marginTop: 10, lineHeight: 1.6}}>{p.mensagem}</div>
              : <div style={{color: "#9ca3af", fontSize: 13, marginTop: 10, lineHeight: 1.6}}>Boas festas! Equipe MotoFast.</div>}
            <button onClick={fechar} style={{marginTop: 18, width: "100%", background: "#10b981", color: "#fff", border: "none", borderRadius: 10, padding: "12px 0", fontWeight: 800, fontSize: 15, cursor: "pointer"}}>
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function AvisoOfflineTurno({ motoboyId, online }) {
  const [aviso, setAviso] = useState(null);
  const [agora, setAgora] = useState(Date.now());

  useEffect(() => {
    if (!motoboyId || online) { setAviso(null); return; }
    let vivo = true;
    async function buscar() {
      const { data: c } = await supabase.from("config_turnos").select("*").eq("id", 1).maybeSingle();
      const { data: m } = await supabase.from("turnos_livres_inscricoes")
        .select("data, turno, saiu_offline_em, piso")
        .eq("motoboy_id", motoboyId).is("cancelado_em", null).is("fechado_em", null)
        .eq("perdeu_garantia", false).not("saiu_offline_em", "is", null);
      if (!vivo) return;
      const t = Date.now();
      const item = (m || []).map(r => ({ r, j: janelaTurno(c, r.data, r.turno) }))
        .find(x => x.j && t >= x.j.ini.getTime() && t < x.j.fim.getTime());
      setAviso(item ? { saiuEm: new Date(item.r.saiu_offline_em).getTime(), piso: Number(item.r.piso ?? c?.piso) || 0 } : null);
    }
    const primeiro = setTimeout(buscar, 1500); // o gatilho do banco grava a saida logo depois de ficar offline
    const intervalo = setInterval(buscar, 15000);
    return () => { vivo = false; clearTimeout(primeiro); clearInterval(intervalo); };
  }, [motoboyId, online]);

  useEffect(() => {
    if (!aviso) return;
    const t = setInterval(() => setAgora(Date.now()), 10000);
    return () => clearInterval(t);
  }, [aviso]);

  if (online || !aviso) return null;
  const min = Math.max(0, Math.floor((agora - aviso.saiuEm) / 60000));
  const falta = 10 - min;
  const passou = falta < 0 || (falta === 0 && agora - aviso.saiuEm >= 10 * 60000);
  return (
    <div style={{marginBottom:14,borderRadius:12,padding:"12px 14px",lineHeight:1.5,fontSize:13,
      background: passou ? "#2a0f0f" : "#2a1f0a", border: `1px solid ${passou ? "#ef4444" : "#fbbf24"}`, color:"#f9fafb"}}>
      {passou ? (
        <>
          <div style={{fontWeight:800,color:"#f87171"}}>⚠️ Você passou de 10 minutos offline</div>
          <div>Neste turno você recebe só as entregas que fizer, sem a garantia. Fique online agora para pegar as corridas do resto do turno. Se foi um problema, avise o suporte.</div>
        </>
      ) : (
        <>
          <div style={{fontWeight:800,color:"#fbbf24"}}>⏳ Você está offline durante o seu turno com garantia</div>
          <div>Volte a ficar <b>online</b> em até <b>{Math.max(1, falta)} min</b> para não perder a garantia{aviso.piso ? ` de R$${aviso.piso.toFixed(2).replace(".", ",")}` : ""}. Cancelar uma corrida deixa você offline automaticamente: toque em "Entrar" para voltar.</div>
        </>
      )}
    </div>
  );
}

function TurnosMotoboy({ motoboyId }) {
  const [cfg, setCfg] = useState(null);
  const [resumo, setResumo] = useState([]);
  const [minhas, setMinhas] = useState([]);
  const [prog, setProg] = useState({});
  const [carregando, setCarregando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const hoje = dataLocalISO();
  const fim7 = (() => { const d = new Date(); d.setDate(d.getDate() + 62); return dataLocalISO(d); })();
  const ini14 = (() => { const d = new Date(); d.setDate(d.getDate() - 14); return dataLocalISO(d); })();
  const rotulo = (t) => t === "almoco" ? "☀️ Almoço" : "🌙 Noite";
  const diaFmt = (iso) => new Date(iso + "T12:00:00-03:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });
  const fmtR = (v) => "R$" + milhar(v);

  async function carregar() {
    const { data: c } = await supabase.from("config_turnos").select("*").eq("id", 1).maybeSingle();
    setCfg(c || null);
    const { data: r } = await supabase.rpc("turnos_livres_resumo", { p_ini: hoje, p_fim: fim7 });
    setResumo(r || []);
    if (motoboyId) {
      const { data: m } = await supabase.from("turnos_livres_inscricoes").select("*")
        .eq("motoboy_id", motoboyId).gte("data", ini14).order("data", { ascending: false });
      setMinhas(m || []);
      // Quanto ja fiz no turno (08/12/2026) - MESMA conta do fechamento da madrugada (fechar_turnos_livres):
      // soma taxa_motoboy dos pedidos entregues (ou cancelamento cobrado) cujo horario
      // (entregue_em, senao cancelado_em, senao criado_em) cai dentro da janela do turno.
      try {
        const agoraMs = Date.now();
        const atuais = (m || [])
          .filter(x => !x.cancelado_em && !x.fechado_em)
          .map(x => ({ x, j: janelaTurno(c, x.data, x.turno) }))
          .filter(o => o.j && agoraMs >= o.j.ini.getTime() && agoraMs < o.j.fim.getTime() + 36 * 3600 * 1000);
        if (atuais.length === 0) {
          setProg({});
        } else {
          const minIni = new Date(Math.min(...atuais.map(o => o.j.ini.getTime())) - 6 * 3600 * 1000).toISOString();
          const { data: peds } = await supabase.from("pedidos")
            .select("taxa_motoboy, status, cancelamento_cobrado, entregue_em, cancelado_em, criado_em")
            .eq("motoboy_id", motoboyId).gte("criado_em", minIni);
          const mapa = {};
          atuais.forEach(({ x, j }) => {
            let fez = 0, qtd = 0;
            (peds || []).forEach(pd => {
              if (!(pd.status === "entregue" || pd.cancelamento_cobrado === true)) return;
              const ref = new Date(pd.entregue_em || pd.cancelado_em || pd.criado_em);
              if (ref >= j.ini && ref < j.fim) { fez += Number(pd.taxa_motoboy) || 0; qtd += 1; }
            });
            mapa[x.id] = { fez: +fez.toFixed(2), qtd };
          });
          setProg(mapa);
        }
      } catch (e) { console.log("Nao consegui calcular o progresso do turno:", e); }
    }
    setCarregando(false);
  }
  useEffect(() => { carregar(); const t = setInterval(carregar, 5000); return () => clearInterval(t); }, [motoboyId]);

  function horarios(turno) {
    return turno === "almoco" ? [cfg.almoco_inicio, cfg.almoco_fim] : [cfg.noite_inicio, cfg.noite_fim];
  }
  function prazoAte(data, turno) {
    const [ini] = horarios(turno);
    return new Date(new Date(`${data}T${ini}:00-03:00`).getTime() - (Number(cfg.antecedencia_min) || 0) * 60000);
  }
  // Prazo para SAIR do turno por conta própria (depois disso, só pelo suporte).
  function prazoSair(data, turno) {
    const [ini] = horarios(turno);
    return new Date(new Date(`${data}T${ini}:00-03:00`).getTime() - (Number(cfg.cancelar_ate_min ?? 150) || 0) * 60000);
  }

  async function reservar(data, turno) {
    if (ocupado) return;
    if (!window.confirm(`Reservar o turno ${turno === "almoco" ? "do almoço" : "da noite"} de ${diaFmt(data)}?\n\nVocê precisa ficar ONLINE e disponível durante o turno. Se ficar offline por mais de 10 minutos seguidos, perde a garantia de ${fmtR(cfg.piso)}. Cancelar uma corrida deixa você offline automaticamente: volte a ficar online logo em seguida.\n\nVocê se compromete a aceitar as corridas que tocarem. Recusas sem motivo podem fazer você perder a garantia ou a vaga.`)) return;
    setOcupado(true);
    const { error } = await supabase.from("turnos_livres_inscricoes").insert({ data, turno, motoboy_id: motoboyId });
    setOcupado(false);
    if (error) { alert("Não foi possível reservar: " + error.message); carregar(); return; }
    alert("✅ Turno reservado!");
    carregar();
  }
  async function cancelar(data, turno) {
    const minha = minhas.find(m => m.data === data && m.turno === turno && !m.cancelado_em);
    if (!minha) return;
    if (!window.confirm("Cancelar sua reserva deste turno?")) return;
    const { error } = await supabase.from("turnos_livres_inscricoes").update({ cancelado_em: new Date().toISOString() }).eq("id", minha.id);
    if (error) { alert("Não foi possível cancelar: " + error.message); return; }
    carregar();
  }

  if (carregando) return <div style={{color:"#6b7280",padding:20}}>Carregando...</div>;
  if (!cfg) return <div style={{color:"#6b7280",padding:20}}>Turnos ainda não disponíveis.</div>;

  const agora = new Date();
  // Turnos que ja comecaram e ainda nao foram fechados pelo sistema (acontecendo agora, ou que acabaram e aguardam o fechamento da madrugada).
  const turnosAtuais = minhas.filter(m => {
    if (m.cancelado_em || m.fechado_em) return false;
    const j = janelaTurno(cfg, m.data, m.turno);
    return !!j && agora >= j.ini && agora.getTime() < j.fim.getTime() + 36 * 3600 * 1000;
  });
  const historicoTurnos = minhas.filter(m => !m.cancelado_em && (m.fechado_em || (m.data < hoje && !turnosAtuais.some(t => t.id === m.id))));

  return (
    <div>
      <div style={{marginBottom:12}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>🗓️ Turnos com garantia</div>
        <div style={{color:"#6b7280",fontSize:13}}>Reserve um turno e ganhe no mínimo {fmtR(cfg.piso)} por turno.</div>
      </div>

      {turnosAtuais.map(m => {
        const j = janelaTurno(cfg, m.data, m.turno);
        const acabou = !!j && agora >= j.fim;
        const meta = Number(m.piso ?? cfg.piso) || 0;
        const pr = prog[m.id];
        const fez = pr ? pr.fez : 0;
        const bateu = meta > 0 && fez >= meta;
        const falta = Math.max(0, meta - fez);
        const pct = meta > 0 ? Math.min(100, Math.round((fez / meta) * 100)) : 0;
        return (
          <div key={m.id} style={{background:"#0f172a",border:`1px solid ${acabou?"#fbbf24":"#34d399"}`,borderRadius:12,padding:"12px 14px",marginBottom:14}}>
            <div style={{color:acabou?"#fbbf24":"#34d399",fontWeight:800,fontSize:14}}>
              {acabou ? "🏁 Seu turno acabou" : "🟢 Você está dentro do seu turno"}
            </div>
            <div style={{color:"#9ca3af",fontSize:12,marginTop:2,textTransform:"capitalize"}}>{diaFmt(m.data)} · {rotulo(m.turno)}</div>
            {!pr ? (
              <div style={{color:"#6b7280",fontSize:12,marginTop:6}}>Calculando…</div>
            ) : (
              <>
                <div style={{color:"#f9fafb",fontWeight:800,fontSize:15,marginTop:8}}>
                  {acabou ? "Você fez" : "Você já fez"} {fmtR(fez)} <span style={{color:"#6b7280",fontWeight:600,fontSize:12}}>de {fmtR(meta)} · {pr.qtd} entrega{pr.qtd!==1?"s":""}</span>
                </div>
                <div style={{background:"#1f2937",borderRadius:4,height:6,marginTop:6}}>
                  <div style={{background:bateu?"#34d399":"#fbbf24",borderRadius:4,height:6,width:`${pct}%`}}/>
                </div>
                {m.perdeu_garantia ? (
                  <div style={{color:"#f87171",fontSize:12,marginTop:8,lineHeight:1.4}}>Você ficou mais de 10 minutos offline durante o turno — sem garantia neste turno (você recebe só as entregas que fez).</div>
                ) : bateu ? (
                  <div style={{color:"#34d399",fontSize:12,fontWeight:700,marginTop:8,lineHeight:1.4}}>🏆 Você bateu a meta! A MotoFast não precisa completar nada.</div>
                ) : acabou ? (
                  <div style={{color:"#fbbf24",fontSize:12,fontWeight:700,marginTop:8,lineHeight:1.4}}>A MotoFast vai completar {fmtR(falta)} para chegar na garantia. Valor previsto: o resultado final é confirmado de madrugada.</div>
                ) : (
                  <div style={{color:"#9ca3af",fontSize:12,marginTop:8,lineHeight:1.4}}>Faltam {fmtR(falta)} para a meta. Se terminar o turno abaixo dela, a MotoFast completa a diferença.</div>
                )}
              </>
            )}
          </div>
        );
      })}

      <div style={{background:"#0f172a",border:"1px solid #1f2937",borderRadius:10,padding:"10px 14px",marginBottom:14,color:"#d1d5db",fontSize:12,lineHeight:1.5}}>
        <b style={{color:"#fbbf24"}}>Como funciona:</b> depois de reservar, você pode sair do turno por conta própria só até {(() => { const t = Number(cfg.cancelar_ate_min ?? 150) || 0; const h = Math.floor(t/60), mi = t%60; return h > 0 ? (mi > 0 ? `${h}h${String(mi).padStart(2,"0")}` : `${h}h`) : `${mi} min`; })()} antes do início; depois disso, só pelo suporte. Você fica <b>online e disponível durante o turno</b>. Se as suas entregas somarem menos de {fmtR(cfg.piso)}, a MotoFast completa a diferença no pagamento. Se você ficar <b>offline por mais de 10 minutos seguidos</b>, perde a garantia e recebe só as entregas que fez. Pausas curtas (até 10 minutos) não contam, e cada uma é contada separada. Atenção: <b>cancelar uma corrida deixa você offline automaticamente</b>, então toque em "Entrar" de novo logo em seguida.
        <div style={{marginTop:8}}>
          Durante o turno, você se compromete a <b>aceitar as corridas que tocarem</b> para você. O turno com garantia tem prioridade: a corrida toca primeiro para quem está nele, e recusar sem motivo prejudica quem espera o pedido. Recusas sem motivo podem fazer você perder a garantia ou a vaga nos próximos turnos, a critério da MotoFast. Se houver um motivo real (moto com problema, risco, endereço que não dá para atender), avise o suporte pelo WhatsApp que a gente avalia.
        </div>
      </div>

      {resumo.length === 0 && (
        <div style={{color:"#6b7280",fontSize:14,padding:"16px 4px"}}>Nenhuma vaga aberta nos próximos dias. Volte mais tarde.</div>
      )}

      {resumo.map((r, idx) => {
        const mesTitulo = new Date(r.data + "T12:00:00-03:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
        const mostrarMes = idx === 0 || mesTitulo !== new Date(resumo[idx-1].data + "T12:00:00-03:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
        const [ini, fim] = horarios(r.turno);
        const livres = Math.max(0, r.vagas - r.ocupadas);
        const prazo = prazoAte(r.data, r.turno);
        const encerrado = agora > prazo;
        const minhaRes = minhas.find(x => x.data === r.data && x.turno === r.turno && !x.cancelado_em);
        return (
          <div key={r.data + r.turno}>
          {mostrarMes && <div style={{color:"#9ca3af",fontSize:12,fontWeight:800,textTransform:"uppercase",letterSpacing:1,margin:"14px 0 8px"}}>{mesTitulo}</div>}
          <div style={{background:"#111827",border:`1px solid ${r.reservado_por_mim?"#34d399":"#1f2937"}`,borderRadius:12,padding:"14px 16px",marginBottom:10}}>
            <div style={{display:"flex",justifyContent:"space-between",gap:10,flexWrap:"wrap",alignItems:"center"}}>
              <div>
                <div style={{color:"#f9fafb",fontWeight:800,fontSize:15,textTransform:"capitalize"}}>{diaFmt(r.data)}</div>
                <div style={{color:"#9ca3af",fontSize:13,marginTop:2}}>{rotulo(r.turno)} · {ini} às {fim}</div>
                <div style={{color:"#fbbf24",fontSize:12,fontWeight:700,marginTop:2}}>💰 Garantia de {fmtR(minhaRes?.piso ?? cfg.piso)}</div>
                <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>
                  {livres > 0 ? `${livres} vaga${livres>1?"s":""} livre${livres>1?"s":""}` : "Sem vagas"} · reservas até {prazo.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}
                </div>
              </div>
              <div>
                {r.reservado_por_mim ? (
                  <div style={{textAlign:"right"}}>
                    <div style={{color:"#34d399",fontWeight:800,fontSize:13,marginBottom:4}}>✅ Reservado</div>
                    {agora <= prazoSair(r.data, r.turno)
                      ? <>
                          <Btn small cor="cinza" onClick={() => cancelar(r.data, r.turno)}>Sair do turno</Btn>
                          <div style={{color:"#6b7280",fontSize:11,marginTop:3}}>Você pode sair até {prazoSair(r.data, r.turno).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}</div>
                        </>
                      : <div style={{maxWidth:220}}>
                          <div style={{color:"#fbbf24",fontSize:11,lineHeight:1.4,marginBottom:4}}>O prazo para sair deste turno já passou. Para sair, fale com o suporte da MotoFast.</div>
                          <a href={`https://wa.me/${SUPORTE_TEL}`} target="_blank" rel="noreferrer" style={{background:"#0a2a1e",color:"#34d399",padding:"4px 10px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none"}}>💬 Falar com o suporte</a>
                        </div>}
                  </div>
                ) : encerrado ? (
                  <span style={{color:"#6b7280",fontSize:12,fontWeight:700}}>Reservas encerradas</span>
                ) : livres > 0 ? (
                  <Btn onClick={() => reservar(r.data, r.turno)} disabled={ocupado}>Reservar</Btn>
                ) : (
                  <span style={{color:"#f87171",fontSize:12,fontWeight:700}}>Cheio</span>
                )}
              </div>
            </div>
          </div>
          </div>
        );
      })}

      {historicoTurnos.length > 0 && (
        <div style={{marginTop:20}}>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Meus turnos anteriores</div>
          {historicoTurnos.map(m => {
            const completar = Number(m.valor_completar) || 0;
            return (
              <div key={m.id} style={{background:"#111827",border:"1px solid #1f2937",borderRadius:10,padding:"10px 14px",marginBottom:8}}>
                <div style={{color:"#f9fafb",fontWeight:700,fontSize:13,textTransform:"capitalize"}}>{diaFmt(m.data)} · {rotulo(m.turno)}</div>
                {m.perdeu_garantia
                  ? <div style={{color:"#f87171",fontSize:12,marginTop:3}}>Você ficou mais de 10 minutos offline durante o turno — sem garantia neste turno.</div>
                  : m.fechado_em
                    ? <>
                        <div style={{color:"#34d399",fontSize:12,marginTop:3}}>
                          ✅ Turno cumprido · entregas {fmtR(m.ganho_entregas)}{completar > 0 ? ` · a MotoFast completa ${fmtR(completar)}` : " · você bateu a meta"}
                        </div>
                        {completar > 0 && (m.pago
                          ? <div style={{color:"#34d399",fontSize:12,fontWeight:700,marginTop:3}}>💰 MotoFast pagou {fmtR(completar)} referente a este turno{m.pago_em ? ` em ${new Date(m.pago_em).toLocaleDateString("pt-BR")}` : ""}</div>
                          : <div style={{color:"#fbbf24",fontSize:12,marginTop:3}}>⏳ Aguardando pagamento da MotoFast</div>)}
                      </>
                    : <div style={{color:"#6b7280",fontSize:12,marginTop:3}}>Calculando o resultado…</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Adicionado em 18/11/2026: formata a duração em MM:SS (ou H:MM:SS passando de 1 hora)
// pro cronômetro de entrega que aparece pro motoboy depois de "Saí do estabelecimento".
function formatarCronometro(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const dois = n => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${dois(m)}:${dois(sec)}` : `${dois(m)}:${dois(sec)}`;
}

// Adicionado em 28/11/2026: nome do ranking = primeiro nome + primeiro sobrenome, pulando
// da/de/do/dos/das/e. Ex.: "David da Silva Oliveira" vira "David Silva" (antes aparecia "David Da").
function nomeRanking(nomeCompleto) {
  const partes = String(nomeCompleto || "").trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return "";
  const ligacoes = new Set(["da", "de", "do", "dos", "das", "e"]);
  const primeiro = partes[0];
  const sobrenome = partes.slice(1).find(p => !ligacoes.has(p.toLowerCase()));
  return sobrenome ? `${primeiro} ${sobrenome}` : primeiro;
}

function CorridaAtiva({ corrida, onEntregar, onEntregarItem, onCancelar, onCancelarItem }) {
  const [pedidosEntregues, setPedidosEntregues] = useState([]);
  const [saiuEstab, setSaiuEstab] = useState({});
  // 18/11/2026: horário (ISO) em que o motoboy clicou "Saí do estabelecimento" e o tempo
  // final de cada entrega (pra congelar o cronômetro quando finaliza). O que vem do banco
  // (p.saiuEstabelecimentoEm) vale mais — aqui é só pra reagir na hora do clique.
  const [saiuEm, setSaiuEm] = useState({});
  const [tempoEntrega, setTempoEntrega] = useState({});
  // Adicionado em 18/10/2026: botão "Cheguei na loja". Guarda o horário em que o
  // motoboy avisou que chegou (por pedido). O que vem do banco (p.chegouLojaEm)
  // vale mais que isso — aqui é só pra a tela reagir na hora do clique.
  const [chegouLoja, setChegouLoja] = useState({});
  const entregandoAgoraRef = useRef({}); // 14/11/2026: impede registrar a mesma entrega duas vezes
  const [modalCancelar, setModalCancelar] = useState(false);
  const [motivoCancelamento, setMotivoCancelamento] = useState("");
  const [motivoCustom, setMotivoCustom] = useState("");
  const [modalCancelarItem, setModalCancelarItem] = useState(null); // id do pedido, ou null
  const [motivoItem, setMotivoItem] = useState("");
  // Adicionado em 24/09/2026: atualiza a tela sozinha a cada segundo, pro
  // cronômetro do prazo de chegada contar em tempo real.
  const [, setTickCorrida] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTickCorrida(x => x + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // Aceite "efetivo" do pedido: o próprio, ou o mais antigo da mesma corrida
  // (pedido adicionado depois herda o relógio da corrida).
  function aceitoEfetivoMs(p) {
    if (p.aceitoEm) return new Date(p.aceitoEm).getTime();
    const tempos = corrida.pedidos.map(x => x.aceitoEm).filter(Boolean).map(x => new Date(x).getTime());
    return tempos.length ? Math.min(...tempos) : null;
  }

  // Botão "Cheguei na loja": grava o horário no banco (o 1º clique vale — não
  // sobrescreve) pra TODOS os pedidos dessa corrida que são do mesmo
  // estabelecimento, e depois anexa a localização do celular na hora do clique
  // (prova de que ele estava lá). Se a localização falhar, o horário já está salvo.
  async function chegueiNaLoja(p) {
    const agora = new Date().toISOString();
    const ids = corrida.pedidos
      .filter(x => x.empresaNome === p.empresaNome && !x.chegouLojaEm && !chegouLoja[x.id] && !pedidosEntregues.includes(x.id))
      .map(x => x.id);
    if (!ids.includes(p.id)) ids.push(p.id);
    setChegouLoja(prev => { const n = { ...prev }; ids.forEach(id => { n[id] = agora; }); return n; });
    const { error } = await supabase.from("pedidos")
      .update({ chegou_loja_em: agora })
      .in("id", ids)
      .is("chegou_loja_em", null);
    if (error) { console.error("Erro ao gravar chegada na loja:", error); return; }
    try {
      const pos = await new Promise((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 }));
      await supabase.from("pedidos")
        .update({ chegou_loja_lat: pos.coords.latitude, chegou_loja_lng: pos.coords.longitude })
        .in("id", ids)
        .eq("chegou_loja_em", agora);
    } catch (e) { /* sem localização: o horário continua gravado */ }
  }

  async function sairEstabelecimento(pedidoId) {
    const agoraISO = new Date().toISOString();
    setSaiuEstab(prev=>({...prev,[pedidoId]:true}));
    setSaiuEm(prev=>({...prev,[pedidoId]:agoraISO}));
    await supabase.from("pedidos").update({
      status: "saiu_estabelecimento",
      saiu_estabelecimento_em: agoraISO,
    }).eq("id", pedidoId);
  }

  async function marcarEntregue(pedidoId) {
    if (pedidosEntregues.includes(pedidoId)) return; // 14/11/2026: já entregue, não registra de novo
    const novos = [...pedidosEntregues, pedidoId];
    setPedidosEntregues(novos);
    // 18/11/2026: congela o cronômetro de entrega no momento em que finaliza.
    try {
      const pAtual = corrida.pedidos.find(x => x.id === pedidoId);
      const iniISO = saiuEm[pedidoId] || (pAtual && pAtual.saiuEstabelecimentoEm);
      if (iniISO) setTempoEntrega(prev => ({ ...prev, [pedidoId]: Date.now() - new Date(iniISO).getTime() }));
    } catch (e) { /* só visual */ }
    // Corrigido em 07/09/2026 a pedido do Alessandro: antes, o banco só era
    // atualizado quando TODOS os pedidos da corrida terminavam juntos — até
    // lá, mesmo o que já tinha sido entregue continuava marcado como "a
    // caminho" pro Admin, sem jeito de saber qual já foi de fato entregue
    // quando o motoboy está com várias corridas ao mesmo tempo. Agora cada
    // uma grava sozinha, na hora, assim que confirmada.
    try { await onEntregarItem(pedidoId); } catch (e) { console.error("Erro ao gravar entrega:", e); }
    // CORRIGIDO em 04/11/2026: a decisão de "acabou a corrida?" olhava só a lista
    // que estava na tela naquele instante. Se um pedido tinha acabado de ser
    // adicionado à corrida pelo estabelecimento e a tela ainda não tinha
    // recebido, a corrida inteira sumia ao entregar o primeiro. Agora confere
    // no banco se ainda existe pedido ativo nessa corrida antes de encerrar.
    let acabou = corrida.pedidos.map(p=>p.id).every(id=>novos.includes(id));
    try {
      if (corrida.id) {
        const { data: restantes, error } = await supabase.from("pedidos")
          .select("id").eq("corrida_id", corrida.id).in("status", ["aceito","saiu_estabelecimento"]);
        if (!error && restantes && restantes.filter(r => r.id !== pedidoId).length > 0) acabou = false;
      }
    } catch (e) { /* mantém a conta local */ }
    if (acabou) setTimeout(()=>onEntregar(), 800);
  }

  function abrirGPSEstab(p) {
    // 28/11/2026: inclui o BAIRRO da loja no destino. Antes ia só "endereço, Ilhabela" e,
    // sem número, o Google levava o motoboy pra uma rua de mesmo nome em outro bairro.
    const bairroLoja = (p.empresaBairro || "").trim();
    const jaTemBairro = bairroLoja && (p.empresaEndereco || "").toLowerCase().includes(bairroLoja.toLowerCase());
    const destino = p.empresaEndereco
      ? `${p.empresaEndereco}${bairroLoja && !jaTemBairro ? ", " + bairroLoja : ""}, Ilhabela, SP`
      : `${p.empresaNome}${bairroLoja ? ", " + bairroLoja : ""}, Ilhabela, SP, Brasil`;
    const end = encodeURIComponent(destino);
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${end}&travelmode=driving`,"_blank");
  }
  function abrirGPSCliente(p) {
    const destino = `${p.rua}, ${p.num}, ${p.bairro}, Ilhabela, SP`;
    const end = encodeURIComponent(destino);
    const urlWeb = `https://www.google.com/maps/search/?api=1&query=${end}`;
    window.open(urlWeb, "_blank");
  }

  return (
    <div>
      <div style={{marginBottom:14}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>🏍️ Corrida em Andamento</div>
        <div style={{color:"#6b7280",fontSize:13}}>{corrida.pedidos.length} pedido{corrida.pedidos.length!==1?"s":""} · {pedidosEntregues.length}/{corrida.pedidos.length} entregues</div>
      </div>

      <div style={{background:"#1f2937",borderRadius:6,height:8,marginBottom:16}}>
        <div style={{background:"#34d399",borderRadius:6,height:8,width:`${(pedidosEntregues.length/corrida.pedidos.length)*100}%`,transition:"width 0.5s"}}/>
      </div>

      {corrida.pedidos.map((p,i)=>{
        const entregue = pedidosEntregues.includes(p.id);
        // Corrigido em 18/10/2026: além do clique em memória, considera o status do banco —
        // senão, ao bloquear o celular/trocar de app e voltar, o botão "Saí do estabelecimento" reaparece.
        const saiu = saiuEstab[p.id] || p.statusBanco === "saiu_estabelecimento";
        const pg = PG[p.pagamento]||{icon:"•",cor:"#9ca3af",label:p.pagamento};
        return (
          <Card key={p.id} style={{marginBottom:12,border:`1px solid ${entregue?"#34d399":saiu?"#fbbf24":"#3b82f6"}`,background:entregue?"#0a1f14":"#111827"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10}}>
              <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
                {entregue ? <Tag label="✅ Entregue" cor="#34d399"/>
                  : saiu ? <Tag label="🏍️ A caminho do cliente" cor="#fbbf24"/>
                  : <Tag label={`📦 Pedido #${i+1} — Buscar no estabelecimento`} cor="#60a5fa"/>}
              </div>
              <div style={{textAlign:"right"}}>
                <div style={{color:pg.cor,fontSize:13,fontWeight:700}}>{pg.icon} {pg.label}</div>
                <div style={{color:"#34d399",fontWeight:900,fontSize:22}}>R${p.taxa}</div>
              </div>
            </div>

            {!entregue && !saiu && (
              <div>
                <div style={{background:"#1a2f4a",border:"1px solid #3b82f6",borderRadius:10,padding:"12px 14px",marginBottom:10}}>
                  <div style={{color:"#60a5fa",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>🏪 1º — Ir buscar no estabelecimento</div>
                  <div style={{color:"#f9fafb",fontWeight:700,fontSize:15}}>{p.empresaNome}</div>
                  <div style={{color:"#9ca3af",fontSize:13,marginTop:2}}>{p.empresaEndereco||"Perequê, Ilhabela/SP"}{p.empresaBairro ? ` — ${p.empresaBairro}` : ""}</div>
                  {p.empresaRef && <div style={{color:"#fbbf24",fontSize:12,marginTop:3}}>📌 Ref: {p.empresaRef}</div>}
                  {(()=>{
                    // Adicionado em 24/09/2026 a pedido do Alessandro:
                    // cronômetro do prazo de 12min pra chegar no
                    // estabelecimento, contado a partir do aceite — some
                    // sozinho assim que ele clica "Saí do estabelecimento"
                    // (já não faz mais sentido depois disso).
                    // Se o pedido não tem o próprio horário de aceite (ex: foi
                    // adicionado pelo empresário por uma página ainda na versão
                    // antiga), usa o horário do aceite mais antigo da MESMA
                    // corrida — o motoboy já está a caminho desde então.
                    const temposAceite = corrida.pedidos.map(x => x.aceitoEm).filter(Boolean).map(x => new Date(x).getTime());
                    const aceitoEmEfetivo = p.aceitoEm
                      ? new Date(p.aceitoEm).getTime()
                      : (temposAceite.length ? Math.min(...temposAceite) : null);
                    if (!aceitoEmEfetivo) return null;
                    // Atualizado em 18/10/2026: o cronômetro do prazo PARA assim que ele
                    // clica "Cheguei na loja" (o tempo de espera do pedido é outro relógio).
                    if (p.chegouLojaEm || chegouLoja[p.id]) return null;
                    const PRAZO_CHEGADA_MIN = prazoChegadaMotoboyMin();
                    const minutosDesdeAceite = Math.max(0, (Date.now() - aceitoEmEfetivo) / 60000);
                    const dentroDoPrazo = minutosDesdeAceite < PRAZO_CHEGADA_MIN;
                    const minutosRestantes = Math.max(0, Math.ceil(PRAZO_CHEGADA_MIN - minutosDesdeAceite));
                    return (
                      <div style={{marginTop:8,padding:"6px 12px",borderRadius:8,fontSize:12,fontWeight:800,textAlign:"center",
                        background:dentroDoPrazo?"#0d3d2e":"#3d1010",color:dentroDoPrazo?"#34d399":"#f87171"}}>
                        {dentroDoPrazo
                          ? `⏱️ Você está no prazo — chegue em até ${minutosRestantes} min`
                          : `⏱️ Você está ${formatarAtraso(minutosDesdeAceite - PRAZO_CHEGADA_MIN)} atrasado`}
                      </div>
                    );
                  })()}
                  {(()=>{
                    const chegouISO = p.chegouLojaEm || chegouLoja[p.id];
                    if (!chegouISO) return null;
                    const aceitoMs = aceitoEfetivoMs(p);
                    const chegouMs = new Date(chegouISO).getTime();
                    const minAteChegar = aceitoMs ? (chegouMs - aceitoMs) / 60000 : null;
                    const prazo = prazoChegadaMotoboyMin();
                    const noPrazo = minAteChegar != null && minAteChegar <= prazo;
                    const inicioEsperaMs = Math.max(chegouMs, p.criadoEm ? new Date(p.criadoEm).getTime() : 0);
                    const espera = Math.max(0, Date.now() - inicioEsperaMs);
                    const mm = Math.floor(espera / 60000), ss = Math.floor((espera % 60000) / 1000);
                    return (
                      <div style={{marginTop:8}}>
                        {minAteChegar != null && (
                          <div style={{padding:"6px 12px",borderRadius:8,fontSize:12,fontWeight:800,textAlign:"center",marginBottom:6,
                            background:noPrazo?"#0d3d2e":"#3d1010",color:noPrazo?"#34d399":"#f87171"}}>
                            {noPrazo
                              ? `✅ Você chegou em ${formatarAtraso(minAteChegar)} — no prazo`
                              : `✅ Você chegou em ${formatarAtraso(minAteChegar)} (${formatarAtraso(minAteChegar - prazo)} de atraso)`}
                          </div>
                        )}
                        <div style={{padding:"6px 12px",borderRadius:8,fontSize:12,fontWeight:800,textAlign:"center",background:"#3d2a00",color:"#fbbf24"}}>
                          ⏳ Aguardando o pedido há {mm}m {String(ss).padStart(2,"0")}s
                        </div>
                      </div>
                    );
                  })()}
                  {p.empresaTel && (
                    <div style={{display:"flex",gap:8,marginTop:8,flexWrap:"wrap"}}>
                      <a href={`https://wa.me/55${p.empresaTel.replace(/\D/g,"")}`} target="_blank" rel="noreferrer"
                        style={{background:"#0f2540",color:"#60a5fa",padding:"4px 10px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none"}}>💬 Falar com o estabelecimento</a>
                      <a href={`tel:${p.empresaTel.replace(/\D/g,"")}`}
                        style={{background:"#0f2540",color:"#60a5fa",padding:"4px 10px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none"}}>📱 Ligar</a>
                    </div>
                  )}
                  <button onClick={()=>abrirGPSEstab(p)} style={{marginTop:8,width:"100%",padding:"9px",borderRadius:8,background:"#1e3a5f",border:"1px solid #3b82f6",color:"#60a5fa",fontWeight:700,fontSize:13,cursor:"pointer"}}>
                    🗺️ Abrir rota para o estabelecimento
                  </button>
                  {p.empresaTel && (
                    <div style={{color:"#4b5563",fontSize:11,textAlign:"center",marginTop:6}}>
                      💡 Não achou o local? Manda mensagem no WhatsApp do estabelecimento acima
                    </div>
                  )}
                </div>

                <div style={{background:"#0f172a",border:"1px solid #1f2937",borderRadius:10,padding:"12px 14px",marginBottom:10}}>
                  <div style={{color:"#6b7280",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>🏠 2º — Depois, entregar para</div>
                  <div style={{color:"#f9fafb",fontWeight:700,fontSize:15}}>{p.clienteNome}</div>
                  <div style={{color:"#d1d5db",fontWeight:600,fontSize:14,marginTop:2}}>{p.rua}, {p.num}</div>
                  <div style={{color:"#9ca3af",fontSize:13,marginTop:2}}>{p.bairro} — Ilhabela/SP</div>
                  {p.ref && <div style={{color:"#fbbf24",fontSize:12,marginTop:3}}>📌 Ref: {p.ref}</div>}
                  {p.obs && <div style={{color:"#a78bfa",fontSize:12,marginTop:3,background:"#1a1a2e",borderRadius:6,padding:"5px 8px"}}>💬 Obs: {p.obs}</div>}
                  <div style={{color:"#4b5563",fontSize:11,marginTop:6}}>📵 Contato do cliente libera depois que você clicar em "Saí do estabelecimento"</div>
                </div>

                {p.pagamento==="dinheiro" && (
                  <div style={{background:"#3d2a00",border:"1px solid #fbbf24",borderRadius:8,padding:"10px 14px",marginBottom:10}}>
                    {p.valorPedido ? (
                      <>
                        <div style={{color:"#fbbf24",fontSize:13,fontWeight:900}}>💵 Cobrar R${milhar(p.valorPedido)}</div>
                        {p.troco ? (
                          <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>🪙 Recebe R${milhar(p.valorReceber)} — troco de R${milhar(p.troco)}</div>
                        ) : <div style={{color:"#fbbf24",fontSize:11}}>Sem troco</div>}
                      </>
                    ) : <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>💵 Cobrar na entrega e retornar com o dinheiro</div>}
                  </div>
                )}
                {p.pagamento==="cartao" && (
                  <div style={{background:"#1a2f4a",border:"1px solid #60a5fa",borderRadius:8,padding:"10px 14px",marginBottom:10}}>
                    {p.valorPedido ? (
                      <div style={{color:"#60a5fa",fontSize:13,fontWeight:900}}>💳 Cobrar R${milhar(p.valorPedido)} na maquininha</div>
                    ) : <div style={{color:"#60a5fa",fontSize:12,fontWeight:700}}>💳 Pegar a maquininha no estabelecimento</div>}
                  </div>
                )}
                {p.taxaRetorno>0 && (
                  <div style={{background:"#1a2f4a",border:"1px dashed #60a5fa",borderRadius:8,padding:"8px 14px",marginBottom:10,color:"#93c5fd",fontSize:12,fontWeight:700,lineHeight:1.5}}>
                    ↩️ Depois da entrega, volte ao estabelecimento para devolver {p.pagamento==="cartao"?"a maquininha":"o dinheiro"}. Você ganha +R${milhar(Number(p.taxaRetorno))} de retorno.
                  </div>
                )}

                {!(p.chegouLojaEm || chegouLoja[p.id]) ? (
                  <>
                    <button onClick={()=>{
                      // 13/11/2026: trava contra clique sem querer (um motoboy marcou "cheguei" estando longe e o estabelecimento ficou esperando à toa).
                      if (!window.confirm(`Você está NO estabelecimento (${p.empresaNome || "loja"}) agora?\n\nSó confirme se já chegou. O horário e a sua localização ficam registrados, e esse aviso não pode ser desfeito.`)) return;
                      chegueiNaLoja(p);
                    }} style={{width:"100%",padding:"14px",borderRadius:10,background:"#3b82f6",border:"none",color:"#fff",fontWeight:900,fontSize:16,cursor:"pointer"}}>
                      📍 Cheguei na loja
                    </button>
                    <div style={{color:"#4b5563",fontSize:11,textAlign:"center",marginTop:6}}>
                      ⚠️ Clique quando chegar — para o cronômetro de chegada e registra o horário e o local
                    </div>
                  </>
                ) : (
                  <>
                    <button onClick={()=>sairEstabelecimento(p.id, p)} style={{width:"100%",padding:"14px",borderRadius:10,background:"#f59e0b",border:"none",color:"#000",fontWeight:900,fontSize:16,cursor:"pointer"}}>
                      🏍️ Saí do estabelecimento — iniciar entrega
                    </button>
                    <div style={{color:"#4b5563",fontSize:11,textAlign:"center",marginTop:6}}>
                      ⚠️ Clique obrigatório ao sair — registra o horário e libera a navegação para o cliente
                    </div>
                  </>
                )}
              </div>
            )}

            {!entregue && saiu && (
              <div>
                <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:10,padding:"12px 14px",marginBottom:10}}>
                  {(()=>{
                    // 18/11/2026: cronômetro ao vivo do tempo de entrega (da saída da loja até finalizar).
                    const iniISO = saiuEm[p.id] || p.saiuEstabelecimentoEm;
                    if (!iniISO) return null;
                    const dec = Date.now() - new Date(iniISO).getTime();
                    return (
                      <div style={{background:"#12305a",border:"1px solid #3b82f6",borderRadius:10,padding:"8px 12px",marginBottom:10,textAlign:"center"}}>
                        <div style={{color:"#93c5fd",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1}}>⏱️ Tempo de entrega</div>
                        <div style={{color:"#f9fafb",fontWeight:900,fontSize:28,fontVariantNumeric:"tabular-nums",lineHeight:1.2}}>{formatarCronometro(dec)}</div>
                      </div>
                    );
                  })()}
                  <div style={{color:"#34d399",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>🏠 Entregar ao cliente</div>
                  <div style={{color:"#f9fafb",fontWeight:700,fontSize:15}}>{p.clienteNome}</div>
                  <div style={{color:"#f9fafb",fontWeight:600,fontSize:14,marginTop:2}}>{p.rua}, {p.num}</div>
                  <div style={{color:"#34d399",fontSize:13,marginTop:2}}>{p.bairro} — Ilhabela/SP</div>
                  {p.ref && <div style={{color:"#fbbf24",fontSize:12,marginTop:3}}>📌 Ref: {p.ref}</div>}
                  {p.obs && <div style={{color:"#9ca3af",fontSize:12,marginTop:3}}>💬 {p.obs}</div>}
                  {String(p.clienteTel||"").toLowerCase().trim()==="ifood" && <div style={{color:"#9ca3af",fontSize:12,fontWeight:700,marginTop:6}}>📦 Cliente de iFood/app — sem WhatsApp. Se precisar, fale com o estabelecimento.</div>}
                  {p.clienteTel && String(p.clienteTel).replace(/\D/g,"").length >= 8 && (
                    <div style={{display:"flex",gap:8,marginTop:8,flexWrap:"wrap"}}>
                      <a href={`https://wa.me/55${p.clienteTel.replace(/\D/g,"")}`} target="_blank" rel="noreferrer"
                        style={{background:"#0a2a1e",color:"#34d399",padding:"4px 10px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none"}}>💬 WhatsApp</a>
                      <a href={`tel:${p.clienteTel.replace(/\D/g,"")}`}
                        style={{background:"#0a2a1e",color:"#34d399",padding:"4px 10px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none"}}>📱 Ligar</a>
                    </div>
                  )}
                  <button onClick={()=>abrirGPSCliente(p)} style={{marginTop:8,width:"100%",padding:"9px",borderRadius:8,background:"#0a2a1e",border:"1px solid #34d399",color:"#34d399",fontWeight:700,fontSize:13,cursor:"pointer"}}>
                    🗺️ Abrir rota para o cliente
                  </button>
                </div>

                {p.pagamento==="dinheiro" && (
                  <div style={{background:"#3d2a00",border:"1px solid #fbbf24",borderRadius:8,padding:"10px 14px",marginBottom:10}}>
                    {p.valorPedido ? (
                      <>
                        <div style={{color:"#fbbf24",fontSize:13,fontWeight:900}}>💵 Cobrar R${milhar(p.valorPedido)}</div>
                        {p.troco ? (
                          <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>🪙 Recebe R${milhar(p.valorReceber)} — troco de R${milhar(p.troco)}</div>
                        ) : <div style={{color:"#fbbf24",fontSize:11}}>Sem troco</div>}
                      </>
                    ) : <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>💵 Cobrar na entrega</div>}
                  </div>
                )}
                {p.pagamento==="cartao" && (
                  <div style={{background:"#1a2f4a",border:"1px solid #60a5fa",borderRadius:8,padding:"10px 14px",marginBottom:10}}>
                    {p.valorPedido ? (
                      <div style={{color:"#60a5fa",fontSize:13,fontWeight:900}}>💳 Cobrar R${milhar(p.valorPedido)} na maquininha</div>
                    ) : <div style={{color:"#60a5fa",fontSize:12,fontWeight:700}}>💳 Cobrar na maquininha</div>}
                  </div>
                )}
                {p.taxaRetorno>0 && (
                  <div style={{background:"#1a2f4a",border:"1px dashed #60a5fa",borderRadius:8,padding:"8px 14px",marginBottom:10,color:"#93c5fd",fontSize:12,fontWeight:700,lineHeight:1.5}}>
                    ↩️ Depois da entrega, volte ao estabelecimento para devolver {p.pagamento==="cartao"?"a maquininha":"o dinheiro"}. Você ganha +R${milhar(Number(p.taxaRetorno))} de retorno.
                  </div>
                )}
                {p.pagamento==="pix" && (
                  <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:8,padding:"10px 14px",marginBottom:10}}>
                    <div style={{color:"#34d399",fontSize:13,fontWeight:900}}>💠 Pix já pago — sem cobrança</div>
                  </div>
                )}

                <div style={{background:"#0f172a",borderRadius:8,padding:"8px 12px",marginBottom:10}}>
                  <div style={{color:"#9ca3af",fontSize:12,fontWeight:700}}>ℹ️ O estabelecimento já avisa o cliente que o pedido saiu.</div>
                </div>

                {p.empresaTel && (
                  <div style={{background:"#0f172a",border:"1px solid #1f2937",borderRadius:10,padding:"10px 14px",marginBottom:10,display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:8}}>
                    <div>
                      <div style={{color:"#9ca3af",fontSize:11,fontWeight:700}}>🏪 Precisa falar com o estabelecimento?</div>
                      <div style={{color:"#6b7280",fontSize:11,marginTop:1}}>{p.empresaNome} — ex: cliente não responde, endereço errado</div>
                    </div>
                    <a href={`https://wa.me/55${p.empresaTel.replace(/\D/g,"")}`} target="_blank" rel="noreferrer"
                      style={{background:"#0d3d2e",color:"#34d399",padding:"6px 12px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none",whiteSpace:"nowrap"}}>💬 WhatsApp</a>
                  </div>
                )}

                {/* Código de confirmação (04/11/2026): 4 últimos dígitos do WhatsApp do cliente. */}
                {(() => {
                  const cod4 = (p.clienteTel || "").replace(/\D/g, "").slice(-4);
                  if (p.semCodigo || String(p.clienteTel||"").toLowerCase().trim()==="ifood") return <div style={{color:"#9ca3af",fontSize:12,fontWeight:700,marginBottom:8}}>📦 Pedido de app (iFood) — entregue sem código.</div>;
                  if (cod4.length === 4) return <div style={{background:"#0f172a",border:"1px solid #1f2937",borderRadius:8,padding:"8px 12px",marginBottom:10,color:"#fbbf24",fontSize:12,fontWeight:700}}>🔐 Ao entregar, peça ao cliente o CÓDIGO: os 4 últimos dígitos do WhatsApp dele.</div>;
                  return null;
                })()}
                <button onClick={async()=>{
                  const cod4 = (p.clienteTel || "").replace(/\D/g, "").slice(-4);
                  let statusCodigo = null;
                  if (!p.semCodigo && String(p.clienteTel||"").toLowerCase().trim()!=="ifood" && cod4.length === 4) {
                    let ok = false;
                    while (!ok) {
                      const digitado = window.prompt(`Peça ao cliente ${p.clienteNome} o CÓDIGO de entrega (os 4 últimos dígitos do WhatsApp dele) e digite aqui:`, "");
                      // 14/11/2026: a entrega só finaliza COM o código. Cancelar a janela do código só volta
                      // pra tela normal do pedido (nada é gravado). Não existe mais "entregar sem código".
                      if (digitado === null) return;
                      if (digitado.replace(/\D/g, "") === cod4) { ok = true; statusCodigo = "confirmado"; }
                      else alert("Código errado. Confira com o cliente e tente de novo.");
                    }
                  } else if (!window.confirm(`Confirma que entregou pra ${p.clienteNome}?`)) return;
                  if (entregandoAgoraRef.current[p.id]) return; // trava contra clique duplo
                  entregandoAgoraRef.current[p.id] = true;
                  if (statusCodigo) { try { await supabase.from("pedidos").update({ codigo_entrega_status: statusCodigo }).eq("id", p.id); } catch (e) {} }
                  marcarEntregue(p.id);
                }} style={{width:"100%",padding:"14px",borderRadius:10,background:"#10b981",border:"none",color:"#fff",fontWeight:900,fontSize:16,cursor:"pointer"}}>
                  ✅ Confirmar entrega
                </button>
              </div>
            )}

            {entregue && (
              <div style={{textAlign:"center",padding:"10px",background:"#0d3d2e",borderRadius:8}}>
                <span style={{color:"#34d399",fontWeight:700,fontSize:13}}>✅ Entregue para {p.clienteNome}!</span>
                {tempoEntrega[p.id] != null && <div style={{color:"#93c5fd",fontSize:12,fontWeight:700,marginTop:4}}>⏱️ Tempo de entrega: {formatarCronometro(tempoEntrega[p.id])}</div>}
              </div>
            )}

            {/* CORRIGIDO em 03/10/2026 a pedido do Alessandro: esse botão
                estava quase invisível (texto cinza pequeno, sem fundo, sem
                borda) — vários motoboys não conseguiam achar ele e achavam
                que só dava pra cancelar a corrida inteira. Agora tem cor,
                borda e um nome direto, igual qualquer outro botão da tela. */}
            {!entregue && corrida.pedidos.length > 1 && (
              <button onClick={()=>{setModalCancelarItem(p.id);setMotivoItem("");}}
                style={{width:"100%",padding:"10px",marginTop:8,borderRadius:8,background:"#3d1010",border:"1px solid #ef444466",color:"#f87171",fontWeight:700,fontSize:13,cursor:"pointer"}}>
                ❌ Cancelar esta entrega
              </button>
            )}
          </Card>
        );
      })}

      {modalCancelarItem && (
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.92)",zIndex:400,display:"flex",overflowY:"auto",WebkitOverflowScrolling:"touch",padding:16}}>
          <div style={{background:"#111827",border:"2px solid #f59e0b",borderRadius:16,width:"100%",maxWidth:420,padding:24,margin:"auto",boxSizing:"border-box"}}>
            <div style={{color:"#fbbf24",fontWeight:900,fontSize:18,marginBottom:6}}>Cancelar só este pedido</div>
            <div style={{color:"#9ca3af",fontSize:13,marginBottom:14}}>
              Isso cancela <b>apenas este pedido</b>. Os outros pedidos da corrida continuam normais, você não fica offline e não precisa refazer nada.
            </div>
            <textarea value={motivoItem} onChange={e=>setMotivoItem(e.target.value)}
              placeholder="Por que está cancelando este pedido? (ex: lançado em duplicidade)" rows={3}
              style={{background:"#0f172a",border:"1px solid #f59e0b",borderRadius:8,color:"#f9fafb",padding:"10px 12px",width:"100%",fontSize:13,outline:"none",resize:"none",boxSizing:"border-box",marginBottom:14}}/>
            <div style={{display:"flex",gap:8}}>
              <button onClick={()=>{
                if (!motivoItem.trim()) return;
                onCancelarItem(modalCancelarItem, motivoItem.trim());
                setModalCancelarItem(null);
                setMotivoItem("");
              }}
                disabled={!motivoItem.trim()}
                style={{flex:2,padding:"13px",borderRadius:10,background:"#f59e0b",border:"none",color:"#000",fontWeight:800,fontSize:15,cursor:"pointer",opacity:!motivoItem.trim()?0.4:1}}>
                Confirmar — cancelar só este
              </button>
              <button onClick={()=>{setModalCancelarItem(null);setMotivoItem("");}}
                style={{flex:1,padding:"13px",borderRadius:10,background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",fontWeight:700,fontSize:14,cursor:"pointer"}}>
                Voltar
              </button>
            </div>
          </div>
        </div>
      )}

      <div style={{marginTop:10}}>
        <button onClick={()=>setModalCancelar(true)} style={{width:"100%",padding:"12px",borderRadius:10,background:"#1f2937",border:"1px solid #ef444466",color:"#f87171",fontWeight:700,fontSize:14,cursor:"pointer"}}>
          ⚠️ Problema na entrega — não vou conseguir continuar nenhuma
        </button>
      </div>

      {modalCancelar && (
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.92)",zIndex:400,display:"flex",overflowY:"auto",WebkitOverflowScrolling:"touch",padding:16}}>
          <div style={{background:"#111827",border:"2px solid #ef4444",borderRadius:16,width:"100%",maxWidth:420,padding:24,margin:"auto",boxSizing:"border-box"}}>
            <div style={{color:"#f87171",fontWeight:900,fontSize:18,marginBottom:6}}>⚠️ Problema na entrega</div>
            <div style={{color:"#9ca3af",fontSize:13,marginBottom:16}}>Selecione o motivo. O empresário e a plataforma serão notificados imediatamente.</div>
            <div style={{display:"flex",flexDirection:"column",gap:8,marginBottom:14}}>
              {[
                {id:"pneu",    icon:"🔴", label:"Pneu furado"},
                {id:"gasolina",icon:"⛽", label:"Acabou a gasolina"},
                {id:"acidente",icon:"🤕", label:"Acidente / queda"},
                {id:"saude",   icon:"🏥", label:"Problema de saúde"},
                {id:"longe",   icon:"📍", label:"Muito longe pra buscar"},
                {id:"outro",   icon:"📝", label:"Outro motivo"},
              ].map(m=>(
                <button key={m.id} onClick={()=>setMotivoCancelamento(m.id)} style={{
                  padding:"12px 16px",borderRadius:10,cursor:"pointer",fontWeight:700,fontSize:14,textAlign:"left",
                  background:motivoCancelamento===m.id?"#3d1010":"#0f172a",
                  border:motivoCancelamento===m.id?"2px solid #ef4444":"2px solid #1f2937",
                  color:motivoCancelamento===m.id?"#f87171":"#d1d5db",
                }}>{m.icon} {m.label}</button>
              ))}
            </div>
            {motivoCancelamento==="outro" && (
              <div style={{marginBottom:14}}>
                <textarea value={motivoCustom} onChange={e=>setMotivoCustom(e.target.value)}
                  placeholder="Descreva o problema..." rows={3}
                  style={{background:"#0f172a",border:"1px solid #ef4444",borderRadius:8,color:"#f9fafb",padding:"10px 12px",width:"100%",fontSize:13,outline:"none",resize:"none",boxSizing:"border-box"}}/>
              </div>
            )}
            <div style={{background:"#3d2a00",border:"1px solid #f59e0b",borderRadius:8,padding:"10px 14px",marginBottom:10}}>
              <div style={{color:"#fbbf24",fontSize:12,fontWeight:800,lineHeight:1.5}}>📋 O endereço aparece para você antes de aceitar a corrida. Todo cancelamento fica registrado no seu histórico, com o motivo.</div>
            </div>
            <div style={{background:"#3d1010",borderRadius:8,padding:"10px 14px",marginBottom:14}}>
              <div style={{color:"#f87171",fontSize:12,fontWeight:700}}>⚠️ Ao confirmar você ficará offline automaticamente e o empresário receberá um aviso automático na tela dele com o motivo.</div>
              <div style={{color:"#fbbf24",fontSize:11,marginTop:6}}>💡 Se der, avisa o estabelecimento direto pelo WhatsApp também (botão "Falar com o estabelecimento" na tela da corrida) — assim ele já sabe na hora e não fica esperando.</div>
            </div>
            <div style={{display:"flex",gap:8,position:"sticky",bottom:0,background:"#111827",paddingTop:8}}>
              <button onClick={()=>{
                const motivo = motivoCancelamento==="outro" ? motivoCustom : {pneu:"Pneu furado",gasolina:"Acabou a gasolina",acidente:"Acidente / queda",saude:"Problema de saúde",longe:"Muito longe pra buscar"}[motivoCancelamento];
                if (!motivo) return;
                onCancelar(motivo);
                setModalCancelar(false);
              }}
                disabled={!motivoCancelamento||(motivoCancelamento==="outro"&&!motivoCustom.trim())}
                style={{flex:2,padding:"13px",borderRadius:10,background:"#ef4444",border:"none",color:"#fff",fontWeight:800,fontSize:15,cursor:"pointer",
                  opacity:(!motivoCancelamento||(motivoCancelamento==="outro"&&!motivoCustom.trim()))?0.4:1}}>
                Confirmar cancelamento
              </button>
              <button onClick={()=>{setModalCancelar(false);setMotivoCancelamento("");setMotivoCustom("");}}
                style={{flex:1,padding:"13px",borderRadius:10,background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",fontWeight:700,fontSize:14,cursor:"pointer"}}>
                Voltar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Adicionado em 12/10/2026 — ajuda a mostrar, no histórico, a hora que o
// motoboy ACEITOU e a hora que ele ENTREGOU, e quanto tempo levou entre uma
// e outra (o tempo de espera do pedido antes de alguém aceitar NÃO é culpa
// do motoboy, por isso o tempo dele só conta a partir do aceite).
// Formata uma duração em minutos: abaixo de 1h fica "45 min"; de 1h pra cima
// vira horas e minutos ("1h 05min", "2h 06min", "3h") — pra bater o olho e
// entender sem fazer conta.
function formatarDuracao(min) {
  if (min == null || isNaN(min)) return "";
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const resto = m % 60;
  return resto === 0 ? `${h}h` : `${h}h ${String(resto).padStart(2, "0")}min`;
}

function horaCurta(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d) ? null : d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
function minutosEntre(inicio, fim) {
  if (!inicio || !fim) return null;
  const diff = (new Date(fim).getTime() - new Date(inicio).getTime()) / 60000;
  return isNaN(diff) ? null : Math.max(0, Math.round(diff));
}

// Adicionado em 18/10/2026: os 3 tempos do motoboy (iguais aos do empresário).
// Chegada = aceite → "Cheguei na loja". Balcão = chegada → "Saí do
// estabelecimento" (se o pedido entrou depois da chegada, conta da criação do
// pedido). Entrega = saída → entregue.
function temposDoPedido(p) {
  const aceitoDepois = p.aceito_em && new Date(p.aceito_em) > new Date(p.criado_em);
  const inicioBalcao = p.chegou_loja_em && new Date(p.chegou_loja_em) < new Date(p.criado_em) ? p.criado_em : p.chegou_loja_em;
  return {
    horaChegou: horaCurta(p.chegou_loja_em),
    horaSaiu: horaCurta(p.saiu_estabelecimento_em),
    minutosAteChegar: minutosEntre(aceitoDepois ? p.aceito_em : p.criado_em, p.chegou_loja_em),
    minutosNaLoja: minutosEntre(inicioBalcao, p.saiu_estabelecimento_em),
    minutosAteCliente: minutosEntre(p.saiu_estabelecimento_em, p.entregue_em),
  };
}

function Ganhos({ historico, motoboyId, todosHistorico, rankingGeral, motoboy }) {
  const [verTudo, setVerTudo] = useState(false);
  const [dataSelecionada, setDataSelecionada] = useState(dataLocalISO());

  const agora = new Date();
  const mesAtual = agora.getMonth() + 1;
  const segundaAtual = segundaFeiraDaSemana(agora);
  const nomesMes = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
  const nomeMesAtual = nomesMes[mesAtual-1];
  const hojeStr = agora.toLocaleDateString("pt-BR");
  const hojeISO = dataLocalISO();
  const ontemISO = (()=>{ const d=new Date(); d.setDate(d.getDate()-1); return dataLocalISO(d); })();

  const entregues = historico.filter(e=>e.status==="Entregue");

  const semanaAtual = entregues.filter(e=>e.semana===segundaAtual&&!e.repasePago);
  const saldoSemana = semanaAtual.reduce((s,e)=>s+(Number(e.taxa)||0),0).toFixed(2);

  const semanasAnteriores = entregues.filter(e=>e.semana<segundaAtual&&!e.repasePago);
  const saldoSemanasAnteriores = semanasAnteriores.reduce((s,e)=>s+(Number(e.taxa)||0),0).toFixed(2);

  const totalHistorico = entregues.reduce((s,e)=>s+(Number(e.taxa)||0),0).toFixed(2);
  const totalEntregas  = entregues.length;

  const entregasDoDia = entregues.filter(e=>e.dataISO===dataSelecionada);
  const totalDoDia = entregasDoDia.reduce((s,e)=>s+(Number(e.taxa)||0),0).toFixed(2);
  const dataDoDiaFmt = new Date(dataSelecionada+"T12:00:00").toLocaleDateString("pt-BR");

  const porDia = {};
  entregues.forEach(e=>{
    if (!e.dataISO) return;
    if (!porDia[e.dataISO]) porDia[e.dataISO] = {qtd:0, total:0, todasPagas:true};
    porDia[e.dataISO].qtd++;
    porDia[e.dataISO].total += (Number(e.taxa)||0);
    if (!e.repasePago) porDia[e.dataISO].todasPagas = false;
  });
  const diasOrdenados = Object.entries(porDia).sort((a,b)=>b[0].localeCompare(a[0]));

  const mesMes = entregues.filter(e=>e.mes===mesAtual);
  const ganhosMes = mesMes.reduce((s,e)=>s+(Number(e.taxa)||0),0).toFixed(2);

  const entregasHoje = entregues.filter(e=>e.data===hojeStr).length;

  const ranking = (() => {
    if (!todosHistorico || todosHistorico.length === 0) return null;
    const contagem = {};
    todosHistorico.filter(e=>e.status==="Entregue"&&e.mes===mesAtual).forEach(e=>{
      contagem[e.motoboyId] = (contagem[e.motoboyId]||0) + 1;
    });
    const minhas = contagem[motoboyId] || 0;
    const posicao = Object.values(contagem).filter(v=>v>minhas).length + 1;
    return posicao;
  })();

  const lista = verTudo ? entregues.slice().reverse() : semanaAtual.slice().reverse();

  return (
    <div>
      <div style={{marginBottom:16}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>💰 Meus Ganhos</div>
        <div style={{color:"#6b7280",fontSize:13}}>Repasse toda terça-feira</div>
      </div>

      <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:12,padding:"16px 18px",marginBottom:14}}>
        <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>📅 Taxas por dia</div>
        <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginBottom:12}}>
          <input type="date" value={dataSelecionada} onChange={e=>setDataSelecionada(e.target.value)}
            style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",fontSize:14,outline:"none"}}/>
          <button onClick={()=>setDataSelecionada(hojeISO)} style={{padding:"8px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12,background:dataSelecionada===hojeISO?"#0d3d2e":"#1f2937",border:dataSelecionada===hojeISO?"1px solid #34d399":"1px solid #374151",color:dataSelecionada===hojeISO?"#34d399":"#9ca3af"}}>Hoje</button>
          <button onClick={()=>setDataSelecionada(ontemISO)} style={{padding:"8px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12,background:dataSelecionada===ontemISO?"#0d3d2e":"#1f2937",border:dataSelecionada===ontemISO?"1px solid #34d399":"1px solid #374151",color:dataSelecionada===ontemISO?"#34d399":"#9ca3af"}}>Ontem</button>
        </div>
        <div style={{color:"#6b7280",fontSize:12,marginBottom:4}}>{dataDoDiaFmt}</div>
        <div style={{color:"#34d399",fontSize:32,fontWeight:900}}>R${milhar(totalDoDia)}</div>
        <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>{entregasDoDia.length} entrega{entregasDoDia.length!==1?"s":""} nesta data{entregasDoDia.length>0 && (entregasDoDia.every(e=>e.repasePago) ? " · ✅ já paga" : " · ⏳ ainda não paga")}</div>
      </div>

      {entregasDoDia.length>0 && (
        <div style={{background:"#111827",border:"1px solid #1f2937",borderRadius:12,padding:"14px 16px",marginBottom:14}}>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>Entregas de {dataDoDiaFmt}</div>
          {entregasDoDia.map(e=>(
            <div key={e.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,padding:"9px 0",borderBottom:"1px solid #1f2937"}}>
              {/* Atualizado em 12/10/2026: o histórico passou a mostrar o
                  ESTABELECIMENTO, o bairro e o cliente — antes só tinha cliente
                  e bairro, e quando alguém perguntava "você entregou pra tal
                  loja nesse dia?" o motoboy não tinha como conferir. */}
              <div style={{minWidth:0,flex:1}}>
                <div style={{color:"#60a5fa",fontSize:12,fontWeight:700,textTransform:"uppercase",letterSpacing:0.5,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>🏪 {e.empresaNome || "Estabelecimento"}</div>
                <div style={{marginTop:2}}>
                  <span style={{color:"#34d399",fontSize:12,fontWeight:600}}>📍 {e.bairro}</span>
                  <span style={{color:"#6b7280",fontSize:12,margin:"0 6px"}}>·</span>
                  <span style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{e.clienteNome}</span>
                </div>
                {e.valorPedido!=null && Number(e.valorPedido)>0 && (
                  <div style={{color:"#93c5fd",fontSize:11,marginTop:3,fontWeight:700}}>
                    💳 Cobrado do cliente: R${milhar(Number(e.valorPedido))} · {({pix:"Pix",cartao:"Cartão",dinheiro:"Dinheiro"})[e.pagamento]||e.pagamento}
                  </div>
                )}
                {e.cancelamentoCobrado ? (
                  <div style={{background:"#3d2a08",border:"1px solid #f59e0b55",borderRadius:8,padding:"6px 8px",marginTop:5,color:"#fbbf24",fontSize:11,fontWeight:700,lineHeight:1.4}}>
                    ❌ Entrega cancelada pelo estabelecimento — você recebe a taxa de cancelamento{e.cancelamentoTipo==="total" ? " (valor inteiro da sua entrega, porque você já tinha chegado na loja ou retirado o pedido)" : " (25% da entrega: o estabelecimento cancelou antes dos 15 minutos que você tinha pra chegar)"}.
                  </div>
                ) : (e.taxaChamado > 0 || e.taxaDeslocamento > 0 || e.taxaRetorno > 0) && (() => {
                  const fm = (v) => "R$" + milhar(v);
                  const extras = (Number(e.taxaChamado)||0) + (Number(e.taxaDeslocamento)||0) + (Number(e.taxaRetorno)||0);
                  const base = Math.max(0, (Number(e.taxa)||0) - extras);
                  return (
                    <div style={{color:"#93c5fd",fontSize:11,marginTop:3,fontWeight:700,lineHeight:1.4}}>
                      🧾 Entrega {fm(base)}
                      {e.taxaChamado > 0 && <> + chamado {fm(e.taxaChamado)}</>}
                      {e.taxaDeslocamento > 0 && <> + deslocamento {fm(e.taxaDeslocamento)}</>}
                      {e.taxaRetorno > 0 && <> + retorno (devolver maquininha/dinheiro) {fm(e.taxaRetorno)}</>}
                      {" "}= <span style={{color:"#fbbf24"}}>{fm(e.taxa)}</span>
                    </div>
                  );
                })()}
                {(e.horaAceite || e.horaEntrega) && (
                  <div style={{color:"#6b7280",fontSize:11,marginTop:3}}>
                    ⏱️ {e.horaAceite && (e.adicionadoCorrida ? <>entrou na corrida que você já estava fazendo</> : <>aceitou {e.horaAceite}</>)}{e.horaChegou && <> · chegou na loja {e.horaChegou}</>}{e.horaSaiu && <> · saiu {e.horaSaiu}</>}{e.horaEntrega && <> · entregou {e.horaEntrega}</>}{e.minutosEntrega!=null && <> · <b style={{color:"#d1d5db"}}>{formatarDuracao(e.minutosEntrega)}</b></>}
                  </div>
                )}
                {(e.minutosAteChegar!=null || e.minutosNaLoja!=null || e.minutosAteCliente!=null) && (
                  <div style={{color:"#6b7280",fontSize:11,marginTop:3}}>
                    {e.minutosAteChegar!=null && <>🏪 até chegar <b style={{color:"#d1d5db"}}>{formatarDuracao(e.minutosAteChegar)}</b></>}
                    {e.minutosAteChegar!=null && e.minutosNaLoja!=null && " · "}
                    {e.minutosNaLoja!=null && <>⏳ no balcão <b style={{color:"#d1d5db"}}>{formatarDuracao(e.minutosNaLoja)}</b></>}
                    {(e.minutosAteChegar!=null || e.minutosNaLoja!=null) && e.minutosAteCliente!=null && " · "}
                    {e.minutosAteCliente!=null && <>🚀 até o cliente <b style={{color:"#d1d5db"}}>{formatarDuracao(e.minutosAteCliente)}</b></>}
                  </div>
                )}
              </div>
              <div style={{textAlign:"right",flexShrink:0}}>
                <div style={{color:"#fbbf24",fontWeight:700,fontSize:13}}>R${e.taxa}</div>
                {e.horaEntrega && <div style={{color:"#9ca3af",fontSize:11,marginTop:2}}>entregue {e.horaEntrega}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {diasOrdenados.length>0 && (
        <div style={{background:"#111827",border:"1px solid #1f2937",borderRadius:12,padding:"14px 16px",marginBottom:16}}>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>📆 Dias anteriores</div>
          {diasOrdenados.slice(0,30).map(([data,info])=>{
            const dFmt = new Date(data+"T12:00:00").toLocaleDateString("pt-BR");
            const sel = data===dataSelecionada;
            return (
              <div key={data} onClick={()=>setDataSelecionada(data)}
                style={{display:"flex",justifyContent:"space-between",alignItems:"center",background:sel?"#0d3d2e":"#0f172a",border:sel?"1px solid #34d399":"1px solid #1f2937",borderRadius:8,padding:"9px 14px",marginBottom:6,cursor:"pointer",flexWrap:"wrap",gap:6}}>
                <span style={{color:sel?"#34d399":"#d1d5db",fontSize:13,fontWeight:600}}>{dFmt}</span>
                <span style={{color:"#6b7280",fontSize:12}}>{info.qtd} entrega{info.qtd!==1?"s":""}</span>
                <span style={{color:"#fbbf24",fontWeight:700,fontSize:14}}>R${milhar(info.total)}</span>
                <span style={{background:info.todasPagas?"#0d3d2e":"#3d2a00",color:info.todasPagas?"#34d399":"#fbbf24",padding:"2px 8px",borderRadius:10,fontSize:10,fontWeight:700,border:`1px solid ${info.todasPagas?"#34d399":"#fbbf24"}44`}}>{info.todasPagas?"✅ Pago":"⏳ Pendente"}</span>
              </div>
            );
          })}
        </div>
      )}

      <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:16}}>
        <div style={{background:"#0f172a",border:"1px solid #1e293b",borderRadius:10,padding:"16px 18px",flex:1,minWidth:130}}>
          <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:5}}>A receber esta semana</div>
          <div style={{color:"#fbbf24",fontSize:28,fontWeight:900,lineHeight:1}}>R${milhar(saldoSemana)}</div>
          <div style={{color:"#6b7280",fontSize:11,marginTop:4}}>{semanaAtual.length} entrega{semanaAtual.length!==1?"s":""} — semana de {segundaAtual.split("-").reverse().join("/")}</div>
          <div style={{background:"#1f2937",borderRadius:4,height:4,marginTop:8}}>
            <div style={{background:"#fbbf24",borderRadius:4,height:4,width:"60%"}}/>
          </div>
          <div style={{color:"#4b5563",fontSize:10,marginTop:4}}>Pago toda terça-feira via PIX</div>
        </div>
        {semanasAnteriores.length>0 && (
          <div style={{background:"#1a1000",border:"1px solid #f59e0b",borderRadius:10,padding:"16px 18px",flex:1,minWidth:130}}>
            <div style={{color:"#fbbf24",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:5}}>⏳ A receber semana passada</div>
            <div style={{color:"#f59e0b",fontSize:28,fontWeight:900,lineHeight:1}}>R${milhar(saldoSemanasAnteriores)}</div>
            <div style={{color:"#6b7280",fontSize:11,marginTop:4}}>{semanasAnteriores.length} entrega{semanasAnteriores.length!==1?"s":""} ainda não paga{semanasAnteriores.length!==1?"s":""}</div>
            <div style={{color:"#4b5563",fontSize:10,marginTop:8}}>Confere com o PIX que a plataforma te mandar — some daqui assim que for pago</div>
          </div>
        )}
        <div style={{background:"#0f172a",border:"1px solid #1e293b",borderRadius:10,padding:"16px 18px",flex:1,minWidth:130}}>
          <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:5}}>Ganhos este mês</div>
          <div style={{color:"#60a5fa",fontSize:24,fontWeight:800,lineHeight:1}}>R${milhar(ganhosMes)}</div>
          <div style={{color:"#6b7280",fontSize:11,marginTop:4}}>{mesMes.length} entregas em {nomeMesAtual}</div>
        </div>
        <div style={{background:"#0f172a",border:"1px solid #1e293b",borderRadius:10,padding:"16px 18px",flex:1,minWidth:130}}>
          <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:5}}>Total histórico</div>
          <div style={{color:"#a78bfa",fontSize:24,fontWeight:800,lineHeight:1}}>R${milhar(totalHistorico)}</div>
          <div style={{color:"#6b7280",fontSize:11,marginTop:4}}>{totalEntregas} entregas no total</div>
        </div>
      </div>

      {rankingGeral && rankingGeral.length > 0 && (
        <div style={{marginBottom:16}}>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>
            🏆 Ranking de {nomeMesAtual} — {rankingGeral.length} motoboy{rankingGeral.length!==1?"s":""}
          </div>

          {(()=>{
            const minhaPosicao = rankingGeral.findIndex(m=>m.id===motoboyId);
            const minhasEntregas = minhaPosicao>=0 ? rankingGeral[minhaPosicao].qtd : mesMes.length;
            const pos = minhaPosicao+1;
            const proximo = minhaPosicao>0 ? rankingGeral[minhaPosicao-1] : null;
            const faltam = proximo ? proximo.qtd - minhasEntregas + 1 : 0;

            return (
              <div style={{background:"#1a1000",border:"2px solid #f59e0b",borderRadius:12,padding:"14px 16px",marginBottom:12}}>
                <div style={{display:"flex",alignItems:"center",gap:12}}>
                  <div style={{fontSize:36}}>{pos===1?"🥇":pos===2?"🥈":pos===3?"🥉":"🏆"}</div>
                  <div style={{flex:1}}>
                    <div style={{color:"#f59e0b",fontWeight:900,fontSize:16}}>Você está em #{pos}º lugar!</div>
                    <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>
                      {minhasEntregas} entrega{minhasEntregas!==1?"s":""} este mês
                    </div>
                    {proximo && (
                      <div style={{color:"#34d399",fontSize:12,marginTop:4,fontWeight:700}}>
                        ⬆️ Faltam {faltam} entrega{faltam!==1?"s":""} para passar {proximo.nome.split(" ")[0]}
                      </div>
                    )}
                    {pos===1 && <div style={{color:"#34d399",fontSize:12,marginTop:4,fontWeight:700}}>🚀 Você é o líder! Continue assim!</div>}
                  </div>
                </div>
              </div>
            );
          })()}

          <div style={{background:"#111827",border:"1px solid #1f2937",borderRadius:12,overflow:"hidden"}}>
            {rankingGeral.map((mb, i)=>{
              const isEu = mb.id === motoboyId;
              const medal = i===0?"🥇":i===1?"🥈":i===2?"🥉":null;
              const corBg = isEu?"#0d2a1e":i<3?"#0f172a":"transparent";
              const maxQtd = rankingGeral[0]?.qtd || 1;

              return (
                <div key={mb.id} style={{
                  background:corBg,
                  borderBottom:"1px solid #1f2937",
                  borderLeft:`3px solid ${isEu?"#34d399":"transparent"}`,
                  padding:"10px 14px",
                }}>
                  <div style={{display:"flex",alignItems:"center",gap:10}}>
                    <div style={{
                      width:28,height:28,borderRadius:"50%",flexShrink:0,
                      display:"flex",alignItems:"center",justifyContent:"center",
                      fontWeight:900,fontSize:i<3?16:12,
                      background:i===0?"#f59e0b":i===1?"#9ca3af":i===2?"#b45309":"#1f2937",
                      color:i<3?"#000":"#6b7280",
                    }}>
                      {medal || i+1}
                    </div>

                    <div style={{flex:1,minWidth:0}}>
                      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:3}}>
                        <span style={{
                          color:isEu?"#34d399":"#f9fafb",
                          fontWeight:isEu?900:600,
                          fontSize:13,
                        }}>
                          {nomeRanking(mb.nome)}
                          {isEu && <span style={{color:"#34d399",fontSize:10,fontWeight:700,marginLeft:6,background:"#0d3d2e",padding:"1px 6px",borderRadius:8}}>VOCÊ</span>}
                        </span>
                        <div style={{textAlign:"right",flexShrink:0}}>
                          <span style={{color:"#60a5fa",fontWeight:700,fontSize:13}}>{mb.qtd} entrega{mb.qtd!==1?"s":""}</span>
                        </div>
                      </div>
                      <div style={{background:"#1f2937",borderRadius:4,height:4}}>
                        <div style={{
                          background:isEu?"#34d399":i===0?"#f59e0b":"#374151",
                          borderRadius:4,height:4,
                          width:`${Math.round((mb.qtd/maxQtd)*100)}%`,
                          transition:"width 0.5s",
                        }}/>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(!rankingGeral || rankingGeral.length === 0) && mesMes.length > 0 && (
        <div style={{background:"#1a1000",border:"1px solid #f59e0b",borderRadius:10,padding:"12px 16px",marginBottom:16,display:"flex",alignItems:"center",gap:12}}>
          <div style={{fontSize:32}}>🏆</div>
          <div>
            <div style={{color:"#f59e0b",fontWeight:800,fontSize:14}}>{mesMes.length} entrega{mesMes.length!==1?"s":""} em {nomeMesAtual}</div>
            <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>Ranking carregando... 🚀</div>
          </div>
        </div>
      )}

      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
        <div style={{color:"#9ca3af",fontSize:12,fontWeight:700,textTransform:"uppercase",letterSpacing:1}}>
          {verTudo?"Histórico completo":"Extrato desta semana"}
        </div>
        <button onClick={()=>setVerTudo(x=>!x)} style={{background:"#1f2937",border:"1px solid #374151",borderRadius:6,color:"#9ca3af",padding:"5px 12px",cursor:"pointer",fontSize:12,fontWeight:700}}>
          {verTudo?"Ver semana":"Ver tudo"}
        </button>
      </div>

      <div>
        {lista.map(e=>{
          const pg = PG[e.pagamento]||{icon:"•",cor:"#9ca3af",label:e.pagamento};
          const entregue = e.status==="Entregue";
          return (
            <div key={e.id} style={{background:"#111827",border:`1px solid ${entregue?"#1f2937":"#3d1010"}`,borderRadius:10,padding:"14px 16px",marginBottom:10}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                <span style={{background:entregue?"#0d3d2e":"#3d1010",color:entregue?"#34d399":"#f87171",padding:"3px 10px",borderRadius:20,fontSize:11,fontWeight:700}}>
                  {entregue?"✅ Entregue":"❌ Cancelada"}
                </span>
                <div style={{textAlign:"right"}}>
                  <div style={{color:"#fbbf24",fontWeight:900,fontSize:18}}>R${e.taxa}</div>
                  <div style={{color:pg.cor,fontSize:11,fontWeight:700}}>{pg.icon} {pg.label}</div>
                </div>
              </div>
              <div style={{marginBottom:6}}>
                <div style={{color:"#f9fafb",fontWeight:700,fontSize:14}}>{e.clienteNome}</div>
                <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>🏪 {e.empresaNome}</div>
                <div style={{color:"#34d399",fontSize:12,marginTop:2}}>📍 {e.bairro}</div>
              </div>
              <div style={{display:"flex",gap:12,borderTop:"1px solid #1f2937",paddingTop:8,marginTop:4}}>
                <div style={{fontSize:11,color:"#6b7280"}}>📅 {e.data}</div>
                <div style={{fontSize:11,color:"#6b7280"}}>🕐 {e.hora}</div>
              </div>
            </div>
          );
        })}
        {lista.length===0 && <div style={{textAlign:"center",padding:24,color:"#4b5563",background:"#111827",borderRadius:10}}>Nenhuma entrega ainda.</div>}
      </div>

      {!verTudo && semanaAtual.length>0 && (
        <div style={{marginTop:10,textAlign:"center"}}>
          <div style={{background:"#0f172a",borderRadius:8,padding:"12px 16px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{color:"#9ca3af",fontWeight:700}}>TOTAL A RECEBER TERÇA</span>
            <span style={{color:"#fbbf24",fontWeight:900,fontSize:22}}>R${milhar(saldoSemana)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AppMotoboy() {
  const [somAtivado, setSomAtivado] = useState(()=>{
    try { return localStorage.getItem("motofast_som_ativado") === "1"; } catch(e) { return false; }
  });
  const audioCtxRef = useRef(null);
  const [online, setOnline] = useState(false);
  const [aba, setAba] = useState("home");

  // Destrava o áudio a cada toque em qualquer lugar da tela, pra o alarme de
  // cancelamento (que dispara sozinho, sem clique) já ter o som liberado.
  useEffect(() => {
    document.addEventListener("pointerdown", destravarAudioNoToque);
    return () => document.removeEventListener("pointerdown", destravarAudioNoToque);
  }, []);
  const [historico, setHistorico] = useState([]);
  const [pedidoDisponivel, setPedidoDisponivel] = useState(null);
  const [corridaAtiva, setCorridaAtiva] = useState(null);
  // Localização bloqueada/negada pelo motoboy (04/11/2026): o app para de pedir sozinho.
  const [gpsNegado, setGpsNegado] = useState(false);
  const [gpsTentar, setGpsTentar] = useState(0);
  const [tipoSom, setTipoSom] = useState("two_tone");
  const [pedidoCancelado, setPedidoCancelado] = useState(false);
  const [pedidoPegoOutro, setPedidoPegoOutro] = useState(false);
  const [avisoCorridaCancelada, setAvisoCorridaCancelada] = useState(null);
  const [avisoCorridaAtribuida, setAvisoCorridaAtribuida] = useState(null);
  // Adicionado em 20/09/2026 a pedido do Alessandro: além do aviso rápido na
  // tela (que já existia), guarda um registro do dia — pra quando o motoboy
  // não vê o aviso na hora (tela apagada, distraído na correria), ele ainda
  // consegue abrir a aba "Cancelados" depois e ver o que aconteceu.
  const [canceladosMes, setCanceladosMes] = useState([]);
  const [naoVistosCancelados, setNaoVistosCancelados] = useState(0);
  const alarmeCancelamentoRef = useRef(null);
  const avisadosCancelamentoRef = useRef(new Set());

  // Zera o número vermelho assim que o motoboy entra na aba de Cancelados —
  // a lista continua toda lá dentro, organizada por dia, com a contagem
  // certa de cada dia (isso não apaga nada, só o "aviso de novo").
  useEffect(() => {
    if (aba === "cancelados") setNaoVistosCancelados(0);
  }, [aba]);
  const [motoboyId, setMotoboyId] = useState(null);

  // Turnos abertos (04/11/2026): alimenta a bolinha da aba Turnos e o cartão do Início.
  const [turnosAbertos, setTurnosAbertos] = useState(0);
  useEffect(()=>{
    if (!motoboyId) return;
    let vivo = true;
    async function ver() {
      try {
        const { data: c } = await supabase.from("config_turnos").select("*").eq("id", 1).maybeSingle();
        if (!c) return;
        const hoje = dataLocalISO();
        const fim = (() => { const d = new Date(); d.setDate(d.getDate() + 62); return dataLocalISO(d); })();
        const { data: r } = await supabase.rpc("turnos_livres_resumo", { p_ini: hoje, p_fim: fim });
        const agora = Date.now();
        const n = (r || []).filter(x => {
          const ini = x.turno === "almoco" ? c.almoco_inicio : c.noite_inicio;
          const prazo = new Date(`${x.data}T${ini}:00-03:00`).getTime() - (Number(c.antecedencia_min) || 0) * 60000;
          return !x.reservado_por_mim && x.vagas - x.ocupadas > 0 && agora <= prazo;
        }).length;
        if (vivo) setTurnosAbertos(n);
      } catch (e) { /* sem turnos disponíveis agora */ }
    }
    ver();
    const t = setInterval(ver, 30000);
    return () => { vivo = false; clearInterval(t); };
  },[motoboyId]);
  const [motoboy, setMotoboy] = useState(MOTOBOY_VAZIO);
  const [rankingGeral, setRankingGeral] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const tentativas = useRef(0);
  const pedidoRef = useRef(null);
  const ofertaAtivaRef = useRef(null);
  const recusadosRef = useRef({});
  const entregasProcessadasRef = useRef(new Set()); // 14/11/2026: pedidos já marcados como entregues nesta sessão
  const [permissaoNotificacao, setPermissaoNotificacao] = useState(()=>{
    try { return ("Notification" in window) ? Notification.permission : "unsupported"; }
    catch(e) { return "unsupported"; }
  });

  const ehContaMonitoramento = motoboyId ? CONTAS_MONITORAMENTO_IDS.includes(motoboyId) : false;

  function ativarNotificacoesAgora() {
    try {
      if (window.OneSignalDeferred) {
        window.OneSignalDeferred.push(async function(OneSignal) {
          await OneSignal.Notifications.requestPermission();
          try { setPermissaoNotificacao(Notification.permission); } catch(e) {}
        });
      } else if ("Notification" in window) {
        Notification.requestPermission().then(p=>setPermissaoNotificacao(p));
      }
    } catch(e) { console.log("Erro ao pedir permissão manualmente:", e); }
  }

  useEffect(()=>{
    async function carregar() {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { return; }

        const { data: mb, error } = await supabase
          .from("motoboys")
          .select("*")
          .eq("user_id", user.id)
          .maybeSingle();

        if (error) console.error("Erro ao buscar motoboy:", error);
        if (mb) {
          setMotoboyId(mb.id);
          carregarCanceladosMes(mb.id);
          try {
            if (window.OneSignalDeferred) {
              window.OneSignalDeferred.push(async function(OneSignal) {
                await OneSignal.login(String(mb.id));
                await OneSignal.Notifications.requestPermission();
              });
            } else if ("Notification" in window && Notification.permission === "default") {
              await Notification.requestPermission();
            }
          } catch(e) { console.log("OneSignal login/permissão:", e); }
          setMotoboy({
            id: mb.id,
            nomeCompleto: mb.nome_completo,
            tel: mb.telefone,
            pix: mb.pix,
            bairroBase: mb.bairro_base,
            bloqueado: mb.bloqueado || false,
            banido: mb.banido || false,
          });
          // Motoboy bloqueado/banido nunca fica online, mesmo que o banco
          // ainda tenha online:true de antes do bloqueio (corrige bug em que
          // bloquear/banir no Admin não impedia o motoboy de continuar
          // recebendo pedido novo — 03/09/2026).
          setOnline(mb.bloqueado || mb.banido ? false : (mb.online || false));
          if ((mb.bloqueado || mb.banido) && mb.online) {
            await supabase.from("motoboys").update({ online: false }).eq("id", mb.id);
          }

          const { data: pedidosDB } = await supabase
            .from("pedidos")
            .select("*, empresarios(nome)")
            .eq("motoboy_id", mb.id)
            .in("status", ["entregue", "cancelado"])
            .order("criado_em", { ascending: false });

          const { data: pedidosAtivosDB } = await supabase
            .from("pedidos")
            .select("*, empresarios(nome, telefone, endereco_estabelecimento, bairro, ponto_referencia)")
            .eq("motoboy_id", mb.id)
            .in("status", ["aceito", "saiu_estabelecimento"])
            .order("criado_em", { ascending: true });

          if (pedidosAtivosDB && pedidosAtivosDB.length > 0) {
            const corridaIdAtiva = pedidosAtivosDB[0].corrida_id;
            setCorridaAtiva({
              id: corridaIdAtiva,
              pedidos: pedidosAtivosDB.map(p=>({
                id: p.id,
                empresaNome: p.empresarios?.nome || "Estabelecimento",
                empresaTel: p.empresarios?.telefone || "",
                empresaEndereco: p.empresarios?.endereco_estabelecimento || "",
                empresaBairro: p.empresarios?.bairro || "", empresaRef: p.empresarios?.ponto_referencia || "",
                clienteNome: p.cliente_nome,
                clienteTel: p.cliente_telefone, semCodigo: !!p.sem_codigo_entrega,
                rua: p.rua, num: p.numero,
                bairro: p.bairro, ref: p.referencia, obs: p.observacao,
                pagamento: p.forma_pagamento, taxa: p.taxa_motoboy || p.taxa,
                taxaRetorno: Number(p.taxa_retorno) || 0, taxaDeslocamento: Number(p.taxa_deslocamento) || 0, taxaChamado: Number(p.taxa_chamado) || 0,
                valorPedido: p.valor_pedido, valorReceber: p.valor_receber, troco: p.valor_troco,
                criadoEm: new Date(p.criado_em).getTime(),
                aceitoEm: p.aceito_em || null,
                chegouLojaEm: p.chegou_loja_em || null,
                saiuEstabelecimentoEm: p.saiu_estabelecimento_em || null,
                statusBanco: p.status,
              })),
            });
          }

          if (pedidosDB) {
            setHistorico(pedidosDB.map(p=>{
              const d = new Date(p.criado_em);
              return {
                id: p.id,
                clienteNome: p.cliente_nome,
                empresaNome: p.empresarios?.nome || "Estabelecimento",
                bairro: p.bairro,
                pagamento: p.forma_pagamento,
                taxa: p.taxa_motoboy || p.taxa,
                status: (p.status==="entregue"||p.cancelamento_cobrado) ? "Entregue" : "Cancelada",
                cancelamentoCobrado: !!p.cancelamento_cobrado, cancelamentoTipo: p.cancelamento_tipo || null,
                valorPedido: p.valor_pedido,
                data: d.toLocaleDateString("pt-BR"),
                dataISO: dataLocalISO(d),
                hora: d.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}),
                semana: segundaFeiraDaSemana(d), mes: d.getMonth()+1,
                repasePago: p.repasse_pago || false,
                taxaChamado: Number(p.taxa_chamado) || 0,
                taxaRetorno: Number(p.taxa_retorno) || 0,
                taxaDeslocamento: Number(p.taxa_deslocamento) || 0,
                horaAceite: horaCurta(p.aceito_em),
                // Só texto: aceite anterior ao pedido = adicionado a uma corrida já aceita.
                adicionadoCorrida: !!(p.aceito_em && new Date(p.aceito_em) < new Date(p.criado_em)),
                horaEntrega: horaCurta(p.entregue_em),
                // Adicionado em 18/10/2026: mesmos 3 tempos que o empresário e o
                // Admin veem — proteção para o motoboy e para o estabelecimento.
                ...temposDoPedido(p),
                // O tempo do motoboy conta do aceite (ou da criação do pedido,
                // se ele foi adicionado depois a uma corrida já em andamento).
                minutosEntrega: minutosEntre(
                  p.aceito_em && new Date(p.aceito_em) > new Date(p.criado_em) ? p.aceito_em : p.criado_em,
                  p.entregue_em
                ),
              };
            }));
          }

          const mesAtualRank = new Date().getMonth()+1;
          const anoAtualRank = new Date().getFullYear();
          const inicioMes = new Date(anoAtualRank, mesAtualRank-1, 1).toISOString();
          // 10/11/2026: o ranking agora vem de uma função do banco (ranking_motoboys) que só devolve
          // nome e quantidade de entregas de cada motoboy. Antes ele lia todos os pedidos, mas desde a
          // trava de segurança de 05/11 cada motoboy só enxerga os próprios pedidos — então o ranking
          // mostrava só ele mesmo, sempre em 1º lugar.
          const { data: rankDB, error: erroRank } = await supabase.rpc("ranking_motoboys", { p_inicio: inicioMes });
          if (erroRank) console.error("Erro ao carregar ranking:", erroRank);
          if (rankDB) {
            const rank = rankDB.map(r => ({ id: r.motoboy_id, nome: r.nome || "Motoboy", qtd: Number(r.qtd) || 0, ganhos: 0 }));
            setRankingGeral(rank);
          }
        }
      } catch (e) {
        console.error("Erro ao carregar motoboy:", e);
      } finally {
        setCarregando(false);
      }
    }
    carregar();
  },[]);

  useEffect(()=>{
    // Adicionado em 30/08/2026: as duas contas de monitoramento (Alessandro/
    // Alencar) continuam vendo pedido novo MESMO já estando numa corrida —
    // pra não "ficarem queimadas" enquanto tampam um buraco de falta de
    // motoboy. Motoboys comuns continuam bloqueados durante corrida, como
    // sempre foi (não sobrecarrega ninguém sem querer).
    if (!online || !motoboyId) return;
    if (motoboy?.bloqueado || motoboy?.banido) return;
    if (corridaAtiva && !ehContaMonitoramento) return;
    // CORRIGIDO em 28/09/2026: aqui existia um "if (pedidoRef.current) return;"
    // que fazia esta busca NÃO recomeçar quando já havia uma oferta na tela.
    // Só que, pras contas de monitoramento com corrida ativa, a sincronização
    // da corrida (a cada 3s) troca o objeto corridaAtiva e faz este efeito
    // recomeçar o tempo todo — então, com uma oferta tocando, ele saía cedo, a
    // verificação "esse pedido ainda está disponível?" morria, e a oferta ficava
    // tocando pra sempre mesmo depois de outro motoboy (ex: Alencar) aceitar.
    // Reproduzido em simulação. A trava era desnecessária: a própria
    // buscarPedidoReal já trata "tem oferta na tela" verificando o status dela e
    // saindo, sem criar oferta duplicada.

    async function buscarPedidoReal() {
      if (pedidoRef.current) {
        const { data: verificacao } = await supabase
          .from("pedidos")
          .select("status")
          .eq("id", pedidoRef.current.id)
          .maybeSingle();
        if (!verificacao || verificacao.status !== "aguardando") {
          if (verificacao && verificacao.status === "cancelado") {
            setPedidoCancelado(true);
            setTimeout(() => setPedidoCancelado(false), 4000);
          }
          // Adicionado em 07/09/2026 a pedido do Alessandro: motoboys estavam
          // reclamando que o pedido só "sumia" da tela sem explicação quando
          // outro motoboy aceitava primeiro — pareciam achar que era bug do
          // app. Agora avisa explicitamente o que aconteceu.
          if (verificacao && verificacao.status === "aceito") {
            setPedidoPegoOutro(true);
            setTimeout(() => setPedidoPegoOutro(false), 4000);
          }
          setPedidoDisponivel(null);
          pedidoRef.current = null;
          ofertaAtivaRef.current = null;
          tentativas.current = 0;
        }
        return;
      }

      let candidato = null;

      // PAUSADO em 30/08/2026 a pedido do Alessandro: plataforma ainda
      // pequena, rodízio de 30s por motoboy demorando demais pra achar
      // alguém disponível. Todo mundo volta a ver todo pedido "aguardando",
      // igual sempre foi. O bloco do rodízio (comentado no else abaixo, na
      // versão anterior) NÃO foi apagado do histórico do projeto — quando a
      // base de motoboys crescer, é só reverter esse "if" pra usar de novo a
      // lógica de ofertas_pedido específica de cada motoboy.
      {
        const { data } = await supabase
          .from("pedidos")
          .select("*, empresarios(nome, telefone, endereco_estabelecimento, bairro, ponto_referencia, prioridade_paga)")
          .eq("status", "aguardando")
          .order("criado_em", { ascending: true })
          .limit(10);

        if (!data || data.length === 0) return;

        const agora = Date.now();
        Object.keys(recusadosRef.current).forEach(id=>{
          if (agora - recusadosRef.current[id] >= TEMPO_COOLDOWN_RECUSA_MS) {
            delete recusadosRef.current[id];
          }
        });

        // ─── PRIORIDADE DO TURNO FIXO — adicionado em 30/08/2026 ───
        // Se um pedido nasceu com uma janela de prioridade ativa
        // (prioridade_ate no futuro), só quem está cadastrado naquele turno
        // específico consegue ver ele agora — todo mundo mais espera a
        // janela passar sozinha (o próprio pedido libera geral depois,
        // sem precisar de nada especial, só o tempo passar).
        // Atualizado em 04/11/2026: o Turno Fixo antigo foi substituído pelos Turnos
        // livres. A prioridade agora vale pra quem tem reserva ativa no turno (e não
        // saiu do online). O pedido carrega a chave 'livre|AAAA-MM-DD|turno'.
        const ontemISO = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return dataLocalISO(d); })();
        const { data: minhasReservas } = await supabase
          .from("turnos_livres_inscricoes")
          .select("data, turno")
          .eq("motoboy_id", motoboyId)
          .is("cancelado_em", null)
          .eq("perdeu_garantia", false)
          .gte("data", ontemISO);
        const meusTurnos = new Set((minhasReservas || []).map(t => `livre|${t.data}|${t.turno}`));

        // ─── PRIORIDADE GARANTIDA (B2B) — adicionada em 30/08/2026 ───
        // Entre os pedidos que EU já poderia ver (passou pela checagem do
        // turno fixo acima), os de estabelecimentos com "Prioridade
        // Garantida" contratada vêm sempre primeiro na lista, mesmo que
        // outro pedido tenha sido feito antes — só entre pedidos que já
        // eram visíveis pra mim, nunca pula a fila de turno fixo.
        const candidatosValidos = data.filter(p=>{
          const recusadoEm = recusadosRef.current[p.id];
          if (recusadoEm && (agora - recusadoEm < TEMPO_COOLDOWN_RECUSA_MS)) return false;
          // 12/11/2026: se EU cancelei esse pedido, ele volta pra fila pros outros, mas nunca pra mim.
          if (Array.isArray(p.motoboys_cancelaram) && p.motoboys_cancelaram.includes(motoboyId)) return false;
          if (p.prioridade_ate && new Date(p.prioridade_ate).getTime() > agora) {
            // Prioridade por horário específico (criada em 06/09/2026) manda
            // mais que o Turno Fixo — se o pedido tem um motoboy_id
            // específico de prioridade, só ELE vê nessa janela, mesmo que eu
            // esteja registrado num Turno Fixo qualquer.
            //
            // Ampliado em 07/09/2026 a pedido do Alessandro: contas de
            // monitoramento (gestão dele) PASSAM a ver o pedido mesmo sem
            // ser a prioridade da vez — toca e aparece na tela, só que sem
            // poder aceitar até a janela passar (ver "somenteVisualizacao"
            // mais abaixo). É só pra acompanhamento, nunca fura a fila.
            const temPrioridadeEspecifica = p.prioridade_motoboy_id
              ? p.prioridade_motoboy_id === motoboyId
              : meusTurnos.has(p.turno_prioridade);
            if (!temPrioridadeEspecifica && !ehContaMonitoramento) return false;
          }
          return true;
        });
        candidatosValidos.sort((a,b)=>{
          const prioA = a.empresarios?.prioridade_paga ? 1 : 0;
          const prioB = b.empresarios?.prioridade_paga ? 1 : 0;
          if (prioA !== prioB) return prioB - prioA;
          return new Date(a.criado_em).getTime() - new Date(b.criado_em).getTime();
        });
        candidato = candidatosValidos[0];
        if (!candidato) return;

        // Calcula se EU (quem está vendo agora) posso realmente aceitar esse
        // pedido agora, ou se só estou vendo por ser conta de monitoramento
        // enquanto a prioridade ainda é de outro motoboy. Adicionado em
        // 07/09/2026.
        if (candidato.prioridade_ate && new Date(candidato.prioridade_ate).getTime() > agora) {
          const souEuAPrioridade = candidato.prioridade_motoboy_id
            ? candidato.prioridade_motoboy_id === motoboyId
            : meusTurnos.has(candidato.turno_prioridade);
          candidato._bloqueadoAtePrioridade = souEuAPrioridade ? null : candidato.prioridade_ate;
        }
      }

      if (candidato && !pedidoRef.current) {
        const novoPedido = {
          id: candidato.id,
          empresaNome: candidato.empresarios?.nome || "Estabelecimento",
          empresaTel: candidato.empresarios?.telefone || "",
          empresaEndereco: candidato.empresarios?.endereco_estabelecimento || "",
          empresaBairro: candidato.empresarios?.bairro || "", empresaRef: candidato.empresarios?.ponto_referencia || "",
          clienteNome: candidato.cliente_nome,
          clienteTel: candidato.cliente_telefone, semCodigo: !!candidato.sem_codigo_entrega,
          rua: candidato.rua, num: candidato.numero,
          bairro: candidato.bairro, ref: candidato.referencia,
          pagamento: candidato.forma_pagamento, taxa: candidato.taxa_motoboy || candidato.taxa, obs: candidato.observacao,
          taxaRetorno: Number(candidato.taxa_retorno) || 0, taxaDeslocamento: Number(candidato.taxa_deslocamento) || 0, taxaChamado: Number(candidato.taxa_chamado) || 0,
          valorPedido: candidato.valor_pedido, valorReceber: candidato.valor_receber, troco: candidato.valor_troco,
          criadoEm: new Date(candidato.criado_em).getTime(),
          bloqueadoAtePrioridade: candidato._bloqueadoAtePrioridade || null,
        };
        pedidoRef.current = novoPedido;
        setPedidoDisponivel(novoPedido);
        dispararNotificacaoPush(
          "🏍️ Novo Pedido MotoFast!",
          `Entrega para ${novoPedido.clienteNome} em ${novoPedido.bairro} — R$${novoPedido.taxa}. Você tem 30 segundos para aceitar!`
        );
      }
    }

    buscarPedidoReal();

    const canal = supabase
      .channel("pedidos-motoboy")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "pedidos" }, () => {
        buscarPedidoReal();
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "pedidos" }, async (payload) => {
        // Adicionado em 07/09/2026, junto com a função de reatribuir corrida
        // no Admin: se um pedido que eu tinha na minha corrida foi passado
        // pro Admin pra outro motoboy (motoboy_id mudou pra outra pessoa),
        // tira ele da minha tela na hora — sem isso, ficava preso aparecendo
        // pra mim até eu dar refresh manual, mesmo não sendo mais meu.
        const atualizado = payload.new;
        if (!atualizado) return;

        if (atualizado.motoboy_id !== motoboyId) {
          setCorridaAtiva(prev => {
            if (!prev) return prev;
            const aindaTenho = prev.pedidos.some(p => p.id === atualizado.id);
            if (!aindaTenho) return prev;
            const restantes = prev.pedidos.filter(p => p.id !== atualizado.id);
            return restantes.length === 0 ? null : { ...prev, pedidos: restantes };
          });
          return;
        }

        // Adicionado em 20/09/2026, a pedido do Alessandro (dois bugs sérios
        // no dia a dia de correria):
        //
        // (1) Pedido meu que foi CANCELADO (pelo estabelecimento, na maioria
        // das vezes) enquanto eu já tinha aceitado — antes ficava preso na
        // minha tela até eu atualizar manualmente, e podia acontecer de eu
        // fazer a entrega de algo que o estabelecimento já tinha cancelado e
        // chamado outro motoboy, gerando duplicidade e confusão. Agora tira
        // da tela e avisa na hora, com som.
        if (atualizado.status === "cancelado") {
          setCorridaAtiva(prev => {
            if (!prev) return prev;
            const aindaTenho = prev.pedidos.some(p => p.id === atualizado.id);
            if (!aindaTenho) return prev;
            const restantes = prev.pedidos.filter(p => p.id !== atualizado.id);
            return restantes.length === 0 ? null : { ...prev, pedidos: restantes };
          });
          // CORRIGIDO em 20/09/2026: antes, o alarme/aviso/aba só disparava
          // se o pedido fosse encontrado dentro do corridaAtiva NAQUELE
          // instante exato — se desse qualquer diferença de tempo entre o
          // estado local e o evento (bem comum no dia a dia), o aviso
          // simplesmente não aparecia, mesmo o cancelamento acontecendo de
          // verdade. Agora dispara sempre que um pedido MEU for cancelado,
          // independente de estar ou não achando ele no estado local nesse
          // milissegundo exato — com proteção pra nunca avisar duas vezes
          // do mesmo pedido.
          if (!avisadosCancelamentoRef.current.has(atualizado.id)) {
            avisadosCancelamentoRef.current.add(atualizado.id);
            tocarAlarmeCancelamento();
            setAvisoCorridaCancelada({
              clienteNome: atualizado.cliente_nome,
              motivo: atualizado.motivo_cancelamento || "Cancelado pelo estabelecimento",
              recebe: valorRecebidoNoCancelamento(atualizado),
            });
            setTimeout(() => setAvisoCorridaCancelada(prev => prev ? null : prev), valorRecebidoNoCancelamento(atualizado) > 0 ? 15000 : 8000);
            adicionarCobradoAoHistorico(atualizado, null);
            // CORRIGIDO em 20/09/2026: antes, o número da aba e o item na
            // lista só apareciam DEPOIS de buscar o nome do estabelecimento
            // no banco — se essa busca falhasse por qualquer motivo (rede,
            // permissão), nem o número nem o item apareciam, mesmo o
            // cancelamento tendo acontecido de verdade. Agora atualiza a
            // aba e o número NA HORA, com "Estabelecimento" como nome
            // provisório, e corrige o nome depois se a busca der certo —
            // nunca mais depende dela pra aparecer.
            const agora = new Date();
            setCanceladosMes(prev => [{
              id: atualizado.id,
              clienteNome: atualizado.cliente_nome,
              endereco: `${atualizado.rua}, ${atualizado.numero} — ${atualizado.bairro}`,
              estabelecimentoNome: "Estabelecimento",
              motivo: atualizado.motivo_cancelamento || "Não informado",
              canceladoPorMotoboy: atualizado.cancelado_por_motoboy || false,
              canceladoEm: agora.toISOString(),
              diaChave: dataLocalISO(agora),
              diaLabel: agora.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }),
              horario: agora.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
            }, ...prev]);
            setNaoVistosCancelados(prev => prev + 1);

            if (atualizado.empresario_id) {
              supabase.from("empresarios").select("nome").eq("id", atualizado.empresario_id).maybeSingle()
                .then(({ data: empDB }) => {
                  if (empDB?.nome) {
                    setCanceladosMes(prev => prev.map(c => c.id === atualizado.id ? { ...c, estabelecimentoNome: empDB.nome } : c));
                  }
                })
                .catch(e => console.log("Erro ao buscar nome do estabelecimento (não impede o aviso/contador):", e));
            }
          }
          return;
        }

        // (2) O Admin ATRIBUIU uma corrida específica pra mim (motoboy_id
        // virou o meu no banco) — antes eu só via isso se atualizasse a tela
        // manualmente, e em dia de correria isso passava batido. Agora busca
        // os dados completos e já entra na minha corrida sozinho, com aviso.
        if (atualizado.status === "aceito" || atualizado.status === "saiu_estabelecimento") {
          const jaTenho = corridaAtiva?.pedidos?.some(p => p.id === atualizado.id);
          if (!jaTenho) {
            const { data: pedidoCompleto } = await supabase
              .from("pedidos")
              .select("*, empresarios(nome, telefone, endereco_estabelecimento, bairro, ponto_referencia)")
              .eq("id", atualizado.id)
              .maybeSingle();
            if (pedidoCompleto) {
              const novoItem = {
                id: pedidoCompleto.id,
                empresaNome: pedidoCompleto.empresarios?.nome || "Estabelecimento",
                empresaTel: pedidoCompleto.empresarios?.telefone || "",
                empresaEndereco: pedidoCompleto.empresarios?.endereco_estabelecimento || "",
                empresaBairro: pedidoCompleto.empresarios?.bairro || "", empresaRef: pedidoCompleto.empresarios?.ponto_referencia || "",
                clienteNome: pedidoCompleto.cliente_nome,
                clienteTel: pedidoCompleto.cliente_telefone, semCodigo: !!pedidoCompleto.sem_codigo_entrega,
                rua: pedidoCompleto.rua, num: pedidoCompleto.numero,
                bairro: pedidoCompleto.bairro, ref: pedidoCompleto.referencia,
                pagamento: pedidoCompleto.forma_pagamento,
                taxa: pedidoCompleto.taxa_motoboy || pedidoCompleto.taxa,
                taxaRetorno: Number(pedidoCompleto.taxa_retorno) || 0, taxaDeslocamento: Number(pedidoCompleto.taxa_deslocamento) || 0, taxaChamado: Number(pedidoCompleto.taxa_chamado) || 0,
                obs: pedidoCompleto.observacao,
                valorPedido: pedidoCompleto.valor_pedido, valorReceber: pedidoCompleto.valor_receber, troco: pedidoCompleto.valor_troco,
                criadoEm: new Date(pedidoCompleto.criado_em).getTime(),
                aceitoEm: pedidoCompleto.aceito_em || null,
                chegouLojaEm: pedidoCompleto.chegou_loja_em || null,
                saiuEstabelecimentoEm: pedidoCompleto.saiu_estabelecimento_em || null,
                statusBanco: pedidoCompleto.status,
              };
              setCorridaAtiva(prev => prev
                ? { ...prev, pedidos: [...prev.pedidos, novoItem] }
                : { id: pedidoCompleto.corrida_id || Date.now(), pedidos: [novoItem] }
              );
              tocarSomEscolhido(tipoSom);
              dispararNotificacaoPush(
                "🏍️ Corrida atribuída pelo Admin!",
                `Nova entrega pra ${novoItem.clienteNome} em ${novoItem.bairro} — R$${novoItem.taxa}.`
              );
              setAvisoCorridaAtribuida(novoItem);
              setTimeout(() => setAvisoCorridaAtribuida(null), 8000);
            }
          }
        }
      })
      .subscribe();

    const intervalo = setInterval(buscarPedidoReal, 2000);

    return () => { supabase.removeChannel(canal); clearInterval(intervalo); };
  },[online, corridaAtiva, motoboyId, ehContaMonitoramento]);

  useEffect(()=>{
    if (!pedidoDisponivel) return;
    const t = setTimeout(()=>{
      tentativas.current += 1;
      if (tentativas.current >= MAX_TENTATIVAS) {
        setPedidoDisponivel(null);
        pedidoRef.current = null;
        ofertaAtivaRef.current = null;
        tentativas.current = 0;
      } else {
        setPedidoDisponivel(p=>p ? {...p, criadoEm:Date.now()} : null);
      }
    }, TEMPO_PEDIDO * 1000);
    return ()=>clearTimeout(t);
  },[pedidoDisponivel]);

  // 13/12/2026: quanto o motoboy recebe quando o estabelecimento cancela DEPOIS de ele ja ter saido com o pedido
  // (cancelamento cobrado). Fora desse caso, o cancelamento nao paga nada.
  function valorRecebidoNoCancelamento(p) {
    if (!p || !p.cancelamento_cobrado) return 0;
    return Number(p.ganho_cancelamento_motoboy) || Number(p.taxa_motoboy) || 0;
  }
  // Cancelamento cobrado conta como entrega (igual ao historico carregado no login): entra no historico na hora.
  function adicionarCobradoAoHistorico(p, nomeLoja) {
    if (!p || !p.cancelamento_cobrado) return;
    const d = new Date(p.criado_em);
    const item = {
      id: p.id,
      clienteNome: p.cliente_nome,
      empresaNome: nomeLoja || p.empresarios?.nome || "Estabelecimento",
      bairro: p.bairro,
      pagamento: p.forma_pagamento,
      taxa: p.taxa_motoboy || p.taxa,
      status: "Entregue",
      cancelamentoCobrado: true, cancelamentoTipo: p.cancelamento_tipo || null,
      valorPedido: p.valor_pedido,
      data: d.toLocaleDateString("pt-BR"),
      dataISO: dataLocalISO(d),
      hora: d.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}),
      semana: segundaFeiraDaSemana(d), mes: d.getMonth()+1,
      repasePago: p.repasse_pago || false,
      taxaChamado: Number(p.taxa_chamado) || 0,
      taxaRetorno: Number(p.taxa_retorno) || 0,
      taxaDeslocamento: Number(p.taxa_deslocamento) || 0,
      horaAceite: horaCurta(p.aceito_em),
      adicionadoCorrida: !!(p.aceito_em && new Date(p.aceito_em) < new Date(p.criado_em)),
      horaEntrega: horaCurta(p.entregue_em),
      ...temposDoPedido(p),
      minutosEntrega: null,
    };
    setHistorico(prev => prev.some(h => h.id === p.id) ? prev : [item, ...prev]);
  }
  // Aviso (alarme + faixa) de pedido cancelado detectado pela recarga de 3 em 3 segundos. Antes, se a mensagem
  // em tempo real nao chegasse (app em segundo plano, conexao caindo), o pedido sumia da tela sem nenhum aviso.
  // Usa a mesma protecao contra aviso duplicado da mensagem em tempo real (avisadosCancelamentoRef).
  function avisarCancelamentoDetectado(p) {
    if (!p || avisadosCancelamentoRef.current.has(p.id)) return;
    avisadosCancelamentoRef.current.add(p.id);
    const recebe = valorRecebidoNoCancelamento(p);
    tocarAlarmeCancelamento();
    setAvisoCorridaCancelada({
      clienteNome: p.cliente_nome,
      motivo: p.motivo_cancelamento || "Cancelado pelo estabelecimento",
      recebe,
    });
    setTimeout(() => setAvisoCorridaCancelada(prev => prev ? null : prev), recebe > 0 ? 15000 : 8000);
    const agora = new Date();
    setCanceladosMes(prev => prev.some(c => c.id === p.id) ? prev : [{
      id: p.id,
      clienteNome: p.cliente_nome,
      endereco: `${p.rua}, ${p.numero} — ${p.bairro}`,
      estabelecimentoNome: p.empresarios?.nome || "Estabelecimento",
      motivo: p.motivo_cancelamento || "Não informado",
      canceladoPorMotoboy: p.cancelado_por_motoboy || false,
      canceladoEm: agora.toISOString(),
      diaChave: dataLocalISO(agora),
      diaLabel: agora.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }),
      horario: agora.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
    }, ...prev]);
    setNaoVistosCancelados(prev => prev + 1);
    adicionarCobradoAoHistorico(p, p.empresarios?.nome);
  }

  async function recarregarCorrida(corridaId) {
    if (!corridaId || !motoboyId) return;
    const { data, error } = await supabase
      .from("pedidos")
      .select("*, empresarios(nome, telefone, endereco_estabelecimento, bairro, ponto_referencia)")
      .eq("corrida_id", corridaId)
      .in("status", ["aceito","saiu_estabelecimento","cancelado"])
      .order("criado_em", { ascending: true });

    if (error || !data || data.length === 0) return;

    // 13/12/2026: pedido que estava na minha tela e foi cancelado: avisa (alarme + faixa), mesmo que a mensagem em tempo real tenha se perdido.
    data.filter(p => p.status === "cancelado" && pedidosTelaIdsRef.current.includes(p.id)).forEach(avisarCancelamentoDetectado);

    const todosCancelados = data.every(p => p.status === "cancelado");
    if (todosCancelados) {
      setPedidoCancelado(true);
      setTimeout(() => setPedidoCancelado(false), 4000);
      setCorridaAtiva(null);
      setAba("home");
      return;
    }

    setCorridaAtiva(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        // CORRIGIDO em 27/09/2026: esta busca inclui os pedidos "cancelado"
        // (só pra conseguir detectar quando TODOS foram cancelados, acima).
        // Mas antes ela recolocava todos na tela, inclusive o pedido que
        // acabou de ser cancelado — por isso, cancelar um pedido (pelo
        // empresário ou pelo próprio motoboy) fazia ele sumir e "voltar"
        // poucos segundos depois. Agora só mantém na tela os que seguem
        // ativos.
        pedidos: data.filter(p => p.status !== "cancelado").map(p=>({
          id: p.id,
          empresaNome: p.empresarios?.nome || "Estabelecimento",
          empresaTel: p.empresarios?.telefone || "",
          empresaEndereco: p.empresarios?.endereco_estabelecimento || "",
                empresaBairro: p.empresarios?.bairro || "", empresaRef: p.empresarios?.ponto_referencia || "",
          clienteNome: p.cliente_nome,
          clienteTel: p.cliente_telefone, semCodigo: !!p.sem_codigo_entrega,
          rua: p.rua, num: p.numero,
          bairro: p.bairro, ref: p.referencia, obs: p.observacao,
          pagamento: p.forma_pagamento, taxa: p.taxa_motoboy || p.taxa,
          taxaRetorno: Number(p.taxa_retorno) || 0, taxaDeslocamento: Number(p.taxa_deslocamento) || 0, taxaChamado: Number(p.taxa_chamado) || 0,
          valorPedido: p.valor_pedido, valorReceber: p.valor_receber, troco: p.valor_troco,
          criadoEm: new Date(p.criado_em).getTime(),
          // CORRIGIDO em 27/09/2026: essa função recarrega a corrida do banco
          // a cada poucos segundos e SUBSTITUI os pedidos da tela por esta
          // versão. Como ela não trazia o horário do aceite, o cronômetro do
          // prazo aparecia logo após aceitar e sumia poucos segundos depois,
          // quando essa recarga rodava.
          aceitoEm: p.aceito_em || null,
          chegouLojaEm: p.chegou_loja_em || null,
          saiuEstabelecimentoEm: p.saiu_estabelecimento_em || null,
          statusBanco: p.status,
        })),
      };
    });
  }

  const corridaIdRef = useRef(null);
  useEffect(()=>{ corridaIdRef.current = corridaAtiva?.id || null; },[corridaAtiva?.id]);

  // 16/12/2026: o botão Online/Offline do app mostrava "Online" mesmo quando o banco já tinha
  // colocado o motoboy offline (rotina da madrugada, turno livre que fechou, Admin, outro
  // aparelho). O app só lia o status UMA vez ao abrir, então o motoboy achava que estava
  // online e não tocava corrida. Agora o app confere o status no banco a cada 10 segundos,
  // quando volta pra frente (visibilitychange/focus) e quando a internet volta, e corrige a tela.
  // Trava de 8 s depois de qualquer troca na tela, pra não desfazer o toque do próprio motoboy
  // enquanto a gravação ainda está indo pro banco.
  const ultimaTrocaOnlineRef = useRef(0);
  useEffect(()=>{ ultimaTrocaOnlineRef.current = Date.now(); },[online]);
  useEffect(()=>{
    if (!motoboyId) return;
    let ativo = true;
    async function conferirOnlineNoBanco() {
      if (Date.now() - ultimaTrocaOnlineRef.current < 8000) return;
      try {
        const { data, error } = await supabase.from("motoboys")
          .select("online, bloqueado, banido").eq("id", motoboyId).maybeSingle();
        if (!ativo || error || !data) return;
        if (Date.now() - ultimaTrocaOnlineRef.current < 8000) return;
        const valorBanco = (data.bloqueado || data.banido) ? false : !!data.online;
        setOnline(atual => (atual === valorBanco ? atual : valorBanco));
      } catch (e) { console.log("Conferência de status online:", e); }
    }
    conferirOnlineNoBanco();
    const timer = setInterval(conferirOnlineNoBanco, 10000);
    const aoVoltar = () => { if (document.visibilityState === "visible") conferirOnlineNoBanco(); };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", conferirOnlineNoBanco);
    window.addEventListener("online", conferirOnlineNoBanco);
    return () => {
      ativo = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", conferirOnlineNoBanco);
      window.removeEventListener("online", conferirOnlineNoBanco);
    };
  },[motoboyId]);

  // 09/12/2026: se um pedido que está na minha tela deixou de ser meu (voltou pra fila,
  // foi reenviado pelo estabelecimento, outro motoboy aceitou ou entregou), tira da tela.
  // Antes, a recarga acima só buscava pedidos com status aceito/saiu/cancelado; se o pedido
  // mudasse para outro motoboy ou voltasse pra "aguardando", a busca vinha vazia e a tela
  // ficava presa com um pedido que não era mais meu (e o botão cancelar dava erro).
  const pedidosTelaIdsRef = useRef([]);
  useEffect(()=>{ pedidosTelaIdsRef.current = (corridaAtiva?.pedidos || []).map(p => p.id); },[corridaAtiva]);

  async function removerPedidosQueNaoSaoMeus() {
    const ids = pedidosTelaIdsRef.current;
    if (!ids.length || !motoboyId) return;
    const { data, error } = await supabase.from("pedidos").select("id, motoboy_id, status").in("id", ids);
    if (error || !data) return;
    const aindaMeus = new Set(
      data.filter(r => r.motoboy_id === motoboyId && r.status !== "aguardando").map(r => r.id)
    );
    const sairam = ids.filter(id => !aindaMeus.has(id));
    if (sairam.length === 0) return;
    setCorridaAtiva(prev => {
      if (!prev) return prev;
      const restantes = prev.pedidos.filter(p => !sairam.includes(p.id));
      return restantes.length === 0 ? null : { ...prev, pedidos: restantes };
    });
  }

  useEffect(()=>{
    if (!motoboyId) return;
    const intervalo = setInterval(()=>{
      if (corridaIdRef.current) {
        recarregarCorrida(corridaIdRef.current);
        removerPedidosQueNaoSaoMeus();
      }
    }, 3000);
    return () => clearInterval(intervalo);
  },[motoboyId]);

  // CORRIGIDO em 04/11/2026: antes o app pedia o GPS de novo (getCurrentPosition)
  // a cada 5 segundos. Em vários navegadores (principalmente o do Instagram e o
  // Safari do iPhone) isso fazia o aviso "permitir localização" reaparecer o
  // tempo todo, mesmo depois de tocar em Permitir. Agora é UMA vigia só
  // (watchPosition): pergunta uma vez. Se o motoboy bloquear, o app PARA de
  // perguntar e mostra um aviso com botão pra tentar de novo (só quando ele toca).
  useEffect(()=>{
    if (!motoboyId || !corridaAtiva) return;
    if (!navigator.geolocation) return;

    let cancelado = false;
    let watchId = null;
    let ultimaPos = null;
    let ultimoEnvio = 0;

    function gravar(pos) {
      ultimoEnvio = Date.now();
      supabase.from("motoboys").update({
        latitude: pos.latitude,
        longitude: pos.longitude,
        ultima_localizacao: new Date().toISOString(),
      }).eq("id", motoboyId).then(()=>{});
    }
    function iniciar() {
      if (cancelado || watchId !== null) return;
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          setGpsNegado(false);
          ultimaPos = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
          if (Date.now() - ultimoEnvio >= 5000) gravar(ultimaPos);
        },
        (err) => {
          console.log("GPS erro:", err.message);
          if (err.code === 1) { // permissão negada: para de vez
            setGpsNegado(true);
            if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
          }
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
      );
    }

    // Se o navegador já sabe que está bloqueado, nem tenta (não abre aviso nenhum).
    if (navigator.permissions && navigator.permissions.query) {
      navigator.permissions.query({ name: "geolocation" }).then((st)=>{
        if (cancelado) return;
        if (st.state === "denied") setGpsNegado(true); else iniciar();
      }).catch(()=>iniciar());
    } else {
      iniciar();
    }

    // Parado no mesmo lugar o GPS não manda posição nova: reenvia a última a cada 15s
    // pra o painel continuar vendo o motoboy como ativo.
    const batida = setInterval(()=>{
      if (ultimaPos && Date.now() - ultimoEnvio >= 15000) gravar(ultimaPos);
    }, 5000);

    return () => {
      cancelado = true;
      clearInterval(batida);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    };
  },[motoboyId, corridaAtiva?.id, gpsTentar]);

  async function aceitar() {
    if (!pedidoDisponivel || !motoboyId) return;

    // Trava de segurança adicionada em 03/09/2026: confere bloqueado/banido
    // direto no banco (não confia no estado local, que só é carregado no
    // login) bem no instante de aceitar — impede que um motoboy bloqueado
    // pelo Admin enquanto já está online/logado continue pegando pedido.
    const { data: statusAtual } = await supabase
      .from("motoboys")
      .select("bloqueado, banido")
      .eq("id", motoboyId)
      .maybeSingle();
    if (statusAtual?.bloqueado || statusAtual?.banido) {
      setOnline(false);
      await supabase.from("motoboys").update({ online: false }).eq("id", motoboyId);
      setPedidoDisponivel(null);
      pedidoRef.current = null;
      ofertaAtivaRef.current = null;
      tentativas.current = 0;
      return;
    }

    // ATUALIZADO em 30/08/2026: se já existe uma corrida em andamento
    // (relevante pras contas de monitoramento, que agora podem aceitar
    // pedido novo mesmo em corrida), o pedido novo entra na MESMA corrida,
    // em vez de criar uma nova e "perder de vista" a anterior.
    //
    // CORRIGIDO em 30/09/2026: essa decisão confiava só no estado local da
    // tela (corridaAtiva?.id). Se esse estado ficasse desatualizado por
    // qualquer motivo (ex: sincronização falhou, tela recarregou num
    // momento ruim), o app achava que não tinha corrida em andamento e
    // criava uma NOVA — mesmo já existindo uma corrida ativa de verdade no
    // banco, com pedido pendente nela. Essa corrida antiga ficava órfã,
    // presa, sem ninguém mais vendo ela (o motoboy só enxergava a nova).
    // Aconteceu de verdade com um motoboy em 30/09/2026. Agora, antes de
    // criar uma corrida nova, confere direto no banco se já existe alguma
    // corrida ativa pra esse motoboy — a fonte da verdade nunca é só a
    // tela.
    let corridaIdParaUsar = corridaAtiva?.id;
    if (!corridaIdParaUsar) {
      const { data: pedidoAtivoExistente } = await supabase
        .from("pedidos")
        .select("corrida_id")
        .eq("motoboy_id", motoboyId)
        .in("status", ["aceito", "saiu_estabelecimento"])
        .not("corrida_id", "is", null)
        .order("aceito_em", { ascending: true })
        .limit(1)
        .maybeSingle();
      corridaIdParaUsar = pedidoAtivoExistente?.corrida_id;
    }
    if (!corridaIdParaUsar) {
      const { data: corridaDB } = await supabase
        .from("corridas")
        .insert({ motoboy_id: motoboyId, status: "ativa" })
        .select()
        .single();
      corridaIdParaUsar = corridaDB?.id;
    }

    const { data, error } = await supabase
      .from("pedidos")
      .update({ status: "aceito", motoboy_id: motoboyId, corrida_id: corridaIdParaUsar, aceito_em: new Date().toISOString() })
      .eq("id", pedidoDisponivel.id)
      .eq("status", "aguardando")
      .select()
      .maybeSingle();

    if (!data) {
      setPedidoDisponivel(null);
      pedidoRef.current = null;
      ofertaAtivaRef.current = null;
      tentativas.current = 0;
      return;
    }

    // REATIVADO em 28/08/2026: marca a oferta como aceita e soma +1 no
    // contador do rodízio de hoje (exclusivo pra fila, nunca mexe no
    // histórico/ranking real, que continuam vindo só da tabela "pedidos").
    if (ofertaAtivaRef.current) {
      await supabase.from("ofertas_pedido").update({ respondido: true, aceito: true }).eq("id", ofertaAtivaRef.current);
    }
    if (!ehContaMonitoramento) {
      const hojeISO = dataLocalISO();
      const { data: contadorAtual } = await supabase
        .from("rodizio_contador")
        .select("corridas_hoje, data_referencia")
        .eq("motoboy_id", motoboyId)
        .maybeSingle();
      const valorBase = (contadorAtual && contadorAtual.data_referencia === hojeISO) ? contadorAtual.corridas_hoje : 0;
      await supabase.from("rodizio_contador").upsert({
        motoboy_id: motoboyId,
        corridas_hoje: valorBase + 1,
        data_referencia: hojeISO,
      });
    }

    // Registra ESSA ação, pra sempre — usado no Admin pra você ver quantas
    // vezes cada motoboy do turno fixo aceitou vs recusou (adicionado em
    // 30/08/2026, a pedido do Alessandro pra fiscalizar o compromisso do
    // piso garantido)
    supabase.from("acoes_motoboy").insert({
      motoboy_id: motoboyId, pedido_id: pedidoDisponivel.id, acao: "aceito",
    }).then(()=>{}, e=>console.log("Erro ao registrar aceite:", e));

    setCorridaAtiva(prev => prev
      ? { ...prev, pedidos: [...prev.pedidos, {...pedidoDisponivel, aceitoEm: data.aceito_em}] }
      : { id: corridaIdParaUsar || Date.now(), pedidos: [{...pedidoDisponivel, aceitoEm: data.aceito_em}] }
    );
    setPedidoDisponivel(null);
    pedidoRef.current = null;
    ofertaAtivaRef.current = null;
    tentativas.current = 0;
    setAba("corrida");
  }

  function recusar() {
    if (pedidoDisponivel && motoboyId) {
      supabase.from("acoes_motoboy").insert({
        motoboy_id: motoboyId, pedido_id: pedidoDisponivel.id, acao: "recusado",
      }).then(()=>{}, e=>console.log("Erro ao registrar recusa:", e));
    }
    if (pedidoDisponivel) {
      recusadosRef.current[pedidoDisponivel.id] = Date.now();
    }
    if (ofertaAtivaRef.current) {
      const pedidoIdRecusado = pedidoDisponivel?.id;
      supabase.from("ofertas_pedido").update({ respondido: true, aceito: false }).eq("id", ofertaAtivaRef.current)
        .then(()=>{
          if (pedidoIdRecusado) {
            fetch("/api/avancar-fila-pedido", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pedido_id: pedidoIdRecusado }),
            }).catch(e => console.log("Erro ao avançar fila após recusa:", e));
          }
        });
    }
    setPedidoDisponivel(null); pedidoRef.current = null; ofertaAtivaRef.current = null; tentativas.current = 0;
  }

  // CORRIGIDO em 23/09/2026: antes, cada entrega só entrava no saldo/contagem
  // de Ganhos quando a corrida TODA terminava (função finalizarCorrida, que
  // só roda depois da ÚLTIMA entrega ser confirmada). Se o motoboy tivesse
  // várias entregas na mesma corrida, a primeira ficava "invisível" no saldo
  // até ele finalizar todas — parecendo que a tela não atualizava sozinha.
  // Agora cada entrega entra no histórico local (e no saldo) assim que ELA
  // MESMA é confirmada, não precisa esperar as outras da mesma corrida.
  async function entregarItemIndividual(pedidoId) {
    // 14/11/2026: se a mesma entrega for confirmada duas vezes (clique duplo, janelas repetidas), só vale a primeira
    if (entregasProcessadasRef.current.has(pedidoId)) return;
    entregasProcessadasRef.current.add(pedidoId);
    await supabase.from("pedidos").update({
      status: "entregue",
      entregue_em: new Date().toISOString(),
    }).eq("id", pedidoId);

    const pedido = corridaAtiva?.pedidos?.find(p => p.id === pedidoId);
    if (pedido) {
      const agoraData = new Date();
      let tempos = {};
      try {
        const { data: pdb } = await supabase.from("pedidos")
          .select("criado_em, aceito_em, chegou_loja_em, saiu_estabelecimento_em, entregue_em")
          .eq("id", pedidoId).maybeSingle();
        if (pdb) tempos = temposDoPedido(pdb);
      } catch (e) { /* só deixa de mostrar os tempos até recarregar */ }
      setHistorico(prev => [...prev, {
        id: Date.now() + Math.random(),
        clienteNome: pedido.clienteNome, empresaNome: pedido.empresaNome,
        bairro: pedido.bairro, pagamento: pedido.pagamento, taxa: pedido.taxa,
        // 09/11/2026: levar as taxas extras junto, para o detalhamento "Entrega + deslocamento = total"
        // aparecer já na hora, sem precisar recarregar a tela.
        taxaChamado: Number(pedido.taxaChamado) || 0,
        taxaRetorno: Number(pedido.taxaRetorno) || 0,
        taxaDeslocamento: Number(pedido.taxaDeslocamento) || 0,
        valorPedido: pedido.valorPedido,
        status: "Entregue",
        data: agoraData.toLocaleDateString("pt-BR"), dataISO: dataLocalISO(agoraData),
        hora: agoraData.toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}),
        semana: segundaFeiraDaSemana(agoraData), mes: agoraData.getMonth() + 1, repasePago: false,
        horaAceite: horaCurta(pedido.aceitoEm),
        adicionadoCorrida: !!(pedido.aceitoEm && pedido.criadoEm && new Date(pedido.aceitoEm).getTime() < pedido.criadoEm),
        horaEntrega: horaCurta(agoraData.toISOString()),
        ...tempos,
        minutosEntrega: minutosEntre(
          pedido.aceitoEm && pedido.criadoEm && new Date(pedido.aceitoEm).getTime() > pedido.criadoEm ? pedido.aceitoEm : (pedido.criadoEm || pedido.aceitoEm),
          agoraData.toISOString()
        ),
      }]);
      // CORRIGIDO em 23/09/2026: antes chamava uma função (carregarRankingGeral)
      // que não existia no arquivo — não fazia nada e ainda gerava erro no
      // console. Agora atualiza a posição no Ranking na hora, localmente
      // (soma essa entrega e reordena), sem precisar de nova busca no banco.
      setRankingGeral(prev => {
        if (!prev || prev.length === 0) return prev;
        const jaEsta = prev.some(m => m.id === motoboyId);
        const atualizado = jaEsta
          ? prev.map(m => m.id === motoboyId ? { ...m, qtd: m.qtd + 1, ganhos: m.ganhos + (Number(pedido.taxa) || 0) } : m)
          : [...prev, { id: motoboyId, nome: motoboy?.nomeCompleto || "Você", qtd: 1, ganhos: Number(pedido.taxa) || 0 }];
        return atualizado.slice().sort((a, b) => b.qtd - a.qtd);
      });
    }
  }

  async function finalizarCorrida() {
    if (!corridaAtiva) return;
    // Cada pedido já foi gravado como "entregue" (no banco e no histórico
    // local) individualmente, assim que confirmado — ver
    // entregarItemIndividual logo acima. Aqui só falta o encerramento local:
    // some da tela e troca de aba.
    setCorridaAtiva(null);
    setAba("ganhos");
  }

  // Ampliado em 20/09/2026: busca o MÊS ATUAL inteiro (não só hoje) — pra
  // alimentar a aba "❌ Cancelados" com histórico organizado por dia. O
  // registro em si nunca é apagado do banco (fica disponível pra sempre no
  // Histórico do Admin, filtrando por mês); aqui só muda a janela padrão
  // exibida pro motoboy, que reseta visualmente todo mês, sem perder nada.
  async function carregarCanceladosMes(idMotoboy) {
    const agora = new Date();
    const inicioMes = new Date(agora.getFullYear(), agora.getMonth(), 1, 0, 0, 0);
    const { data, error } = await supabase
      .from("pedidos")
      .select("id, cliente_nome, rua, numero, bairro, motivo_cancelamento, cancelado_em, cancelado_por_motoboy, empresario_id")
      .eq("motoboy_id", idMotoboy)
      .eq("status", "cancelado")
      .not("cancelado_em", "is", null)
      .gte("cancelado_em", inicioMes.toISOString())
      .order("cancelado_em", { ascending: false });
    if (error) { console.error("Erro ao buscar cancelados do mês:", error); return; }
    if (!data || data.length === 0) { setCanceladosMes([]); return; }

    const idsEmpresarios = [...new Set(data.map(p => p.empresario_id).filter(Boolean))];
    let mapaEmpresarios = {};
    if (idsEmpresarios.length > 0) {
      const { data: empsDB } = await supabase.from("empresarios").select("id, nome").in("id", idsEmpresarios);
      (empsDB || []).forEach(e => { mapaEmpresarios[e.id] = e.nome; });
    }

    setCanceladosMes(data.map(p => ({
      id: p.id,
      clienteNome: p.cliente_nome,
      endereco: `${p.rua}, ${p.numero} — ${p.bairro}`,
      estabelecimentoNome: mapaEmpresarios[p.empresario_id] || "Estabelecimento",
      motivo: p.motivo_cancelamento || "Não informado",
      canceladoPorMotoboy: p.cancelado_por_motoboy || false,
      canceladoEm: p.cancelado_em,
      diaChave: dataLocalISO(new Date(p.cancelado_em)),
      diaLabel: new Date(p.cancelado_em).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }),
      horario: new Date(p.cancelado_em).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
    })));
  }

  // Toca o alarme por 4 segundos seguidos (4 toques, 1 por segundo) — o
  // motoboy pode parar antes clicando em "Parar som", mas se aparecer OUTRO
  // cancelamento depois, o alarme volta a tocar do zero, novo alerta.
  function tocarAlarmeCancelamento() {
    if (alarmeCancelamentoRef.current) clearInterval(alarmeCancelamentoRef.current);
    let toques = 0;
    tocarSomEscolhido(tipoSom);
    toques++;
    alarmeCancelamentoRef.current = setInterval(() => {
      if (toques >= 4) { clearInterval(alarmeCancelamentoRef.current); alarmeCancelamentoRef.current = null; return; }
      tocarSomEscolhido(tipoSom);
      toques++;
    }, 1000);
  }
  function pararAlarmeCancelamento() {
    if (alarmeCancelamentoRef.current) { clearInterval(alarmeCancelamentoRef.current); alarmeCancelamentoRef.current = null; }
    setAvisoCorridaCancelada(null);
  }

  // 12/11/2026: quando o motoboy cancela, o pedido VOLTA PRA FILA sozinho (status "aguardando")
  // e os outros motoboys são chamados na hora. Antes ele ficava "cancelado" e o estabelecimento
  // só descobria quando olhava a tela, o que atrasava muito a entrega. A função do banco
  // (motoboy_cancela_pedido) decide: se o motoboy ainda não saiu com o pedido, volta pra fila;
  // se já saiu com o pedido na mão, fica cancelado (o estabelecimento é avisado pra ligar).
  // Também registra o cancelamento (quem, quando, fase e motivo) pra você acompanhar no Admin.
  async function devolverPedidoParaFila(p, motivo) {
    const { data: resultado, error } = await supabase.rpc("motoboy_cancela_pedido", { p_pedido_id: p.id, p_motivo: motivo });
    if (error) { console.error("Erro ao cancelar pedido:", error); return false; }
    if (resultado === "voltou_fila") {
      fetch("/api/notificar-motoboys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titulo: "🏍️ Novo Pedido MotoFast!",
          corpo: `Entrega em ${p.bairro || ""} — R$${p.taxa}`,
          pedidoId: p.id,
        }),
      }).catch(e => console.log("Erro ao notificar motoboys após cancelamento:", e));
    }
    return true;
  }

  async function cancelarPedidoIndividual(pedidoId, motivo) {
    const pedido = corridaAtiva?.pedidos?.find(p => p.id === pedidoId) || { id: pedidoId };
    const ok = await devolverPedidoParaFila(pedido, motivo);
    if (!ok) { alert("Não foi possível cancelar agora. Tente de novo em alguns segundos."); return; }
    setCorridaAtiva(prev => {
      if (!prev) return prev;
      const restantes = prev.pedidos.filter(p => p.id !== pedidoId);
      // Se não sobrou nenhum pedido pra entregar nessa corrida, encerra ela
      // (sem marcar nada como entregue, já que os outros já foram marcados
      // entregues individualmente antes de chegar aqui, se for o caso).
      return restantes.length === 0 ? null : { ...prev, pedidos: restantes };
    });
  }

  async function cancelarCorrida(motivo) {
    if (corridaAtiva) {
      for (const p of corridaAtiva.pedidos) {
        await devolverPedidoParaFila(p, motivo);
      }
    }
    setCorridaAtiva(null);
    setOnline(false);
    if (motoboyId) {
      await supabase.from("motoboys").update({online: false}).eq("id", motoboyId);
    }
    setAba("home");
  }

  const _agora = new Date();
  const _segundaAtual = segundaFeiraDaSemana(_agora);
  const saldoSemana = historico.filter(e=>e.status==="Entregue"&&e.semana===_segundaAtual&&!e.repasePago).reduce((s,e)=>s+(Number(e.taxa)||0),0).toFixed(2);

  const ABAS = [
    {id:"home",   label:"🏠 Início"},
    {id:"turnos", label:"🗓️ Turnos", badge:turnosAbertos},
    {id:"corrida",label:"🏍️ Corrida", badge:corridaAtiva?1:0},
    {id:"cancelados", label:"❌ Cancelados", badge:naoVistosCancelados},
    {id:"ganhos", label:"💰 Ganhos"},
  ];

  if (carregando) {
    return (
      <div style={{minHeight:"100vh",background:"#0a0f1a",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"'Inter','Segoe UI',sans-serif"}}>
        <div style={{textAlign:"center"}}>
          <div style={{fontSize:48,marginBottom:16}}>⚡</div>
          <div style={{color:"#34d399",fontWeight:700,fontSize:18}}>Carregando...</div>
        </div>
      </div>
    );
  }

  return (
    <div style={{minHeight:"100vh",background:"#0a0f1a",fontFamily:"'Inter','Segoe UI',sans-serif",color:"#f9fafb"}}>
      <div style={{background:"#111827",borderBottom:"1px solid #1f2937",padding:"0 20px",position:"sticky",top:0,zIndex:100}}>
        {/* 28/11/2026: cabeçalho em duas partes — logo + Online + Sair em cima, abas embaixo quebrando em 2 linhas (Início, Turnos, Corrida / Cancelados, Ganhos), pra nenhuma aba ficar cortada no celular. */}
        <div style={{maxWidth:600,margin:"0 auto",display:"flex",flexWrap:"wrap",alignItems:"center",gap:0}}>
          <div style={{padding:"12px 16px 12px 0",marginRight:"auto",flexShrink:0}}>
            <div style={{color:"#34d399",fontWeight:900,fontSize:16,letterSpacing:-0.5}}>⚡ MotoFast</div>
            <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1}}>{(motoboy?.nomeCompleto || "MotoFast").split(" ")[0]}</div>
          </div>
          <nav style={{display:"flex",flexWrap:"wrap",flex:"1 1 100%",order:2}}>
            {ABAS.map(a=>(
              <button key={a.id} onClick={()=>setAba(a.id)} style={{background:aba===a.id?"#0d3d2e":"transparent",color:aba===a.id?"#34d399":"#6b7280",border:"none",borderBottom:aba===a.id?"2px solid #34d399":"2px solid transparent",padding:"13px 8px",cursor:"pointer",fontSize:13,fontWeight:700,whiteSpace:"nowrap",position:"relative",flex:"1 1 30%",textAlign:"center"}}>
                {a.label}
                {a.badge>0 && <span style={{background:"#ef4444",color:"#fff",borderRadius:"50%",fontSize:10,fontWeight:800,padding:"1px 5px",marginLeft:4}}>{a.badge}</span>}
              </button>
            ))}
          </nav>
          <button onClick={async()=>{
            const novoStatus = !online;
            if (novoStatus && (motoboy?.bloqueado || motoboy?.banido)) {
              alert("Sua conta está bloqueada. Fale com o suporte do MotoFast.");
              return;
            }
            setOnline(novoStatus);
            if (motoboyId) {
              await supabase.from("motoboys").update({online: novoStatus}).eq("id", motoboyId);
            }
          }} style={{order:1,flexShrink:0,margin:"0 0 0 8px",padding:"6px 14px",borderRadius:20,cursor:"pointer",fontWeight:700,fontSize:12,border:"none",background:online?"#0d3d2e":"#1f2937",color:online?"#34d399":"#6b7280",transition:"all 0.2s"}}>
            {online?"🟢 Online":"⚫ Offline"}
          </button>
          {/* Ajustado em 06/10/2026: antes o "Sair" só encerrava a sessão e a conta
              continuava online:true no banco — seguia contando como disponível
              pro turno fixo/prioridade e pro push de corrida nova mesmo sem
              ninguém logado. Agora grava offline ANTES do signOut (depois dele
              a sessão não tem mais permissão de gravar). Se a gravação falhar,
              sai do mesmo jeito. */}
          <button onClick={async()=>{
            if (motoboyId) {
              try {
                const { error } = await supabase.from("motoboys").update({ online: false }).eq("id", motoboyId);
                if (error) console.log("Erro ao marcar offline ao sair (sai mesmo assim):", error);
              } catch (e) {
                console.log("Erro ao marcar offline ao sair (sai mesmo assim):", e);
              }
            }
            await supabase.auth.signOut(); window.location.href = "/";
          }}
            style={{order:1,flexShrink:0,margin:"0 0 0 8px",background:"transparent",border:"1px solid #374151",color:"#9ca3af",padding:"6px 10px",borderRadius:8,cursor:"pointer",fontSize:11,fontWeight:700}}>
            🚪 Sair
          </button>
        </div>
      </div>

      <AvisoFechamento motoboyId={motoboyId}/>

      <div style={{maxWidth:600,margin:"0 auto",padding:"20px 16px"}}>

        {aba==="home" && (
          <div>
            {turnosAbertos > 0 && (
              <div onClick={()=>setAba("turnos")} style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:12,padding:"12px 16px",marginBottom:14,cursor:"pointer"}}>
                <div style={{color:"#34d399",fontWeight:800,fontSize:14}}>🗓️ Turno com garantia aberto!</div>
                <div style={{color:"#d1d5db",fontSize:12,marginTop:2}}>Há {turnosAbertos} turno{turnosAbertos>1?"s":""} com vaga. Reserve e ganhe no mínimo o valor da garantia. Toque para ver.</div>
              </div>
            )}
            {/* Caso 1: ainda não pediu permissão — o botão funciona normal,
                mostra o pedido nativo do navegador */}
            {permissaoNotificacao==="default" && (
              <Card style={{marginBottom:14,background:"#3d2a00",border:"2px solid #f59e0b"}}>
                <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
                  <div style={{fontSize:32}}>🔔</div>
                  <div style={{flex:1,minWidth:180}}>
                    <div style={{color:"#fbbf24",fontWeight:800,fontSize:15}}>Ative as notificações</div>
                    <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>Sem isso, você só recebe pedido com o app aberto na tela. Toque no botão abaixo e depois em "Permitir".</div>
                  </div>
                </div>
                <button onClick={ativarNotificacoesAgora} style={{marginTop:10,width:"100%",padding:"12px",borderRadius:10,background:"#f59e0b",border:"none",color:"#000",fontWeight:900,fontSize:15,cursor:"pointer"}}>
                  🔔 Ativar Notificações Agora
                </button>
              </Card>
            )}

            {/* Caso 2: JÁ FOI NEGADA — adicionado em 28/08/2026. Uma vez que o
                Android nega, o navegador NUNCA mais mostra o pedido de
                permissão sozinho, então o botão acima clicaria sem fazer
                nada (aparência de "travado"). A única saída é o próprio
                motoboy liberar manualmente nas configurações do site. */}
            {permissaoNotificacao==="denied" && (
              <Card style={{marginBottom:14,background:"#3d1010",border:"2px solid #ef4444"}}>
                <div style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap",marginBottom:10}}>
                  <div style={{fontSize:32}}>🔕</div>
                  <div style={{flex:1,minWidth:180}}>
                    <div style={{color:"#f87171",fontWeight:800,fontSize:15}}>Notificações BLOQUEADAS no seu celular</div>
                    <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>Você só recebe pedido com o app aberto na tela — sem isso, perde corrida quando sai do app. Precisa liberar manualmente, o botão sozinho não resolve mais.</div>
                  </div>
                </div>
                <div style={{background:"#111827",borderRadius:8,padding:"12px 14px",fontSize:12,color:"#d1d5db",lineHeight:1.7}}>
                  <strong style={{color:"#fbbf24"}}>Como liberar no Android (Chrome):</strong>
                  <ol style={{margin:"6px 0 0 18px",padding:0}}>
                    <li>Toque nos <strong>3 pontinhos</strong> no canto superior direito do navegador</li>
                    <li>Toque em <strong>"Configurações do site"</strong> (ou no cadeado/ícone ao lado do endereço)</li>
                    <li>Toque em <strong>"Notificações"</strong></li>
                    <li>Mude de "Bloqueado" para <strong>"Permitir"</strong></li>
                    <li>Feche e abra o app de novo</li>
                  </ol>
                </div>
              </Card>
            )}

            <Card style={{marginBottom:14,background:online?"#0d2a1e":"#1a1a1a",border:online?"1px solid #34d399":"1px solid #374151"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <div>
                  <div style={{color:online?"#34d399":"#6b7280",fontWeight:800,fontSize:18}}>
                    {online?"🟢 Você está Online":"⚫ Você está Offline"}
                  </div>
                  <div style={{color:"#6b7280",fontSize:13,marginTop:4}}>
                    {online?"Aguardando pedidos... fique de olho no som!":"Ative o modo online para receber pedidos"}
                  </div>
                </div>
                <button onClick={async()=>{
                  const novoStatus = !online;
                  if (novoStatus && (motoboy?.bloqueado || motoboy?.banido)) {
                    alert("Sua conta está bloqueada. Fale com o suporte do MotoFast.");
                    return;
                  }
                  setOnline(novoStatus);
                  if (motoboyId) {
                    await supabase.from("motoboys").update({online: novoStatus}).eq("id", motoboyId);
                  }
                }} style={{padding:"10px 18px",borderRadius:10,cursor:"pointer",fontWeight:800,fontSize:14,border:"none",background:online?"#ef4444":"#10b981",color:"#fff"}}>
                  {online?"Sair":"Entrar"}
                </button>
              </div>
              {online && (
                <div style={{marginTop:12,background:"#111827",borderRadius:8,padding:"10px 14px"}}>
                  <div style={{color:"#9ca3af",fontSize:12}}>🔔 O som vai tocar quando chegar um pedido. Você terá <strong style={{color:"#fbbf24"}}>30 segundos</strong> para aceitar.</div>
                </div>
              )}
            </Card>

            <AvisoOfflineTurno motoboyId={motoboyId} online={online}/>

            <div style={{display:"flex",gap:10,marginBottom:14}}>
              <div style={{background:"#0f172a",border:"1px solid #1e293b",borderRadius:10,padding:"14px 16px",flex:1,textAlign:"center"}}>
                <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:4}}>A receber terça</div>
                <div style={{color:"#fbbf24",fontWeight:900,fontSize:24}}>R${milhar(saldoSemana)}</div>
              </div>
              <div style={{background:"#0f172a",border:"1px solid #1e293b",borderRadius:10,padding:"14px 16px",flex:1,textAlign:"center"}}>
                <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:4}}>Entregas hoje</div>
                <div style={{color:"#60a5fa",fontWeight:900,fontSize:24}}>
                  {milharInt(historico.filter(e=>e.data===new Date().toLocaleDateString("pt-BR")&&e.status==="Entregue").length)}
                </div>
              </div>
              <div style={{background:"#0f172a",border:"1px solid #1e293b",borderRadius:10,padding:"14px 16px",flex:1,textAlign:"center"}}>
                <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:4}}>Ranking</div>
                <div style={{color:"#f59e0b",fontWeight:900,fontSize:24}}>
                  {(()=>{
                    if (!rankingGeral || rankingGeral.length === 0) return "🏆 —";
                    const pos = rankingGeral.findIndex(m=>m.id===motoboyId)+1;
                    if (pos===0) return "🏆 —";
                    return pos===1?"🥇 1º":pos===2?"🥈 2º":pos===3?"🥉 3º":`#${pos}º`;
                  })()}
                </div>
              </div>
            </div>

            {corridaAtiva && (
              <Card style={{marginBottom:14,border:"1px solid #34d399",background:"#0a1f14"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <div>
                    <div style={{color:"#34d399",fontWeight:800,fontSize:15}}>🏍️ Corrida em andamento</div>
                    <div style={{color:"#6b7280",fontSize:13}}>{corridaAtiva.pedidos.length} pedido{corridaAtiva.pedidos.length!==1?"s":""}</div>
                  </div>
                  <Btn small cor="verde" onClick={()=>setAba("corrida")}>Ver corrida →</Btn>
                </div>
              </Card>
            )}


            {online && !corridaAtiva && (
              <Card style={{background:"#0f172a",border:"1px solid #1f2937"}}>
                <div style={{color:"#9ca3af",fontSize:12,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:12}}>📌 Lembretes</div>
                <div style={{display:"flex",flexDirection:"column",gap:10}}>
                  {[
                    {icon:"🔔",text:"Deixe o som do celular no máximo"},
                    {icon:"🗺️",text:"Ao aceitar, o Google Maps abre automático"},
                    {icon:"💵",text:"Dinheiro recebido? Retorne ao estabelecimento"},
                    {icon:"✅",text:"Clique em 'Entregue' após cada entrega"},
                    {icon:"🕐",text:`Suporte: ${SUPORTE_HORARIO}`},
                  ].map((d,i)=>(
                    <div key={i} style={{display:"flex",alignItems:"center",gap:10}}>
                      <span style={{fontSize:18}}>{d.icon}</span>
                      <span style={{color:"#d1d5db",fontSize:13}}>{d.text}</span>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        )}

        {aba==="corrida" && corridaAtiva && gpsNegado && (
          <div style={{background:"#3d2a00",border:"1px solid #f59e0b",borderRadius:10,padding:"10px 14px",marginBottom:12}}>
            <div style={{color:"#fbbf24",fontSize:13,fontWeight:800}}>📍 Localização bloqueada</div>
            <div style={{color:"#d1d5db",fontSize:12,marginTop:3,lineHeight:1.5}}>
              O estabelecimento e a MotoFast não conseguem acompanhar sua entrega. Libere a localização nas configurações do navegador (ou do app) para este site e toque no botão abaixo.
            </div>
            <button onClick={()=>{ setGpsNegado(false); setGpsTentar(n=>n+1); }}
              style={{marginTop:8,background:"#f59e0b",color:"#000",border:"none",borderRadius:8,padding:"8px 14px",fontSize:13,fontWeight:800,cursor:"pointer"}}>
              Tentar de novo
            </button>
          </div>
        )}
        {aba==="corrida" && (
          corridaAtiva
            ? <CorridaAtiva corrida={corridaAtiva} onEntregar={finalizarCorrida} onEntregarItem={entregarItemIndividual} onCancelar={cancelarCorrida} onCancelarItem={cancelarPedidoIndividual}/>
            : <Card style={{textAlign:"center",padding:40}}>
                <div style={{fontSize:48,marginBottom:12}}>🏍️</div>
                <div style={{color:"#6b7280",fontSize:15}}>Nenhuma corrida ativa</div>
                <div style={{color:"#4b5563",fontSize:13,marginTop:6}}>Fique online para receber pedidos</div>
                <div style={{marginTop:16}}><Btn onClick={()=>setAba("home")}>Ir para Início</Btn></div>
              </Card>
        )}

        {aba==="cancelados" && (()=>{
          // Agrupa por dia (mais recente primeiro), cada dia com sua própria
          // contagem separada: quantos foram cancelados pelo estabelecimento
          // e quantos pelo próprio motoboy.
          const porDia = {};
          canceladosMes.forEach(c=>{
            if (!porDia[c.diaChave]) porDia[c.diaChave] = { label: c.diaLabel, itens: [] };
            porDia[c.diaChave].itens.push(c);
          });
          const diasOrdenados = Object.entries(porDia).sort((a,b)=>b[0].localeCompare(a[0]));
          const nomeMesAtual = new Date().toLocaleDateString("pt-BR",{month:"long",year:"numeric"});

          return (
            <div>
              <div style={{color:"#f87171",fontWeight:800,fontSize:20,marginBottom:6}}>❌ Cancelados — {nomeMesAtual}</div>
              <div style={{color:"#6b7280",fontSize:13,marginBottom:16}}>Corridas que você tinha aceitado e foram canceladas nesse mês — pra você entender o motivo, mesmo se não viu o aviso na hora. Todo mês recomeça do zero aqui, mas nada se perde (fica registrado pra sempre).</div>
              {diasOrdenados.length === 0 ? (
                <Card style={{textAlign:"center",padding:40}}>
                  <div style={{fontSize:48,marginBottom:12}}>✅</div>
                  <div style={{color:"#6b7280",fontSize:15}}>Nenhum cancelamento esse mês</div>
                </Card>
              ) : diasOrdenados.map(([diaChave, {label, itens}])=>{
                const porEstab = itens.filter(i=>!i.canceladoPorMotoboy).length;
                const porMim = itens.filter(i=>i.canceladoPorMotoboy).length;
                return (
                  <div key={diaChave} style={{marginBottom:20}}>
                    <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:8,flexWrap:"wrap"}}>
                      <div style={{color:"#f9fafb",fontWeight:800,fontSize:15}}>📅 {label}</div>
                      <Tag label={`${itens.length} no total`} cor="#9ca3af"/>
                      {porEstab>0 && <Tag label={`${porEstab} pelo estabelecimento`} cor="#f87171"/>}
                      {porMim>0 && <Tag label={`${porMim} por você`} cor="#fbbf24"/>}
                    </div>
                    {itens.map(c=>(
                      <Card key={c.id} style={{marginBottom:10,borderLeft:"3px solid #ef4444"}}>
                        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,flexWrap:"wrap"}}>
                          <div style={{color:"#f9fafb",fontWeight:700,fontSize:15}}>{c.clienteNome}</div>
                          <div style={{color:"#6b7280",fontSize:12}}>{c.horario}</div>
                        </div>
                        <div style={{color:"#9ca3af",fontSize:13,marginTop:3}}>📍 {c.endereco}</div>
                        <div style={{color:"#60a5fa",fontSize:13,marginTop:3}}>🏪 {c.estabelecimentoNome}</div>
                        <div style={{background:"#3d1010",borderRadius:8,padding:"8px 12px",marginTop:8}}>
                          <div style={{color:"#f87171",fontSize:12,fontWeight:700}}>
                            {c.canceladoPorMotoboy ? "Cancelado por você" : "Cancelado pelo estabelecimento"}
                          </div>
                          <div style={{color:"#fca5a5",fontSize:13,marginTop:2}}>{c.motivo}</div>
                        </div>
                      </Card>
                    ))}
                  </div>
                );
              })}
            </div>
          );
        })()}
        {aba==="turnos" && <TurnosMotoboy motoboyId={motoboyId}/>}
        {aba==="ganhos" && <Ganhos historico={historico} motoboyId={motoboyId} todosHistorico={historico} rankingGeral={rankingGeral} motoboy={motoboy}/>}
      </div>

      {/* 19/12/2026: botão "Excluir minha conta" (exigência da Google Play). Pedido vai pra aba Exclusões do Admin. */}
      <ExcluirConta tipo="motoboy" perfilId={motoboyId}/>


      {pedidoCancelado && (
        <div style={{position:"fixed",top:20,left:"50%",transform:"translateX(-50%)",zIndex:500,
          background:"#3d1010",border:"2px solid #ef4444",borderRadius:12,padding:"16px 24px",
          textAlign:"center",boxShadow:"0 4px 20px rgba(239,68,68,0.4)",minWidth:280}}>
          <div style={{fontSize:32,marginBottom:8}}>❌</div>
          <div style={{color:"#f87171",fontWeight:900,fontSize:16}}>Pedido cancelado</div>
          <div style={{color:"#9ca3af",fontSize:13,marginTop:4}}>O estabelecimento cancelou este pedido</div>
        </div>
      )}

      {pedidoPegoOutro && (
        <div style={{position:"fixed",top:20,left:"50%",transform:"translateX(-50%)",zIndex:500,
          background:"#1e293b",border:"2px solid #f59e0b",borderRadius:12,padding:"16px 24px",
          textAlign:"center",boxShadow:"0 4px 20px rgba(245,158,11,0.4)",minWidth:280}}>
          <div style={{fontSize:32,marginBottom:8}}>🏍️</div>
          <div style={{color:"#fbbf24",fontWeight:900,fontSize:16}}>Já pegaram essa corrida</div>
          <div style={{color:"#9ca3af",fontSize:13,marginTop:4}}>Outro motoboy aceitou primeiro — fica de olho no próximo pedido</div>
        </div>
      )}

      {avisoCorridaCancelada && (
        <div style={{position:"fixed",top:20,left:"50%",transform:"translateX(-50%)",zIndex:500,
          background:"#3d1010",border:"2px solid #ef4444",borderRadius:12,padding:"16px 24px",
          textAlign:"center",boxShadow:"0 4px 20px rgba(239,68,68,0.4)",minWidth:300}}>
          <div style={{fontSize:32,marginBottom:8}}>🚫</div>
          <div style={{color:"#f87171",fontWeight:900,fontSize:16}}>Entrega cancelada — não precisa mais ir</div>
          <div style={{color:"#f9fafb",fontSize:14,marginTop:4,fontWeight:700}}>{avisoCorridaCancelada.clienteNome}</div>
          <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>{avisoCorridaCancelada.motivo}</div>
          {avisoCorridaCancelada.recebe > 0 && (
            <div style={{color:"#34d399",fontSize:14,fontWeight:800,marginTop:6}}>💰 Você recebe R${milhar(Number(avisoCorridaCancelada.recebe))} por essa corrida</div>
          )}
          <button onClick={pararAlarmeCancelamento} style={{marginTop:10,padding:"7px 16px",borderRadius:8,background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",fontWeight:700,fontSize:12,cursor:"pointer"}}>
            🔇 Já vi, parar o som
          </button>
        </div>
      )}

      {avisoCorridaAtribuida && (
        <div style={{position:"fixed",top:20,left:"50%",transform:"translateX(-50%)",zIndex:500,
          background:"#0d3d2e",border:"2px solid #34d399",borderRadius:12,padding:"16px 24px",
          textAlign:"center",boxShadow:"0 4px 20px rgba(52,211,153,0.4)",minWidth:300}}>
          <div style={{fontSize:32,marginBottom:8}}>🏍️</div>
          <div style={{color:"#34d399",fontWeight:900,fontSize:16}}>Nova corrida atribuída pra você!</div>
          <div style={{color:"#f9fafb",fontSize:14,marginTop:4,fontWeight:700}}>{avisoCorridaAtribuida.clienteNome} — {avisoCorridaAtribuida.bairro}</div>
          <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>R${avisoCorridaAtribuida.taxa} · já está na sua lista de entregas</div>
        </div>
      )}

      <div style={{maxWidth:600,margin:"0 auto",padding:"0 16px 30px"}}>
        <a href={`https://wa.me/${SUPORTE_TEL}?text=Olá, sou motoboy no MotoFast e preciso de suporte`}
          target="_blank" rel="noreferrer"
          style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,background:"#0d3d2e",border:"1px solid #34d399",borderRadius:10,padding:"12px 20px",textDecoration:"none"}}>
          <span style={{fontSize:18}}>💬</span>
          <div>
            <div style={{color:"#34d399",fontWeight:700,fontSize:13}}>Suporte MotoFast</div>
            <div style={{color:"#6b7280",fontSize:11}}>{SUPORTE_HORARIO}</div>
          </div>
        </a>
      </div>

      {pedidoDisponivel && online && (!corridaAtiva || ehContaMonitoramento) && (
        <ModalPedidoDisponivel
          pedido={pedidoDisponivel}
          tipoSom={tipoSom}
          onAceitar={aceitar}
          onRecusar={recusar}
        />
      )}
    </div>
  );
}
