import { useState, useEffect } from "react";
import { supabase } from "./supabaseClient.js";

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

const SUPORTE_TEL = "5512991213656";
const BAIRROS = ["Perequê","Vila","Barra Velha","Itaquanduba","Água Branca","Zabumba","Sul","Centro","Armação","Curral"];
const MESES = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"];
const MENSALIDADE = 95;
const PG = { pix:{label:"Pix",icon:"💠",cor:"#34d399"}, dinheiro:{label:"Dinheiro",icon:"💵",cor:"#fbbf24"}, cartao:{label:"Cartão",icon:"💳",cor:"#60a5fa"} };

// Bairros com preço FIXO especial, independente da distância calculada por km —
// mesma lista do Empresario.jsx (ver comentário completo lá).
const BAIRROS_TAXA_FIXA_KM = {
  "pacuiba": {e: 30, m: 25},
  "siriuba": {e: 25, m: 20},
};

// Retorna a data no formato AAAA-MM-DD usando o horário LOCAL (Brasil), nunca UTC.
// IMPORTANTE: nunca usar date.toISOString().split("T")[0] para pegar "a data de hoje"
// ou "a data de um pedido" — toISOString() converte pra UTC e desloca a data em
// horários próximos da meia-noite (ex: pedido às 21h no Brasil vira dia seguinte em UTC).
// Adicionado em 18/10/2026: ajudantes de horário/duração pro detalhe das entregas
// de cada estabelecimento (mesma informação que o empresário vê no histórico dele).
function horaCurtaAdm(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d) ? null : d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}
function minutosEntreAdm(inicio, fim) {
  if (!inicio || !fim) return null;
  const diff = (new Date(fim).getTime() - new Date(inicio).getTime()) / 60000;
  return isNaN(diff) ? null : Math.max(0, Math.round(diff));
}
function duracaoAdm(min) {
  if (min == null || isNaN(min)) return "";
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r === 0 ? `${h}h` : `${h}h ${String(r).padStart(2, "0")}min`;
}

function dataLocalISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth()+1).padStart(2,"0");
  const d = String(date.getDate()).padStart(2,"0");
  return `${y}-${m}-${d}`;
}

// Normaliza texto pra comparação: remove acentos, deixa minúsculo, tira espaço extra.
// Usado na busca de estabelecimentos — sem isso, digitar "Jrs" (sem acento/maiúscula
// certinha) podia não encontrar "Jrs Burguers" dependendo de como foi cadastrado.
function normalizarTexto(str) {
  return (str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

// Retorna a data (AAAA-MM-DD) da segunda-feira que inicia a semana REAL (segunda a domingo)
// que contém a data informada. Usado pra agrupar "semana" de forma consistente com o
// calendário de verdade, sem depender de blocos fixos de 7 dias do mês (dia 1-7, 8-14...)
// que não alinham com segunda-feira na maioria dos meses.
function segundaFeiraDaSemana(date) {
  const d = new Date(date);
  const diaSemana = d.getDay(); // 0=domingo, 1=segunda, ..., 6=sábado
  const diff = diaSemana === 0 ? -6 : 1 - diaSemana;
  const segunda = new Date(d);
  segunda.setDate(d.getDate() + diff);
  return dataLocalISO(segunda);
}

// ─── NASCIMENTO / IDADE (cadastros) ──────────────────────────────────────────
// Lê a data de nascimento vinda do banco (AAAA-MM-DD) ou digitada (DD/MM/AAAA).
// Devolve { vazio, valido, texto, idade }:
//  - vazio: não tem nada preenchido
//  - valido: data real, ano >= 1900, não futura
//  - texto: data no formato DD/MM/AAAA (ou o texto original se for inválida)
//  - idade: idade em anos hoje (só se valido)
function lerNascimento(v) {
  const bruto = (v === null || v === undefined) ? "" : String(v).trim();
  if (!bruto) return { vazio:true, valido:false, texto:"", idade:null };
  let dia, mes, ano;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(bruto);
  if (m) { ano=+m[1]; mes=+m[2]; dia=+m[3]; }
  else {
    m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(bruto);
    if (m) { dia=+m[1]; mes=+m[2]; ano=+m[3]; }
  }
  if (!m) return { vazio:false, valido:false, texto:bruto, idade:null };
  const d = new Date(ano, mes-1, dia);
  const real = ano>=1900 && mes>=1 && mes<=12 && dia>=1 &&
    d.getFullYear()===ano && d.getMonth()===mes-1 && d.getDate()===dia;
  const hoje = new Date();
  const hA = hoje.getFullYear(), hM = hoje.getMonth()+1, hD = hoje.getDate();
  const futura = ano>hA || (ano===hA && (mes>hM || (mes===hM && dia>hD)));
  const texto = String(dia).padStart(2,"0")+"/"+String(mes).padStart(2,"0")+"/"+ano;
  if (!real || futura) return { vazio:false, valido:false, texto, idade:null };
  let idade = hA - ano;
  if (hM < mes || (hM === mes && hD < dia)) idade--;
  return { vazio:false, valido:true, texto, idade };
}

// Pode aprovar? Só quem tem data válida e 18+ anos.
function nascimentoPermiteAprovar(v) {
  const n = lerNascimento(v);
  return n.valido && n.idade >= 18;
}

// Máscara pra digitar data: 15031995 -> 15/03/1995
function mascaraDataBR(v) {
  const n = (v || "").replace(/\D/g, "").slice(0, 8);
  if (n.length <= 2) return n;
  if (n.length <= 4) return n.slice(0,2) + "/" + n.slice(2);
  return n.slice(0,2) + "/" + n.slice(2,4) + "/" + n.slice(4);
}

// Pega o token de login do Admin pra provar ao servidor quem está chamando
async function tokenDoAdmin() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || "";
  } catch (e) { return ""; }
}

// Linha "Rótulo: valor" do card de cadastro pendente. Vazio -> NÃO INFORMADO em vermelho.
function CampoCadastro({ rotulo, valor, largura }) {
  const vazio = valor === null || valor === undefined || String(valor).trim() === "";
  return (
    <div style={{flex: largura ? "1 1 "+largura : "1 1 220px", minWidth:0}}>
      <div style={{color:"#6b7280",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:0.5}}>{rotulo}</div>
      {vazio
        ? <div style={{color:"#ef4444",fontSize:13,fontWeight:800}}>NÃO INFORMADO</div>
        : <div style={{color:"#e5e7eb",fontSize:13,wordBreak:"break-word"}}>{valor}</div>}
    </div>
  );
}

// ─── ATOMS ────────────────────────────────────────────────────────────────────
function Card({ children, style={} }) {
  return <div style={{background:"#111827",border:"1px solid #1f2937",borderRadius:12,padding:"18px 22px",...style}}>{children}</div>;
}
function Inp({ label, value, onChange, placeholder="", type="text", hint }) {
  return (
    <div style={{marginBottom:10}}>
      {label && <div style={{color:"#9ca3af",fontSize:12,marginBottom:4,fontWeight:600}}>{label}</div>}
      <input type={type} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder}
        style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",width:"100%",fontSize:14,outline:"none",boxSizing:"border-box"}}/>
      {hint && <div style={{color:"#4b5563",fontSize:11,marginTop:3}}>{hint}</div>}
    </div>
  );
}
function SelInput({ label, value, onChange, children }) {
  return (
    <div style={{marginBottom:10}}>
      {label && <div style={{color:"#9ca3af",fontSize:12,marginBottom:4,fontWeight:600}}>{label}</div>}
      <select value={value} onChange={e=>onChange(e.target.value)}
        style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",width:"100%",fontSize:14}}>{children}</select>
    </div>
  );
}
function Btn({ children, onClick, cor="verde", small, full, disabled }) {
  const cores = {verde:{bg:"#10b981",c:"#fff"},perigo:{bg:"#ef4444",c:"#fff"},cinza:{bg:"#1f2937",c:"#d1d5db"},amarelo:{bg:"#f59e0b",c:"#000"},azul:{bg:"#3b82f6",c:"#fff"},roxo:{bg:"#7c3aed",c:"#fff"}};
  const c = cores[cor] || cores.verde;
  return (
    <button onClick={onClick} disabled={disabled}
      style={{background:c.bg,color:c.c,border:"none",borderRadius:8,padding:small?"5px 12px":"10px 18px",fontSize:small?12:14,fontWeight:700,cursor:disabled?"not-allowed":"pointer",opacity:disabled?0.4:1,width:full?"100%":"auto"}}>
      {children}
    </button>
  );
}
function Stat({ label, value, sub, cor="#34d399", icon="" }) {
  return (
    <div style={{background:"#0f172a",border:"1px solid #1e293b",borderRadius:10,padding:"14px 18px",flex:1,minWidth:110}}>
      <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:5}}>{icon} {label}</div>
      <div style={{color:cor,fontSize:22,fontWeight:800,lineHeight:1}}>{value}</div>
      {sub && <div style={{color:"#6b7280",fontSize:11,marginTop:3}}>{sub}</div>}
    </div>
  );
}
function Tag({ label, cor="#34d399" }) {
  return <span style={{background:cor+"22",color:cor,padding:"2px 9px",borderRadius:12,fontSize:11,fontWeight:700,border:`1px solid ${cor}44`}}>{label}</span>;
}
function Bar({ val, max, cor="#34d399" }) {
  return (
    <div style={{background:"#1f2937",borderRadius:4,height:6,marginTop:5}}>
      <div style={{background:cor,borderRadius:4,height:6,width:`${Math.min(100,Math.round((val/Math.max(max,1))*100))}%`}}/>
    </div>
  );
}
function Overlay({ children, onClose, maxW=540, borderColor="#1f2937" }) {
  return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.88)",zIndex:300,display:"flex",alignItems:"center",justifyContent:"center",padding:14}}>
      <div style={{background:"#111827",border:`1px solid ${borderColor}`,borderRadius:16,width:"100%",maxWidth:maxW,maxHeight:"94vh",overflow:"auto",padding:24}}>
        {children}
      </div>
    </div>
  );
}
function OvHeader({ titulo, sub, onClose }) {
  return (
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:16}}>
      <div>
        <div style={{color:"#f9fafb",fontWeight:800,fontSize:18}}>{titulo}</div>
        {sub && <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>{sub}</div>}
      </div>
      <Btn small cor="cinza" onClick={onClose}>✕ Fechar</Btn>
    </div>
  );
}
function Divider() { return <div style={{height:1,background:"#1f2937",margin:"12px 0"}}/>; }
// ─── Taxas do chamado (retorno e deslocamento) — adicionado em 04/11/2026 ──────
// Valores que o Alessandro edita a qualquer hora. "Modo chuva" troca o deslocamento
// pelo valor de chuva em todos os chamados NOVOS (os já criados não mudam).
function ConfigTaxasCard() {
  const [cfg, setCfg] = useState(null);
  const [form, setForm] = useState({ retorno:"", desloc:"", chuva:"" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const num = (v) => parseFloat(String(v).replace(",", "."));
  const fmt = (v) => String(Number(v)).replace(".", ",");
  useEffect(()=>{ (async()=>{
    const { data, error } = await supabase.from("config_taxas").select("*").eq("id",1).maybeSingle();
    if (error || !data) { setMsg("Não foi possível carregar as taxas (a tabela config_taxas existe?)."); return; }
    setCfg(data);
    setForm({ retorno: fmt(data.taxa_retorno), desloc: fmt(data.taxa_deslocamento), chuva: fmt(data.taxa_deslocamento_chuva) });
  })(); }, []);
  async function salvar(extra={}) {
    const r = num(form.retorno), d = num(form.desloc), c = num(form.chuva);
    if ([r,d,c].some(v => isNaN(v) || v < 0 || v > 50)) { setMsg("Use valores entre 0 e 50."); return; }
    setBusy(true); setMsg("");
    const { data, error } = await supabase.from("config_taxas")
      .update({ taxa_retorno:r, taxa_deslocamento:d, taxa_deslocamento_chuva:c, ...extra }).eq("id",1).select().maybeSingle();
    setBusy(false);
    if (error || !data) { setMsg("❌ Não salvou" + (error?.message ? ": " + error.message : ".")); return; }
    setCfg(data); setMsg("✅ Salvo. Vale para os próximos chamados.");
  }
  if (!cfg) return msg ? <Card style={{marginBottom:14}}><div style={{color:"#f87171",fontSize:13}}>{msg}</div></Card> : null;
  return (
    <Card style={{marginBottom:14,border:cfg.modo_chuva?"1px solid #60a5fa":undefined}}>
      <SectionTitle>🏍️ Taxas do chamado (valem para os próximos chamados)</SectionTitle>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:10}}>
        <Inp label="Retorno cartão/dinheiro (R$)" value={form.retorno} onChange={v=>setForm(f=>({...f,retorno:v}))}/>
        <Inp label="Deslocamento no dia normal (R$)" value={form.desloc} onChange={v=>setForm(f=>({...f,desloc:v}))}/>
        <Inp label="Deslocamento quando chover (R$) — troca o normal, não soma" value={form.chuva} onChange={v=>setForm(f=>({...f,chuva:v}))}/>
      </div>
      <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:6}}>
        <Btn onClick={()=>salvar()} disabled={busy}>{busy?"Salvando...":"💾 Salvar valores"}</Btn>
        <Btn cor={cfg.modo_chuva?"amarelo":"azul"} onClick={()=>salvar({modo_chuva:!cfg.modo_chuva})} disabled={busy}>
          {cfg.modo_chuva ? "☀️ Desligar modo chuva" : "🌧️ Ligar modo chuva"}
        </Btn>
      </div>
      <div style={{color:"#9ca3af",fontSize:12,marginTop:8}}>É só apertar o botão: ligando a chuva, o deslocamento passa de R${fmt(cfg.taxa_deslocamento)} para R${fmt(cfg.taxa_deslocamento_chuva)} (troca, não soma); desligando, volta ao normal. Vale só para os chamados novos.</div>
      <div style={{color:cfg.modo_chuva?"#93c5fd":"#6b7280",fontSize:12,marginTop:8}}>
        {cfg.modo_chuva ? "🌧️ MODO CHUVA LIGADO: deslocamento de R$"+fmt(cfg.taxa_deslocamento_chuva)+" por chamado." : "Deslocamento atual: R$"+fmt(cfg.taxa_deslocamento)+" por chamado."} Retorno: R${fmt(cfg.taxa_retorno)} (só cartão/dinheiro, 1 vez por chamado). Açaí da Hora não paga deslocamento.
      </div>
      {msg && <div style={{fontSize:12,marginTop:6,color:msg.startsWith("✅")?"#34d399":"#f87171"}}>{msg}</div>}
    </Card>
  );
}

function SectionTitle({ children }) { return <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>{children}</div>; }

// ─── DASHBOARD ────────────────────────────────────────────────────────────────
function Dashboard({ historico, motoboys, empresarios }) {
  const ent = historico.filter(e=>e.status==="Entregue");
  const agora = new Date();
  const mesAtual = agora.getMonth()+1;
  const anoAtual = agora.getFullYear();

  const [mesSelDash, setMesSelDash] = useState(`${anoAtual}-${String(mesAtual).padStart(2,"0")}`);
  const [anoSelStr, mesSelStr] = mesSelDash.split("-");
  const anoSel = parseInt(anoSelStr, 10);
  const mesSel = parseInt(mesSelStr, 10);
  const ehMesAtual = anoSel===anoAtual && mesSel===mesAtual;

  const mAtu = ent.filter(e=>e.mes===mesSel&&e.ano===anoSel);
  const lucroTotal = ent.reduce((s,e)=>s+e.lucro,0).toFixed(2);
  const lucroMes   = mAtu.reduce((s,e)=>s+e.lucro,0).toFixed(2);
  const taxasMes   = mAtu.reduce((s,e)=>s+e.taxaEmpresario,0).toFixed(2);
  const empAtivos  = empresarios.filter(e=>!e.planoGratis&&!e.bloqueado).length;
  const mensMes    = (empAtivos*MENSALIDADE*4).toFixed(2);
  const fatMes     = (parseFloat(taxasMes)+parseFloat(mensMes)).toFixed(2);
  const pagoMb     = mAtu.reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2);

  const ranking = motoboys.filter(m=>!m.banido).map(mb=>{
    const mine = mAtu.filter(e=>e.motoboyId===mb.id);
    return {...mb, qtd:mine.length, ganhos:mine.reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2)};
  }).sort((a,b)=>b.qtd-a.qtd);
  const maxQ = ranking[0]?.qtd || 1;

  const porMesMap = {};
  ent.forEach(e=>{
    const chave = `${e.ano}-${String(e.mes).padStart(2,"0")}`;
    if (!porMesMap[chave]) porMesMap[chave] = {ano:e.ano, mes:e.mes, qtd:0, lucro:0, pago:0};
    porMesMap[chave].qtd++;
    porMesMap[chave].lucro += e.lucro;
    porMesMap[chave].pago += e.taxaMotoboy;
  });
  const porMes = Object.entries(porMesMap)
    .sort((a,b)=>a[0].localeCompare(b[0]))
    .map(([chave,v])=>({
      chave,
      label: `${MESES[v.mes-1]}/${String(v.ano).slice(2)}`,
      qtd: v.qtd,
      lucro: v.lucro.toFixed(2),
      pago: v.pago.toFixed(2),
    }));
  const maxMes = Math.max(...porMes.map(p=>p.qtd), 1);
  const mesesDisponiveisDash = Array.from(new Set([
    `${anoAtual}-${String(mesAtual).padStart(2,"0")}`,
    ...Object.keys(porMesMap),
  ])).sort((a,b)=>b.localeCompare(a)).map(chave=>{
    const [a,m] = chave.split("-").map(Number);
    return { chave, label: `${MESES[m-1]}/${a}` };
  });

  const porEmp = empresarios.map(emp=>{
    const e = mAtu.filter(x=>x.empresarioId===emp.id);
    return {...emp, qtd:e.length, fat:e.reduce((s,x)=>s+x.taxaEmpresario,0).toFixed(2)};
  }).sort((a,b)=>b.qtd-a.qtd);
  const maxEmp = Math.max(...porEmp.map(p=>p.qtd), 1);
  const nomeMes = MESES[mesSel-1];

  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-end",flexWrap:"wrap",gap:10,marginBottom:20}}>
        <div>
          <div style={{color:"#34d399",fontWeight:800,fontSize:22}}>📊 Dashboard</div>
          <div style={{color:"#6b7280",fontSize:13}}>Visão geral — {nomeMes} {anoSel}{!ehMesAtual?" (mês selecionado)":""}</div>
        </div>
        <select value={mesSelDash} onChange={e=>setMesSelDash(e.target.value)}
          style={{background:ehMesAtual?"#1f2937":"#0d3d2e",border:ehMesAtual?"1px solid #374151":"1px solid #34d399",borderRadius:8,color:ehMesAtual?"#9ca3af":"#34d399",padding:"9px 14px",fontSize:13,fontWeight:700,outline:"none"}}>
          {mesesDisponiveisDash.map(m=>(
            <option key={m.chave} value={m.chave}>{m.label}{m.chave===`${anoAtual}-${String(mesAtual).padStart(2,"0")}`?" (atual)":""}</option>
          ))}
        </select>
      </div>
      <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:16}}>
        <Stat icon="✅" label={`Entregas em ${nomeMes}`} value={mAtu.length} sub={`${ent.length} total histórico`} cor="#34d399"/>
        <Stat icon="💰" label={`Faturado em ${nomeMes}`} value={`R$${fatMes}`} sub={`Taxas R$${taxasMes} + Mensalidades R$${mensMes}`} cor="#60a5fa"/>
        <Stat icon="🏍️" label="A pagar motoboys" value={`R$${pagoMb}`} sub={ehMesAtual?"a repassar na terça-feira":`referente a ${nomeMes}`} cor="#fbbf24"/>
        <Stat icon="💵" label={`Seu lucro em ${nomeMes}`} value={`R$${lucroMes}`} sub={`R$${lucroTotal} total acumulado`} cor="#a78bfa"/>
        <Stat icon="🟢" label="Motoboys online" value={motoboys.filter(m=>m.online&&!m.banido).length} sub={`de ${motoboys.filter(m=>!m.banido).length} ativos`} cor="#34d399"/>
        <Stat icon="🏪" label="Estabelecimentos" value={empresarios.filter(e=>!e.bloqueado).length} sub={`${empresarios.filter(e=>e.bloqueado).length} bloqueado(s)`} cor="#60a5fa"/>
      </div>
      <div style={{display:"flex",gap:14,flexWrap:"wrap"}}>
        <Card style={{flex:2,minWidth:240}}>
          <SectionTitle>Entregas por mês</SectionTitle>
          {porMes.length===0 && <div style={{color:"#4b5563",fontSize:13}}>Nenhuma entrega registrada ainda.</div>}
          {porMes.map(p=>(
            <div key={p.chave} style={{marginBottom:10}}>
              <div style={{display:"flex",justifyContent:"space-between",marginBottom:2,flexWrap:"wrap",gap:4}}>
                <span style={{color:"#d1d5db",fontSize:13,fontWeight:600}}>{p.label}</span>
                <span style={{color:"#34d399",fontSize:13,fontWeight:700}}>{p.qtd} entregas · <span style={{color:"#a78bfa"}}>R${p.lucro} lucro</span> · <span style={{color:"#fbbf24"}}>R${p.pago} pago motoboys</span></span>
              </div>
              <Bar val={p.qtd} max={maxMes}/>
            </div>
          ))}
        </Card>
        <Card style={{flex:2,minWidth:240}}>
          <SectionTitle>📦 Entregas por Estabelecimento — {nomeMes}</SectionTitle>
          {porEmp.filter(e=>e.qtd>0).length===0 && <div style={{color:"#4b5563",fontSize:13}}>Nenhuma entrega em {nomeMes}.</div>}
          {porEmp.filter(e=>e.qtd>0).map(emp=>(
            <div key={emp.id} style={{marginBottom:10}}>
              <div style={{display:"flex",justifyContent:"space-between",marginBottom:2}}>
                <span style={{color:"#d1d5db",fontSize:13,fontWeight:600}}>{emp.nome.split(" ").slice(0,2).join(" ")}</span>
                <span style={{color:"#60a5fa",fontSize:13,fontWeight:700}}>{emp.qtd} ent. · <span style={{color:"#34d399"}}>R${emp.fat}</span></span>
              </div>
              <Bar val={emp.qtd} max={maxEmp} cor="#60a5fa"/>
            </div>
          ))}
        </Card>
        <Card style={{flex:2,minWidth:240}}>
          <SectionTitle>🏆 Ranking Motoboys — {nomeMes}</SectionTitle>
          {ranking.filter(m=>m.qtd>0).length===0 && <div style={{color:"#4b5563",fontSize:13}}>Nenhuma entrega em {nomeMes}.</div>}
          {ranking.map((mb,i)=>(
            <div key={mb.id} style={{display:"flex",alignItems:"center",gap:10,marginBottom:14}}>
              <div style={{width:28,height:28,borderRadius:"50%",flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",fontWeight:800,fontSize:13,background:i===0?"#f59e0b":i===1?"#9ca3af":i===2?"#b45309":"#1f2937",color:i<3?"#000":"#6b7280"}}>{i+1}</div>
              <div style={{flex:1}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                  <span style={{color:"#f9fafb",fontSize:13,fontWeight:700}}>{mb.nomeCompleto}</span>
                  <span style={{color:"#60a5fa",fontSize:13,fontWeight:700}}>{mb.qtd}</span>
                </div>
                <Bar val={mb.qtd} max={maxQ} cor={i===0?"#f59e0b":"#34d399"}/>
                <div style={{display:"flex",justifyContent:"space-between",marginTop:2}}>
                  <span style={{color:"#6b7280",fontSize:11}}>R${mb.ganhos} ganhos</span>
                  <span style={{color:mb.online?"#34d399":"#4b5563",fontSize:11}}>{mb.online?"🟢":"⚫"}</span>
                </div>
              </div>
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}

// ─── REPASSE ──────────────────────────────────────────────────────────────────
function Repasse({ historico, setHistorico, motoboys, empresarios }) {
  const [semana, setSemana] = useState("atual");
  const [detalhe, setDetalhe] = useState(null);
  const [bonus, setBonus] = useState(null);
  const [bonusValor, setBonusValor] = useState("");
  const [bonusDesc, setBonusDesc] = useState("");

  const agora = new Date();

  function fmtDiaMes(iso) {
    const d = new Date(iso+"T12:00:00");
    return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}`;
  }
  const segundaAtualChave = segundaFeiraDaSemana(agora);
  function labelDaSemana(chaveSegunda) {
    const fimData = new Date(chaveSegunda+"T12:00:00");
    fimData.setDate(fimData.getDate()+6);
    return `Semana de ${fmtDiaMes(chaveSegunda)} a ${fmtDiaMes(dataLocalISO(fimData))}`;
  }

  function gerarSemanasDisponiveis(qtd=30) {
    const lista = [];
    let cursor = segundaAtualChave;
    for (let i=0; i<qtd; i++) {
      lista.push({chave:cursor, label:labelDaSemana(cursor)});
      const d = new Date(cursor+"T12:00:00");
      d.setDate(d.getDate()-7);
      cursor = dataLocalISO(d);
    }
    return lista;
  }
  const semanasDisponiveis = gerarSemanasDisponiveis();

  const semanaEspecifica = semana!=="atual" && semana!=="pendentes" ? semana : null;
  const semanaChaveAtiva = semanaEspecifica || segundaAtualChave;
  const sem = {
    s: semanaChaveAtiva,
    label: semana==="pendentes" ? "Pendências antigas — tudo que ainda não foi pago" : labelDaSemana(semanaChaveAtiva),
  };
  const fonte = historico.filter(e=>e.status==="Entregue"&&e.semana===sem.s&&(semana==="atual"?!e.repasePago:(semanaEspecifica?true:e.repasePago)));
  const fonteTodasSemana = historico.filter(e=>e.status==="Entregue"&&e.semana===sem.s);

  const labelPagarMb = semana==="atual"
    ? sem.label
    : semana==="pendentes"
      ? "Pendências antigas — tudo que ainda não foi pago"
      : `${sem.label} (consulta histórica)`;
  const fonteMb = historico.filter(e=>{
    if (e.status!=="Entregue") return false;
    if (semana==="atual") return e.semana===segundaAtualChave && !e.repasePago;
    if (semana==="pendentes") return e.semana<segundaAtualChave && !e.repasePago;
    return e.semana===semana;
  });

  function pagoNestaSemana(dataPagoISO) {
    if (!dataPagoISO) return false;
    return segundaFeiraDaSemana(new Date(dataPagoISO)) === sem.s;
  }

  const dadosMb = motoboys.filter(m=>!m.banido).map(mb=>{
    const ents = fonteMb.filter(e=>e.motoboyId===mb.id);
    const totalPendente = ents.filter(e=>!e.repasePago).reduce((s,e)=>s+e.taxaMotoboy,0);
    return {
      ...mb, ents, qtd:ents.length,
      total:+ents.reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2),
      totalPendente: +totalPendente.toFixed(2),
      totalmentePago: ents.length>0 && ents.every(e=>e.repasePago),
    };
  }).filter(m=>m.qtd>0).sort((a,b)=>b.total-a.total);

  const dadosEmp = empresarios.map(emp=>{
    const mensalidadePagaEstaSemana = pagoNestaSemana(emp.mensalidadePagaEm);
    const valorPlano = emp.planoPagamento==="mensal" ? MENSALIDADE*4 : MENSALIDADE;
    const mens = (!emp.planoGratis && !mensalidadePagaEstaSemana) ? valorPlano : 0;

    const entsHistoricoCompleto = historico.filter(e=>e.status==="Entregue"&&e.empresarioId===emp.id);
    let taxas, entsPendentes;
    if (emp.planoPagamentoMotoboy === "diario") {
      const hojeISORepasse = dataLocalISO();
      entsPendentes = entsHistoricoCompleto.filter(e => e.data !== hojeISORepasse && !emp.pagamentosDiarios?.[e.data] && !e.pagoComSaldo);
      taxas = entsPendentes.reduce((s,e)=>s+e.cobravelEmp,0);
    } else {
      const porSemanaRepasse = {};
      entsHistoricoCompleto.forEach(e=>{
        if (!porSemanaRepasse[e.semana]) porSemanaRepasse[e.semana] = 0;
        porSemanaRepasse[e.semana] += e.cobravelEmp;
      });
      const semanasComSaldo = new Set(Object.entries(porSemanaRepasse)
        .filter(([semana,total])=>Math.max(0,total-(emp.pagamentosSemanais?.[semana]||0))>0)
        .map(([semana])=>semana));
      entsPendentes = entsHistoricoCompleto.filter(e=>semanasComSaldo.has(e.semana));
      taxas = Object.entries(porSemanaRepasse).reduce((s,[semana,total])=>{
        const pago = emp.pagamentosSemanais?.[semana] || 0;
        return s + Math.max(0, total-pago);
      }, 0);
    }
    taxas = +taxas.toFixed(2);
    return {...emp, ents:entsPendentes, qtd:entsPendentes.length, taxas, mensalidade:mens, total:+(taxas+mens).toFixed(2)};
  }).filter(e=>e.qtd>0||e.mensalidade>0||!e.planoGratis);
  const dadosEmpPendentes = dadosEmp.filter(e=>e.total>0);
  const dadosEmpEmDia = dadosEmp.filter(e=>e.total===0&&(e.qtd>0||!e.planoGratis));

  const totalCobrar = dadosEmp.reduce((s,e)=>s+e.total,0).toFixed(2);
  const totalPagar  = dadosMb.reduce((s,m)=>s+m.total,0).toFixed(2);
  const lucro = fonteTodasSemana.reduce((s,e)=>s+e.lucro,0).toFixed(2);

  async function marcarPago(mbId) {
    const idsParaMarcar = fonteMb.filter(e=>e.motoboyId===mbId && !e.repasePago).map(e=>e.id);
    if (idsParaMarcar.length===0) return;
    const { error } = await supabase.from("pedidos").update({ repasse_pago: true }).in("id", idsParaMarcar);
    if (error) {
      alert("❌ Erro ao salvar no banco de dados: " + error.message + "\n\nO pagamento NÃO foi registrado. Tenta de novo.");
      return;
    }
    setHistorico(p=>p.map(e=>idsParaMarcar.includes(e.id)?{...e,repasePago:true}:e));
  }

  const mbDet = detalhe ? motoboys.find(m=>m.id===detalhe) : null;
  const entsDet = detalhe ? fonteMb.filter(e=>e.motoboyId===detalhe) : [];
  const totalDet = entsDet.reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2);

  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14,flexWrap:"wrap",gap:10}}>
        <div>
          <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>💰 Repasse Semanal</div>
          <div style={{color:"#6b7280",fontSize:13}}>Segunda cobrar empresários · Terça pagar motoboys</div>
        </div>
        <div style={{display:"flex",gap:6,alignItems:"center",flexWrap:"wrap"}}>
          <button onClick={()=>setSemana("atual")} style={{padding:"7px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,background:semana==="atual"?"#0d3d2e":"#1f2937",border:semana==="atual"?"1px solid #34d399":"1px solid #374151",color:semana==="atual"?"#34d399":"#6b7280"}}>
            Semana atual
          </button>
          <button onClick={()=>setSemana("pendentes")} style={{padding:"7px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,background:semana==="pendentes"?"#0d3d2e":"#1f2937",border:semana==="pendentes"?"1px solid #34d399":"1px solid #374151",color:semana==="pendentes"?"#34d399":"#6b7280"}}>
            ⏳ Pendências antigas
          </button>
          <select value={semanaEspecifica || ""} onChange={e=>setSemana(e.target.value || "atual")}
            style={{background:semanaEspecifica?"#0d3d2e":"#1f2937",border:semanaEspecifica?"1px solid #34d399":"1px solid #374151",borderRadius:8,color:semanaEspecifica?"#34d399":"#9ca3af",padding:"7px 12px",fontSize:13,fontWeight:700,outline:"none"}}>
            <option value="">📅 Consultar semana específica...</option>
            {semanasDisponiveis.map(s=>(
              <option key={s.chave} value={s.chave}>{s.label}{s.chave===segundaAtualChave?" (atual)":""}</option>
            ))}
          </select>
        </div>
      </div>
      <div style={{background:"#0f172a",borderRadius:10,padding:"11px 16px",marginBottom:14}}>
        <span style={{color:"#9ca3af",fontSize:12}}>📅 {sem.label}{semanaEspecifica?" — consulta histórica (mostra tudo, pago ou não)":""}</span>
      </div>
      <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:16}}>
        <Stat icon="📋" label="Cobrar empresários" value={`R$${totalCobrar}`} cor="#60a5fa"/>
        <Stat icon="🏍️" label="Pagar motoboys" value={`R$${totalPagar}`} cor="#fbbf24"/>
        <Stat icon="💵" label="Seu lucro semana" value={`R$${lucro}`} cor="#34d399"/>
        <Stat icon="📦" label="Total entregas" value={fonteTodasSemana.length} cor="#9ca3af"/>
      </div>
      {dadosMb.length===0&&dadosEmp.length===0 && (
        <Card style={{textAlign:"center",padding:30}}>
          <div style={{color:"#4b5563",fontSize:14}}>Nenhuma entrega nesta semana ainda.</div>
        </Card>
      )}
      <div style={{display:"flex",gap:14,flexWrap:"wrap"}}>
        <div style={{flex:1,minWidth:300}}>
          <div style={{color:"#fbbf24",fontWeight:800,fontSize:14,marginBottom:4}}>🏍️ Pagar aos Motoboys</div>
          <div style={{color:"#6b7280",fontSize:11,marginBottom:10}}>{labelPagarMb}</div>
          {dadosMb.length===0 && <Card><div style={{color:"#4b5563"}}>Nenhuma entrega pendente.</div></Card>}
          {dadosMb.map(mb=>(
            <Card key={mb.id} style={{marginBottom:10}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10}}>
                <div>
                  <div style={{color:"#f9fafb",fontWeight:800,fontSize:15}}>{mb.nomeCompleto}</div>
                  <div style={{color:"#6b7280",fontSize:12}}>PIX: {mb.pix}</div>
                  <div style={{color:"#9ca3af",fontSize:12}}>{mb.qtd} entrega{mb.qtd!==1?"s":""}</div>
                </div>
                <div style={{textAlign:"right"}}>
                  <div style={{color:"#6b7280",fontSize:11}}>{mb.totalmentePago ? "Total da semana" : "A pagar terça-feira"}</div>
                  <div style={{color:mb.totalmentePago?"#34d399":"#fbbf24",fontWeight:900,fontSize:26}}>R${mb.total}</div>
                </div>
              </div>
              <div style={{background:"#0f172a",borderRadius:8,padding:"8px 12px",marginBottom:10}}>
                {mb.ents.slice(0,4).map(e=>(
                  <div key={e.id} style={{display:"flex",justifyContent:"space-between",fontSize:12,marginBottom:3}}>
                    <span style={{color:"#9ca3af"}}>{e.data.split("-").reverse().join("/")} · {e.bairro}{e.repasePago?" ✅":""}</span>
                    <span style={{color:"#34d399",fontWeight:700}}>R${e.taxaMotoboy}</span>
                  </div>
                ))}
                {mb.ents.length>4 && <div style={{color:"#4b5563",fontSize:11}}>+{mb.ents.length-4} entregas</div>}
              </div>
              <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"}}>
                <Btn small cor="cinza" onClick={()=>setDetalhe(mb.id)}>📋 Extrato completo</Btn>
                {mb.totalmentePago
                  ? <Tag label="✅ Já pago" cor="#34d399"/>
                  : <Btn small cor="amarelo" onClick={()=>marcarPago(mb.id)}>✅ Paguei R${mb.totalPendente}</Btn>}
                <Btn small cor="roxo" onClick={()=>{setBonus(mb.id);setBonusValor("");setBonusDesc("");}}>🏆 Bônus</Btn>
              </div>
            </Card>
          ))}
        </div>
        <div style={{flex:1,minWidth:280}}>
          <div style={{color:"#60a5fa",fontWeight:800,fontSize:14,marginBottom:10}}>📋 Cobrar dos Empresários</div>
          {dadosEmpPendentes.length===0 && dadosEmpEmDia.length===0 && <Card><div style={{color:"#4b5563"}}>Nenhum a cobrar.</div></Card>}

          {dadosEmpPendentes.filter(e=>e.planoPagamentoMotoboy==="diario").length>0 && (
            <div style={{marginBottom:16}}>
              <div style={{color:"#fbbf24",fontWeight:700,fontSize:12,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>📅 Pagamento diário — cobrar agora</div>
              {dadosEmpPendentes.filter(e=>e.planoPagamentoMotoboy==="diario").map(emp=>(
                <Card key={emp.id} style={{marginBottom:10,border:"1px solid #f59e0b44"}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8}}>
                    <div>
                      <div style={{color:"#f9fafb",fontWeight:700,fontSize:14}}>{emp.nome}</div>
                      <div style={{color:"#6b7280",fontSize:12}}>📞 {emp.tel} · {emp.qtd} entrega{emp.qtd!==1?"s":""}</div>
                    </div>
                    <div style={{color:"#60a5fa",fontWeight:900,fontSize:22}}>R${emp.total}</div>
                  </div>
                  <div style={{background:"#0f172a",borderRadius:8,padding:"8px 12px"}}>
                    <div style={{display:"flex",justifyContent:"space-between",fontSize:12,marginBottom:3}}>
                      <span style={{color:"#9ca3af"}}>Taxas de entrega (dias não pagos)</span>
                      <span style={{color:"#60a5fa",fontWeight:700}}>R${emp.taxas}</span>
                    </div>
                    {emp.mensalidade>0 && (
                      <div style={{display:"flex",justifyContent:"space-between",fontSize:12}}>
                        <span style={{color:"#ef4444"}}>Mensalidade pendente</span>
                        <span style={{color:"#ef4444",fontWeight:700}}>R${emp.mensalidade}</span>
                      </div>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}

          {dadosEmpPendentes.filter(e=>e.planoPagamentoMotoboy==="semanal").length>0 && (
            <div style={{marginBottom:16}}>
              <div style={{color:"#60a5fa",fontWeight:700,fontSize:12,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>🗓️ Pagamento semanal — vence segunda</div>
              {dadosEmpPendentes.filter(e=>e.planoPagamentoMotoboy==="semanal").map(emp=>(
                <Card key={emp.id} style={{marginBottom:10,border:"1px solid #3b82f644"}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8}}>
                    <div>
                      <div style={{color:"#f9fafb",fontWeight:700,fontSize:14}}>{emp.nome}</div>
                      <div style={{color:"#6b7280",fontSize:12}}>📞 {emp.tel} · {emp.qtd} entrega{emp.qtd!==1?"s":""}</div>
                    </div>
                    <div style={{color:"#60a5fa",fontWeight:900,fontSize:22}}>R${emp.total}</div>
                  </div>
                  <div style={{background:"#0f172a",borderRadius:8,padding:"8px 12px"}}>
                    <div style={{display:"flex",justifyContent:"space-between",fontSize:12,marginBottom:3}}>
                      <span style={{color:"#9ca3af"}}>Taxas de entrega (semana toda)</span>
                      <span style={{color:"#60a5fa",fontWeight:700}}>R${emp.taxas}</span>
                    </div>
                    {emp.mensalidade>0 && (
                      <div style={{display:"flex",justifyContent:"space-between",fontSize:12}}>
                        <span style={{color:"#ef4444"}}>Mensalidade pendente</span>
                        <span style={{color:"#ef4444",fontWeight:700}}>R${emp.mensalidade}</span>
                      </div>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}

          {dadosEmpEmDia.length>0 && (
            <div>
              <div style={{color:"#34d399",fontWeight:700,fontSize:12,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>✅ Tudo em dia — já pagaram</div>
              {dadosEmpEmDia.map(emp=>(
                <div key={emp.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",background:"#0d3d2e",border:"1px solid #34d39944",borderRadius:8,padding:"9px 14px",marginBottom:6}}>
                  <div>
                    <span style={{color:"#f9fafb",fontWeight:600,fontSize:13}}>{emp.nome}</span>
                    <span style={{color:"#6b7280",fontSize:11,marginLeft:8}}>{emp.planoPagamentoMotoboy==="diario"?"📅 diário":"🗓️ semanal"} · {emp.qtd} entrega{emp.qtd!==1?"s":""}</span>
                  </div>
                  <Tag label="✅ Pago" cor="#34d399"/>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {detalhe && mbDet && (
        <Overlay onClose={()=>setDetalhe(null)} maxW={580}>
          <OvHeader titulo={mbDet.nomeCompleto} sub={`Extrato — ${sem.label}`} onClose={()=>setDetalhe(null)}/>
          <div style={{display:"flex",gap:10,marginBottom:16}}>
            <Stat label="Entregas" value={entsDet.length} cor="#60a5fa"/>
            <Stat label="Total a pagar" value={`R$${totalDet}`} cor="#fbbf24"/>
          </div>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}>
            <thead>
              <tr style={{background:"#0f172a"}}>
                {["Data","Saiu às","Entregue às","Cliente","Estabelecimento","Bairro","Km","Pgto","Valor"].map(h=>(
                  <th key={h} style={{padding:"8px 12px",textAlign:"left",color:"#6b7280",fontSize:10,fontWeight:700,textTransform:"uppercase"}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entsDet.map(e=>{
                const empDoPedido = empresarios.find(emp=>emp.id===e.empresarioId);
                return (
                <tr key={e.id} style={{borderBottom:"1px solid #1a2035"}}>
                  <td style={{padding:"8px 12px",color:"#9ca3af",fontSize:12}}>{e.data.split("-").reverse().join("/")}</td>
                  <td style={{padding:"8px 12px",color:"#fbbf24",fontSize:12,fontWeight:700}}>🏍️ {e.horaSaida||"—"}</td>
                  <td style={{padding:"8px 12px",color:"#34d399",fontSize:12,fontWeight:700}}>✅ {e.horaEntrega||"—"}</td>
                  <td style={{padding:"8px 12px",color:"#f9fafb"}}>{e.clienteNome}</td>
                  <td style={{padding:"8px 12px",color:"#60a5fa",fontSize:12}}>🏪 {empDoPedido?.nome || "—"}</td>
                  <td style={{padding:"8px 12px",color:"#34d399"}}>{e.bairro}</td>
                  <td style={{padding:"8px 12px",color:"#a78bfa",fontSize:12}} title={e.metodoCalculoKm||"Sem registro do método de cálculo"}>
                    {e.distanciaKm ? `${e.distanciaKm}km` : "—"}
                  </td>
                  <td style={{padding:"8px 12px"}}><span style={{color:PG[e.pagamento]?.cor,fontWeight:700}}>{PG[e.pagamento]?.icon}</span></td>
                  <td style={{padding:"8px 12px",color:"#fbbf24",fontWeight:700}}>R${e.taxaMotoboy}</td>
                </tr>
                );
              })}
            </tbody>
          </table>
          <div style={{marginTop:14,background:"#0f172a",borderRadius:8,padding:"12px 16px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{color:"#9ca3af",fontWeight:700}}>TOTAL A PAGAR</span>
            <span style={{color:"#fbbf24",fontWeight:900,fontSize:22}}>R${totalDet}</span>
          </div>
        </Overlay>
      )}

      {bonus && (
        <Overlay onClose={()=>setBonus(null)} maxW={420} borderColor="#7c3aed">
          <OvHeader titulo="🏆 Registrar Bônus" sub={motoboys.find(m=>m.id===bonus)?.nomeCompleto} onClose={()=>setBonus(null)}/>
          <Inp label="Valor do bônus (R$)" value={bonusValor} onChange={setBonusValor} type="number" placeholder="Ex: 300"/>
          <Inp label="Motivo" value={bonusDesc} onChange={setBonusDesc} placeholder="Ex: Motoboy do mês — Junho 2026"/>
          <div style={{display:"flex",gap:8,marginTop:8}}>
            <Btn cor="roxo" full onClick={()=>setBonus(null)} disabled={!bonusValor||!bonusDesc}>🏆 Confirmar Bônus</Btn>
            <Btn cor="cinza" onClick={()=>setBonus(null)}>Cancelar</Btn>
          </div>
        </Overlay>
      )}
    </div>
  );
}

// ─── TAXA DE CHAMADO (locação do motoboy) ─────────────────────────────────────
// Só aparece pra estabelecimentos com "taxa de chamado" definida (hoje só o Casa
// Cardoso, por ficar longe do ponto de saída dos motoboys). Cada CHAMADA de
// motoboy (cada "Nova Entrega" publicada) soma esse valor UMA vez, no primeiro
// pedido da chamada — os pedidos adicionados depois na mesma corrida não somam
// de novo. O valor entra na taxa desse pedido (e no ganho do motoboy que
// aceitou), então repasse e totais já saem certos. Aqui separamos pra bater o olho:
//   Locação (chamadas) + Taxas das entregas = Total a pagar.
// A taxa de chamado começou a valer em 16/10/2026: nada antes dessa data entra na conta.
const DATA_INICIO_TAXA_CHAMADO = "2026-10-16";

function ChamadasMotoboyCard({ empresaId, valor }) {
  const [linhas, setLinhas] = useState(null); // [{ dia, taxa, chamado }]
  const valorChamada = Number(valor) || 0;

  useEffect(()=>{
    if (!empresaId || !(valorChamada > 0)) return;
    let cancelado = false;
    async function carregar() {
      try {
        const inicio = new Date(DATA_INICIO_TAXA_CHAMADO + "T00:00:00-03:00");
        const { data, error } = await buscarTodasPaginado(() => supabase
          .from("pedidos")
          .select("id, taxa, taxa_chamado, criado_em")
          .eq("empresario_id", empresaId)
          .eq("status", "entregue")
          .gte("criado_em", inicio.toISOString())
          .order("criado_em", { ascending: true })
          .order("id", { ascending: true }));
        if (cancelado || error) return;
        setLinhas((data || []).map(p => ({
          dia: dataLocalISO(new Date(p.criado_em)),
          taxa: Number(p.taxa) || 0,
          chamado: Number(p.taxa_chamado) || 0,
        })).filter(l => l.dia >= DATA_INICIO_TAXA_CHAMADO));
      } catch (e) { /* mantém o que já estava na tela */ }
    }
    carregar();
    const intervalo = setInterval(carregar, 60000);
    return () => { cancelado = true; clearInterval(intervalo); };
  }, [empresaId, valorChamada]);

  if (!(valorChamada > 0)) return null;

  const brl = (n) => "R$ " + n.toFixed(2).replace(".", ",");
  const hojeISO = dataLocalISO();
  const resumo = (sel) => {
    const total = sel.reduce((s, l) => s + l.taxa, 0);
    const locacao = sel.reduce((s, l) => s + l.chamado, 0);
    const chamadas = sel.filter(l => l.chamado > 0).length;
    return { chamadas, locacao, entregas: total - locacao, total };
  };
  // Alterado em 18/10/2026 a pedido do Alessandro: em vez de "Esta semana" e
  // "Este mês" (confuso), mostra HOJE e depois cada DIA em que houve chamada,
  // um por linha, com o total acumulado no fim. Tudo vem dos pedidos gravados
  // no banco (pedidos.taxa_chamado), então o histórico fica sempre disponível.
  const doDia = (dia) => (linhas || []).filter(l => l.dia === dia);
  const hoje = resumo(doDia(hojeISO));
  const diasAnteriores = Array.from(new Set((linhas || []).map(l => l.dia).filter(d => d < hojeISO)))
    .sort().reverse()
    .map(dia => ({ dia, ...resumo(doDia(dia)) }));
  const acumulado = resumo(linhas || []);
  const rotuloDia = (dia) => {
    const d = new Date(dia + "T12:00:00");
    const sem = d.toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "");
    return sem + " " + d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  };
  const caixa = {background:"#0f172a",border:"1px solid #1f2937",borderRadius:10,padding:"10px 12px",marginBottom:8};
  const tit = {color:"#6b7280",fontSize:10,fontWeight:700,textTransform:"uppercase"};

  return (
    <Card style={{marginBottom:14,border:"1px solid #f59e0b55"}}>
      <div style={{color:"#fbbf24",fontWeight:800,fontSize:14}}>🏍️ Taxa de chamado — {brl(valorChamada)} por chamada de motoboy</div>
      <div style={{color:"#6b7280",fontSize:12,marginTop:2,marginBottom:12,lineHeight:1.5}}>
        Cada vez que um motoboy é chamado soma {brl(valorChamada)}, não importa quantos pedidos entrem nessa mesma corrida. As taxas de cada entrega continuam normais, à parte. Contagem válida a partir de 16/10/2026.
      </div>
      {linhas === null ? (
        <div style={{color:"#6b7280",fontSize:12}}>⏳ Carregando...</div>
      ) : (
        <>
          <div style={caixa}>
            <div style={{color:"#9ca3af",fontSize:11,fontWeight:800,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Hoje</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8,textAlign:"center"}}>
              <div>
                <div style={tit}>Taxas de locação</div>
                <div style={{color:"#fbbf24",fontWeight:900,fontSize:16,marginTop:2}}>{brl(hoje.locacao)}</div>
                <div style={{color:"#9ca3af",fontSize:11}}>{hoje.chamadas} {hoje.chamadas === 1 ? "chamada" : "chamadas"}</div>
              </div>
              <div>
                <div style={tit}>Taxas das entregas</div>
                <div style={{color:"#60a5fa",fontWeight:900,fontSize:16,marginTop:2}}>{brl(hoje.entregas)}</div>
              </div>
              <div>
                <div style={tit}>Total a pagar</div>
                <div style={{color:"#34d399",fontWeight:900,fontSize:18,marginTop:1}}>{brl(hoje.total)}</div>
              </div>
            </div>
          </div>

          {diasAnteriores.length > 0 && (
            <div style={caixa}>
              <div style={{color:"#9ca3af",fontSize:11,fontWeight:800,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Dias anteriores</div>
              <div style={{display:"grid",gridTemplateColumns:"1.3fr 1fr 1fr 1fr",gap:6,padding:"0 0 6px",borderBottom:"1px solid #1f2937"}}>
                <div style={tit}>Dia</div>
                <div style={{...tit,textAlign:"right"}}>Locação</div>
                <div style={{...tit,textAlign:"right"}}>Entregas</div>
                <div style={{...tit,textAlign:"right"}}>Total</div>
              </div>
              {diasAnteriores.map(d => (
                <div key={d.dia} style={{display:"grid",gridTemplateColumns:"1.3fr 1fr 1fr 1fr",gap:6,padding:"8px 0",borderBottom:"1px solid #111827",alignItems:"center"}}>
                  <div>
                    <div style={{color:"#f9fafb",fontSize:13,fontWeight:700}}>{rotuloDia(d.dia)}</div>
                    <div style={{color:"#9ca3af",fontSize:11}}>{d.chamadas} {d.chamadas === 1 ? "chamada" : "chamadas"}</div>
                  </div>
                  <div style={{color:"#fbbf24",fontWeight:800,fontSize:13,textAlign:"right"}}>{brl(d.locacao)}</div>
                  <div style={{color:"#60a5fa",fontWeight:800,fontSize:13,textAlign:"right"}}>{brl(d.entregas)}</div>
                  <div style={{color:"#34d399",fontWeight:900,fontSize:14,textAlign:"right"}}>{brl(d.total)}</div>
                </div>
              ))}
            </div>
          )}

          <div style={{...caixa,marginBottom:0,border:"1px solid #f59e0b55"}}>
            <div style={{color:"#9ca3af",fontSize:11,fontWeight:800,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>Acumulado desde 16/10/2026</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8,textAlign:"center"}}>
              <div>
                <div style={tit}>Taxas de locação</div>
                <div style={{color:"#fbbf24",fontWeight:900,fontSize:16,marginTop:2}}>{brl(acumulado.locacao)}</div>
                <div style={{color:"#9ca3af",fontSize:11}}>{acumulado.chamadas} {acumulado.chamadas === 1 ? "chamada" : "chamadas"}</div>
              </div>
              <div>
                <div style={tit}>Taxas das entregas</div>
                <div style={{color:"#60a5fa",fontWeight:900,fontSize:16,marginTop:2}}>{brl(acumulado.entregas)}</div>
              </div>
              <div>
                <div style={tit}>Total</div>
                <div style={{color:"#34d399",fontWeight:900,fontSize:18,marginTop:1}}>{brl(acumulado.total)}</div>
              </div>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}

// ─── MOTOBOYS ─────────────────────────────────────────────────────────────────
function Motoboys({ motoboys, setMotoboys, historico, focoBanidos }) {
  const [aba, setAba] = useState("ativos");
  const [buscaMotoboy, setBuscaMotoboy] = useState("");
  const [detalhe, setDetalhe] = useState(null);
  const [modalCad, setModalCad] = useState(false);
  const [modalBanir, setModalBanir] = useState(null);
  const [motivo, setMotivo] = useState("");
  const FVAZIO = {nomeCompleto:"",tel:"",pix:"",bairroBase:BAIRROS[0],cpf:"",rg:"",nascimento:"",nomePai:"",nomeMae:"",endereco:""};
  const [form, setForm] = useState(FVAZIO);

  // Toda vez que o botão "X banido(s)" do topo é clicado (o número muda), pula
  // direto pra aba "Banidos" — mesmo se essa tela já estivesse aberta antes.
  useEffect(()=>{
    if (focoBanidos > 0) setAba("banidos");
  }, [focoBanidos]);

  const ativos  = motoboys.filter(m=>!m.banido);
  const banidos = motoboys.filter(m=>m.banido);
  // Busca por nome tolerante a acento/maiúscula/espaço extra — mesmo padrão já
  // usado na busca de Estabelecimentos, pra achar rápido mesmo com nomes parecidos.
  const ativosFiltrados = ativos.filter(mb=>normalizarTexto(mb.nomeCompleto).includes(normalizarTexto(buscaMotoboy)));

  async function cadastrar() {
    if (!form.nomeCompleto.trim()) return;
    // Data de nascimento obrigatória (DD/MM/AAAA), real e com 18+ anos — mesma regra do cadastro público.
    const nascForm = lerNascimento(form.nascimento);
    if (nascForm.vazio || !/^\d{2}\/\d{2}\/\d{4}$/.test(form.nascimento.trim()) || !nascForm.valido) {
      alert("⚠️ Informe a data de nascimento válida no formato DD/MM/AAAA (ex: 15/03/1995).");
      return;
    }
    if (nascForm.idade < 18) {
      alert("⛔ É necessário ter 18 anos ou mais para se cadastrar.");
      return;
    }
    const nascimentoISO = form.nascimento.trim().split("/").reverse().join("-");
    const { data, error } = await supabase.from("motoboys").insert({
      nome_completo: form.nomeCompleto,
      telefone: form.tel,
      pix: form.pix,
      bairro_base: form.bairroBase,
      cpf: form.cpf,
      rg: form.rg,
      nascimento: nascimentoISO,
      nome_pai: form.nomePai,
      nome_mae: form.nomeMae,
      endereco: form.endereco,
      aprovado: true,
      online: false,
      banido: false,
    }).select().single();
    if (error) {
      alert("⚠️ Não consegui cadastrar o motoboy: " + error.message);
      return;
    }
    if (!error && data) {
      setMotoboys(p=>[...p,{
        id:data.id, nomeCompleto:form.nomeCompleto, tel:form.tel, pix:form.pix,
        bairroBase:form.bairroBase, cpf:form.cpf, rg:form.rg, nascimento:form.nascimento,
        nomePai:form.nomePai, nomeMae:form.nomeMae, endereco:form.endereco,
        online:false, ativo:true, banido:false, motivoBanimento:null, dataBanimento:null,
      }]);
    }
    setModalCad(false); setForm(FVAZIO);
  }

  // Marca de "conta de teste" (07/12/2026): só o Admin liga/desliga. Motoboy de teste só
  // recebe pedidos de lojas de teste e fica fora do ranking e dos relatórios reais.
  async function alternarContaTeste(id) {
    const mb = motoboys.find(m=>m.id===id);
    if (!mb) return;
    const novo = !mb.contaTeste;
    const msg = novo
      ? `Marcar "${mb.nomeCompleto}" como CONTA DE TESTE?\n\nEle só receberá pedidos de lojas de teste e sai do ranking e dos relatórios reais.`
      : `Tirar a marca de teste de "${mb.nomeCompleto}"?\n\nEle volta a valer como motoboy real (recebe pedidos de lojas reais).`;
    if (!window.confirm(msg)) return;
    const { error } = await supabase.from("motoboys").update({conta_teste: novo}).eq("id", id);
    if (error) { alert("⚠️ Não consegui alterar a marca de teste: " + error.message); return; }
    setMotoboys(p=>p.map(m=>m.id===id?{...m,contaTeste:novo}:m));
  }

  async function bloquear(id) {
    const mb = motoboys.find(m=>m.id===id);
    const acao = mb.ativo ? "bloquear" : "desbloquear";
    try {
      const resp = await fetch("/api/bloquear-motoboy", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + (await tokenDoAdmin()) },
        body: JSON.stringify({ id, acao }),
      });
      const result = await resp.json();
      if (!resp.ok || !result.success) {
        alert("⚠️ Não consegui " + acao + " o motoboy: " + (result.error || "erro desconhecido") + "\n\nTente de novo — se persistir, avise o suporte técnico.");
        return;
      }
      // Só atualiza a tela DEPOIS de confirmar que o banco realmente mudou —
      // evita o bug de 03/09/2026 em que a tela mudava mas o banco não.
      setMotoboys(p=>p.map(m=>m.id===id?{...m,ativo:!result.motoboy.bloqueado,online:result.motoboy.online}:m));
    } catch (err) {
      alert("⚠️ Erro de conexão ao tentar " + acao + " o motoboy. Tente de novo.");
    }
  }

  async function banir(id) {
    if (!motivo.trim()) return;
    try {
      const resp = await fetch("/api/bloquear-motoboy", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + (await tokenDoAdmin()) },
        body: JSON.stringify({ id, acao: "banir", motivo }),
      });
      const result = await resp.json();
      if (!resp.ok || !result.success) {
        alert("⚠️ Não consegui banir o motoboy: " + (result.error || "erro desconhecido") + "\n\nTente de novo — se persistir, avise o suporte técnico.");
        return;
      }
      setMotoboys(p=>p.map(m=>m.id===id?{...m,banido:true,ativo:false,online:false,motivoBanimento:motivo,dataBanimento:result.motoboy.data_banimento}:m));
      setModalBanir(null); setMotivo(""); setDetalhe(null);
    } catch (err) {
      alert("⚠️ Erro de conexão ao tentar banir o motoboy. Tente de novo.");
    }
  }

  async function desbanir(id) {
    try {
      const resp = await fetch("/api/bloquear-motoboy", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + (await tokenDoAdmin()) },
        body: JSON.stringify({ id, acao: "desbanir" }),
      });
      const result = await resp.json();
      if (!resp.ok || !result.success) {
        alert("⚠️ Não consegui desbanir o motoboy: " + (result.error || "erro desconhecido"));
        return;
      }
      setMotoboys(p=>p.map(m=>m.id===id?{...m,banido:false,ativo:true,motivoBanimento:null,dataBanimento:null}:m));
    } catch (err) {
      alert("⚠️ Erro de conexão ao tentar desbanir o motoboy. Tente de novo.");
    }
  }

  const mesAtual = new Date().getMonth()+1;
  const mbDet = detalhe ? motoboys.find(m=>m.id===detalhe) : null;
  const histDet = detalhe ? historico.filter(e=>e.motoboyId===detalhe&&e.status==="Entregue") : [];
  const histMensal = MESES.slice(0,mesAtual).map((mes,i)=>{
    const e = histDet.filter(x=>x.mes===i+1);
    return {mes, qtd:e.length, ganhos:e.reduce((s,x)=>s+x.taxaMotoboy,0).toFixed(2)};
  });

  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14,flexWrap:"wrap",gap:10}}>
        <div>
          <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>🏍️ Motoboys</div>
          <div style={{color:"#6b7280",fontSize:13}}>
            {ativos.length} ativos · {motoboys.filter(m=>m.online).length} online
            {banidos.length>0 && <span style={{color:"#ef4444",fontWeight:700,marginLeft:10}}>⛔ {banidos.length} banido(s)</span>}
          </div>
        </div>
        <div style={{display:"flex",gap:8}}>
          <div style={{display:"flex",border:"1px solid #374151",borderRadius:8,overflow:"hidden"}}>
            {[["ativos","✅ Ativos"],["banidos","⛔ Banidos"]].map(([id,label])=>(
              <button key={id} onClick={()=>setAba(id)} style={{background:aba===id?"#0d3d2e":"transparent",color:aba===id?"#34d399":"#6b7280",border:"none",padding:"7px 14px",cursor:"pointer",fontWeight:700,fontSize:13}}>
                {label}{id==="banidos"&&banidos.length>0?` (${banidos.length})`:""}
              </button>
            ))}
          </div>
          <Btn onClick={()=>setModalCad(true)}>+ Cadastrar Motoboy</Btn>
        </div>
      </div>

      <div style={{position:"relative",marginBottom:14}}>
        <input value={buscaMotoboy} onChange={e=>setBuscaMotoboy(e.target.value)} placeholder="🔍 Buscar motoboy pelo nome..."
          style={{background:"#0f172a",border:"1px solid #374151",borderRadius:10,color:"#f9fafb",padding:"11px 16px",width:"100%",fontSize:14,outline:"none",boxSizing:"border-box"}}/>
      </div>

      {aba==="ativos" && ativos.length===0 && (
        <Card style={{textAlign:"center",padding:30}}>
          <div style={{color:"#4b5563",fontSize:14}}>Nenhum motoboy aprovado ainda.</div>
        </Card>
      )}

      {aba==="ativos" && ativos.length>0 && ativosFiltrados.length===0 && (
        <Card style={{textAlign:"center",padding:30}}>
          <div style={{color:"#4b5563",fontSize:14}}>Nenhum motoboy encontrado com esse nome.</div>
        </Card>
      )}

      {aba==="ativos" && ativosFiltrados.map(mb=>{
        const ents = historico.filter(e=>e.motoboyId===mb.id&&e.status==="Entregue");
        const entsMes = ents.filter(e=>e.mes===mesAtual);
        const saldo = ents.filter(e=>!e.repasePago).reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2);
        const totalHist = ents.reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2);
        const borda = !mb.ativo?"1px solid #f59e0b":"1px solid #1f2937";
        return (
          <Card key={mb.id} style={{marginBottom:10,border:borda}}>
            <div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap"}}>
              <div style={{flex:1,minWidth:180}}>
                <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:3,flexWrap:"wrap"}}>
                  <span style={{color:"#f9fafb",fontWeight:800,fontSize:15}}>{mb.nomeCompleto}</span>
                  {mb.contaTeste && <Tag label="🧪 TESTE" cor="#f59e0b"/>}
                  <Tag label={mb.online?"🟢 Online":"⚫ Offline"} cor={mb.online?"#34d399":"#4b5563"}/>
                  {!mb.ativo && <Tag label="🔒 Bloqueado" cor="#f59e0b"/>}
                </div>
                <div style={{color:"#6b7280",fontSize:12}}>📞 {mb.tel} · PIX: {mb.pix} · Bairro base: {mb.bairroBase} · {mb.tipoCelular==="iphone"?"🍎 iPhone":mb.tipoCelular==="android"?"🤖 Android":"📱 celular não informado"}</div>
                {mb.cpf && <div style={{color:"#4b5563",fontSize:11,marginTop:2}}>CPF: {mb.cpf}</div>}
              </div>
              <div style={{display:"flex",gap:14,flexWrap:"wrap"}}>
                <div style={{textAlign:"center"}}><div style={{color:"#60a5fa",fontWeight:800,fontSize:18}}>{entsMes.length}</div><div style={{color:"#6b7280",fontSize:10}}>entregas este mês</div></div>
                <div style={{textAlign:"center"}}><div style={{color:"#fbbf24",fontWeight:800,fontSize:16}}>R${saldo}</div><div style={{color:"#6b7280",fontSize:10}}>a receber esta semana</div></div>
                <div style={{textAlign:"center"}}><div style={{color:"#a78bfa",fontWeight:700,fontSize:14}}>R${totalHist}</div><div style={{color:"#6b7280",fontSize:10}}>total faturado (histórico)</div></div>
                <div style={{textAlign:"center"}}><div style={{color:"#34d399",fontWeight:700,fontSize:14}}>{ents.length}</div><div style={{color:"#6b7280",fontSize:10}}>entregas desde o início</div></div>
              </div>
              <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                <Btn small cor="cinza" onClick={()=>setDetalhe(mb.id)}>📋 Detalhes</Btn>
                <Btn small cor={mb.ativo?"cinza":"amarelo"} onClick={()=>bloquear(mb.id)}>{mb.ativo?"🔒 Bloquear":"🔓 Desbloquear"}</Btn>
                <Btn small cor="perigo" onClick={()=>{setModalBanir(mb.id);setMotivo("");}}>⛔ Banir</Btn>
                <Btn small cor={mb.contaTeste?"amarelo":"cinza"} onClick={()=>alternarContaTeste(mb.id)}>🧪 {mb.contaTeste?"Tirar marca de teste":"Marcar como teste"}</Btn>
              </div>
            </div>
          </Card>
        );
      })}

      {aba==="banidos" && (banidos.length===0
        ? <Card><div style={{color:"#4b5563",textAlign:"center",padding:20}}>Nenhum motoboy banido.</div></Card>
        : banidos.map(mb=>(
          <Card key={mb.id} style={{marginBottom:10,background:"#1a0a0a",border:"1px solid #ef4444"}}>
            <div style={{display:"flex",gap:14,flexWrap:"wrap"}}>
              <div style={{flex:1}}>
                <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
                  <span style={{color:"#f87171",fontWeight:800,fontSize:15}}>{mb.nomeCompleto}</span>
                  <Tag label="⛔ BANIDO" cor="#ef4444"/>
                </div>
                <div style={{background:"#0f172a",borderRadius:8,padding:"10px 12px",marginBottom:8}}>
                  <SectionTitle>📋 Dados para registro legal</SectionTitle>
                  <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6}}>
                    {[["Nome",mb.nomeCompleto],["CPF",mb.cpf],["RG",mb.rg],["Nascimento",mb.nascimento],["Pai",mb.nomePai],["Mãe",mb.nomeMae],["Endereço",mb.endereco],["Tel",mb.tel]].map(([l,v])=>(
                      <div key={l}><div style={{color:"#4b5563",fontSize:10}}>{l}</div><div style={{color:"#d1d5db",fontSize:12,fontWeight:600}}>{v||"—"}</div></div>
                    ))}
                  </div>
                </div>
                <div style={{background:"#3d1010",borderRadius:8,padding:"8px 12px"}}>
                  <div style={{color:"#f87171",fontWeight:700,fontSize:12}}>Motivo: {mb.motivoBanimento}</div>
                  <div style={{color:"#6b7280",fontSize:11,marginTop:2}}>Data: {mb.dataBanimento}</div>
                </div>
              </div>
              <Btn small cor="cinza" onClick={()=>desbanir(mb.id)}>🔓 Remover</Btn>
            </div>
          </Card>
        ))
      )}

      {detalhe && mbDet && (
        <Overlay onClose={()=>setDetalhe(null)} maxW={660}>
          <OvHeader titulo={mbDet.nomeCompleto} sub={`📞 ${mbDet.tel} · PIX: ${mbDet.pix}`} onClose={()=>setDetalhe(null)}/>
          <Card style={{marginBottom:14,padding:"14px 16px",background:"#0f172a"}}>
            <SectionTitle>📋 Dados Cadastrais</SectionTitle>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
              {[["Nome completo",mbDet.nomeCompleto],["CPF",mbDet.cpf],["RG",mbDet.rg],["Nascimento",mbDet.nascimento],["Nome do pai",mbDet.nomePai],["Nome da mãe",mbDet.nomeMae],["Endereço",mbDet.endereco],["Bairro base",mbDet.bairroBase],["Celular",mbDet.tipoCelular==="iphone"?"🍎 iPhone":mbDet.tipoCelular==="android"?"🤖 Android":""]].map(([l,v])=>(
                <div key={l}><div style={{color:"#4b5563",fontSize:11}}>{l}</div><div style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{v||"—"}</div></div>
              ))}
            </div>
          </Card>
          <div style={{display:"flex",gap:10,marginBottom:14,flexWrap:"wrap"}}>
            <Stat label="Total entregas" value={histDet.length} sub="desde o início" cor="#60a5fa"/>
            <Stat label="Total faturado por ele" value={`R$${histDet.reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2)}`} sub="todas as entregas, pago ou não" cor="#a78bfa"/>
            <Stat label="Total JÁ PAGO de verdade" value={`R$${histDet.filter(e=>e.repasePago).reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2)}`} sub="só o que você já marcou como pago" cor="#34d399"/>
            <Stat label="A receber esta semana" value={`R$${histDet.filter(e=>!e.repasePago).reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2)}`} cor="#fbbf24"/>
          </div>
          <SectionTitle>Histórico Mensal</SectionTitle>
          <div style={{display:"flex",border:"1px solid #1f2937",borderRadius:10,overflow:"hidden",marginBottom:14}}>
            {histMensal.map((h,i)=>(
              <div key={h.mes} style={{flex:1,textAlign:"center",padding:"10px 4px",borderRight:i<histMensal.length-1?"1px solid #1f2937":"none",background:h.qtd>0?"#0f172a":"transparent"}}>
                <div style={{color:"#6b7280",fontSize:11}}>{h.mes}</div>
                <div style={{color:"#60a5fa",fontWeight:800,fontSize:18,marginTop:3}}>{h.qtd}</div>
                <div style={{color:"#34d399",fontSize:11}}>R${h.ganhos}</div>
              </div>
            ))}
          </div>
          <Card style={{marginBottom:14,padding:"14px 16px",background:"#0f172a"}}>
            <SectionTitle>🔑 Redefinir Senha</SectionTitle>
            <div style={{color:"#6b7280",fontSize:11,marginBottom:8}}>Use quando o motoboy esquecer a senha e não conseguir entrar</div>
            <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
              <input
                type="text"
                placeholder="Nova senha (mín. 6 caracteres)"
                id={`nova-senha-mb-${mbDet.id}`}
                style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",flex:1,minWidth:180,fontSize:14,outline:"none"}}
              />
              <button onClick={async()=>{
                const campo = document.getElementById(`nova-senha-mb-${mbDet.id}`);
                const senha = campo.value.trim();
                if (senha.length < 6) { alert("A senha precisa ter pelo menos 6 caracteres."); return; }
                const resp = await fetch("/api/redefinir-senha", {
                  method: "POST",
                  headers: {"Content-Type":"application/json", "Authorization": "Bearer " + (await tokenDoAdmin())},
                  body: JSON.stringify({ userId: mbDet.userId, novaSenha: senha }),
                });
                const data = await resp.json();
                if (data.success) { alert("✅ Senha redefinida! Já pode passar essa senha nova pro motoboy."); campo.value=""; }
                else { alert("❌ Erro ao redefinir: " + (data.error||"desconhecido")); }
              }} style={{padding:"9px 16px",borderRadius:8,background:"#7c3aed",border:"none",color:"#fff",fontWeight:700,fontSize:13,cursor:"pointer"}}>
                🔑 Redefinir
              </button>
            </div>
          </Card>
          <div style={{display:"flex",gap:8}}>
            <Btn cor={mbDet.ativo?"cinza":"amarelo"} onClick={()=>{bloquear(mbDet.id);setDetalhe(null);}}>{mbDet.ativo?"🔒 Bloquear":"🔓 Desbloquear"}</Btn>
            <Btn cor="perigo" onClick={()=>{setDetalhe(null);setModalBanir(mbDet.id);setMotivo("");}}>⛔ Banir</Btn>
          </div>
        </Overlay>
      )}

      {modalBanir && (
        <Overlay onClose={()=>setModalBanir(null)} maxW={460} borderColor="#ef4444">
          <OvHeader titulo="⛔ Banir Motoboy" sub={motoboys.find(m=>m.id===modalBanir)?.nomeCompleto} onClose={()=>setModalBanir(null)}/>
          <div style={{color:"#9ca3af",fontSize:13,marginBottom:14}}>O motoboy será removido. Dados ficam registrados para uso legal.</div>
          <div style={{marginBottom:14}}>
            <div style={{color:"#9ca3af",fontSize:12,fontWeight:600,marginBottom:6}}>Motivo do banimento *</div>
            <textarea value={motivo} onChange={e=>setMotivo(e.target.value)} placeholder="Descreva detalhadamente." rows={4}
              style={{background:"#0f172a",border:"1px solid #ef4444",borderRadius:8,color:"#f9fafb",padding:"10px 12px",width:"100%",fontSize:13,outline:"none",resize:"vertical",boxSizing:"border-box"}}/>
          </div>
          <div style={{display:"flex",gap:8}}>
            <Btn cor="perigo" full onClick={()=>banir(modalBanir)} disabled={!motivo.trim()}>⛔ Confirmar banimento</Btn>
            <Btn cor="cinza" onClick={()=>setModalBanir(null)}>Cancelar</Btn>
          </div>
        </Overlay>
      )}

      {modalCad && (
        <Overlay onClose={()=>setModalCad(false)} maxW={520}>
          <OvHeader titulo="Cadastrar Motoboy" onClose={()=>setModalCad(false)}/>
          <SectionTitle>Dados de contato</SectionTitle>
          <Inp label="Nome completo *" value={form.nomeCompleto} onChange={v=>setForm(f=>({...f,nomeCompleto:v}))} placeholder="Ex: Carlos Eduardo Silva"/>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:1}}><Inp label="Telefone *" value={form.tel} onChange={v=>setForm(f=>({...f,tel:v}))} placeholder="(12) 99999-0000"/></div>
            <div style={{flex:1}}><Inp label="Chave PIX *" value={form.pix} onChange={v=>setForm(f=>({...f,pix:v}))} placeholder="CPF, tel ou e-mail"/></div>
          </div>
          <SelInput label="Bairro base" value={form.bairroBase} onChange={v=>setForm(f=>({...f,bairroBase:v}))}>
            {BAIRROS.map(b=><option key={b}>{b}</option>)}
          </SelInput>
          <Divider/>
          <SectionTitle>Documentos e filiação</SectionTitle>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:1}}><Inp label="CPF" value={form.cpf} onChange={v=>setForm(f=>({...f,cpf:v}))} placeholder="000.000.000-00"/></div>
            <div style={{flex:1}}><Inp label="RG" value={form.rg} onChange={v=>setForm(f=>({...f,rg:v}))} placeholder="00.000.000-0"/></div>
          </div>
          <Inp label="Data de nascimento * (obrigatória, 18+ anos)" value={form.nascimento} onChange={v=>setForm(f=>({...f,nascimento:mascaraDataBR(v)}))} placeholder="Ex: 15/03/1995" hint="Digite no formato DD/MM/AAAA"/>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:1}}><Inp label="Nome completo do pai" value={form.nomePai} onChange={v=>setForm(f=>({...f,nomePai:v}))} placeholder="Nome completo"/></div>
            <div style={{flex:1}}><Inp label="Nome completo da mãe" value={form.nomeMae} onChange={v=>setForm(f=>({...f,nomeMae:v}))} placeholder="Nome completo"/></div>
          </div>
          <Inp label="Endereço residencial completo" value={form.endereco} onChange={v=>setForm(f=>({...f,endereco:v}))} placeholder="Ex: Rua das Flores, 45, Perequê, Ilhabela/SP"/>
          <div style={{display:"flex",gap:8,marginTop:8}}>
            <Btn onClick={cadastrar} full>Cadastrar</Btn>
            <Btn cor="cinza" onClick={()=>setModalCad(false)}>Cancelar</Btn>
          </div>
        </Overlay>
      )}
    </div>
  );
}

// ─── ESTABELECIMENTOS ─────────────────────────────────────────────────────────
function Estabelecimentos({ empresarios, setEmpresarios, historico, motoboys, onRecarregar, focoBloqueados }) {
  const [sel, setSel] = useState(null);
  const [buscaEstab, setBuscaEstab] = useState("");
  const [somenteBloqueados, setSomenteBloqueados] = useState(false);
  const [abaEmp, setAbaEmp] = useState("geral");
  // Recalcular taxa de uma entrega já feita (26/10/2026): corrige preço quando o endereço
  // foi calculado errado (Google não achou a rua) usando a localização exata do cliente.
  const [recalcE, setRecalcE] = useState(null);
  const [recalcLink, setRecalcLink] = useState("");
  const [recalcKm, setRecalcKm] = useState("");
  const [recalcMsg, setRecalcMsg] = useState("");
  const [recalcBusy, setRecalcBusy] = useState(false);
  const [taxasEdit, setTaxasEdit] = useState({});
  const [taxaSalva, setTaxaSalva] = useState(false);
  const [novoBairro, setNovoBairro] = useState("");
  const [bairroEditando, setBairroEditando] = useState(null);
  const [novoNomeBairro, setNovoNomeBairro] = useState("");
  const [modalCad, setModalCad] = useState(false);
  const [mesesGratis, setMesesGratis] = useState("0");
  const [dataSelecionadaEmp, setDataSelecionadaEmp] = useState(dataLocalISO());
  const FORM_REGISTRO_VAZIO = {clienteNome:"",clienteTel:"",rua:"",num:"",bairro:"",ref:"",pagamento:"pix",motoboyId:""};
  const [formRegistro, setFormRegistro] = useState(FORM_REGISTRO_VAZIO);
  const [salvandoRegistro, setSalvandoRegistro] = useState(false);
  const [erroRegistro, setErroRegistro] = useState("");
  const FVAZIO = {nome:"",tel:"",bairro:"",planoPagamento:"semanal",planoPagamentoMotoboy:"diario",cnpj:"",nomeDono:"",telDono:"",nomeSocio:"",telSocio:"",enderecoEstab:"",horarioFuncionamento:""};
  const [form, setForm] = useState(FVAZIO);
  const [semanaPagDiaria, setSemanaPagDiaria] = useState("pendentes");

  // Toda vez que o botão "X bloqueado(s)" do topo é clicado (o número muda),
  // liga o filtro "só bloqueados" sozinho — mesmo se essa tela já estivesse aberta.
  useEffect(()=>{
    if (focoBloqueados > 0) setSomenteBloqueados(true);
  }, [focoBloqueados]);

  const agora = new Date();
  const mesAtual = agora.getMonth()+1;
  const segundaAtualPagDiaria = segundaFeiraDaSemana(agora);
  function fmtDiaMesPagDiaria(iso) {
    const d = new Date(iso+"T12:00:00");
    return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}`;
  }
  function labelSemanaPagDiaria(chaveSegunda) {
    const fimData = new Date(chaveSegunda+"T12:00:00");
    fimData.setDate(fimData.getDate()+6);
    return `${fmtDiaMesPagDiaria(chaveSegunda)} a ${fmtDiaMesPagDiaria(dataLocalISO(fimData))}`;
  }
  function gerarSemanasPagDiaria(qtd=20) {
    const lista = [];
    let cursor = segundaAtualPagDiaria;
    for (let i=0; i<qtd; i++) {
      lista.push({chave:cursor, label:labelSemanaPagDiaria(cursor)});
      const d = new Date(cursor+"T12:00:00");
      d.setDate(d.getDate()-7);
      cursor = dataLocalISO(d);
    }
    return lista;
  }
  const semanasPagDiariaDisponiveis = gerarSemanasPagDiaria();

  const empSel = empresarios.find(e=>e.id===sel);

  const [distanciaKmReg, setDistanciaKmReg] = useState(null);
  const [calcKmReg, setCalcKmReg] = useState(false);
  const [taxaKmReg, setTaxaKmReg] = useState({e:0, m:0});
  const [erroCalculoReg, setErroCalculoReg] = useState(false);
  // Adicionado em 27/09/2026: mesmo aviso do Empresario.jsx — Google achou
  // por aproximação, não exato.
  const [avisoEnderecoImprecisoReg, setAvisoEnderecoImprecisoReg] = useState(null);

  // Fórmula por porcentagem — mesma lógica do Empresario.jsx (ver comentário
  // completo lá): Alessandro fica com 20% de cada entrega, motoboy recebe os
  // outros 80%, nunca menos que o piso de R$7,00. O valor do cliente (e) continua
  // vindo da mesma tabela de faixas por distância de antes.
  //
  // PARA REVERTER pro modelo de valor fixo por faixa (o que rodava até
  // 12/08/2026), troca a linha "const m = ..." pelos valores fixos, por faixa:
  //   até 1,5km: m=6.50 · 1,51-2,5km: m=8.20 · 2,51-3,5km: m=11.00 · 3,51-4,5km: m=12.80
  //   4,51-5,5km: m=14.60 · 5,51-6,5km: m=17.70 · 6,51-7,5km: m=17.00 · 7,51-8,5km: m=21.50
  //   8,51-9,5km: m=20.00 · 9,51-10km: m=25.30 · acima de 10km: m = 6.30 + 1.90*kmArred
  // Precificação PROGRESSIVA por distância — reformulada em 15/09/2026.
  // Antes era uma tabela de faixas fixas (irregular, chegava a ficar mais
  // barato em faixa mais longe que uma mais curta — bug real encontrado).
  // Agora é uma FÓRMULA de verdade, calibrada com dado real da plataforma
  // (Casa Cardoso, 7,2km = R$20 pro cliente, confirmado com o Alessandro):
  //   - Até 1km: R$8,00 fixo
  //   - De 1km a 12km: +R$1,00 a cada meio km (R$2,00/km cheio)
  //   - De 12km a 20km: +R$2,00 a cada meio km (R$4,00/km cheio)
  //   - Acima de 20km: +R$4,00 a cada meio km (R$8,00/km cheio), sem teto —
  //     funciona pra qualquer distância, em qualquer cidade que a
  //     plataforma expandir.
  // Motoboy sempre recebe 80% (Alessandro fica com 20%), nunca menos que o
  // piso de R$7,00. Sem mais exceção fixa por bairro (Siriúba/Pacuiba
  // removidos de propósito — a distância real sempre manda, em qualquer
  // lugar, pra funcionar igual em qualquer cidade futura).
  function calcularTaxaPorKmReg(km) {
    const PISO_MOTOBOY = 7.00;
    const MARGEM_ADMIN_PCT = 0.20;

    // Arredonda pra baixo, pro degrau de meio em meio km — só sobe de
    // valor quando bate ou passa o próximo meio km cheio.
    const kmAjustado = km <= 1 ? 1 : Math.floor(km * 2) / 2;

    let e;
    if (kmAjustado <= 1) e = 8;
    else if (kmAjustado <= 12) e = 8 + (kmAjustado - 1) * 2;
    else if (kmAjustado <= 20) e = 30 + (kmAjustado - 12) * 4;
    else e = 62 + (kmAjustado - 20) * 8;

    const m = Math.max(PISO_MOTOBOY, +(e * (1 - MARGEM_ADMIN_PCT)).toFixed(2));
    return {e: +e.toFixed(2), m: +m.toFixed(2)};
  }

  useEffect(()=>{
    if (abaEmp!=="registrar" || !empSel) return;
    if (empSel.modeloPrecificacao!=="km") {
      setDistanciaKmReg(null); setTaxaKmReg({e:0,m:0}); setErroCalculoReg(false); setCalcKmReg(false);
      return;
    }
    const rua = formRegistro.rua;
    const num = formRegistro.num;
    const bairro = formRegistro.bairro || Object.keys(empSel.taxas||{})[0] || "";
    if (!rua || !bairro) {
      setDistanciaKmReg(null); setTaxaKmReg({e:0,m:0}); setErroCalculoReg(false);
      return;
    }
    let cancelado = false;
    setCalcKmReg(true);
    setErroCalculoReg(false);
    setAvisoEnderecoImprecisoReg(null);
    (async()=>{
      try {
        // CORRIGIDO em 27/09/2026: mesma correção do Empresario.jsx — não manda
        // mais o bairro pro Google junto com a rua (evita o Google priorizar
        // o bairro digitado quando ele não bate com a rua real, dando
        // distância mais barata e errada).
        const enderecoDestino = `${rua}, ${num||""}, Ilhabela, SP, Brasil`;
        // Se o estabelecimento tem um endereço só pra calcular taxas, usa ele; senão o normal.
        const enderecoBaseTaxas = empSel.enderecoTaxas || empSel.enderecoEstab;
        const enderecoOrigem = enderecoBaseTaxas
          ? `${enderecoBaseTaxas}, Ilhabela, SP, Brasil`
          : `${empSel.bairro||""}, Ilhabela, SP, Brasil`;
        const resp = await fetch("/api/calcular-distancia", {
          method: "POST", headers: {"Content-Type":"application/json"},
          body: JSON.stringify({ origem: enderecoOrigem, destino: enderecoDestino, destinoAlt: bairro ? `${rua}, ${num||""}, ${bairro}, Ilhabela, SP, Brasil` : undefined, bairro }),
        });
        const data = await resp.json();
        if (!cancelado && data.ok) {
          setDistanciaKmReg(data.km.toFixed(1));
          setTaxaKmReg(calcularTaxaPorKmReg(data.km));
          if (data.enderecoImpreciso) setAvisoEnderecoImprecisoReg(data.enderecoEncontrado || null);
        } else if (!cancelado) {
          const resp2 = await fetch("/api/calcular-distancia", {
            method: "POST", headers: {"Content-Type":"application/json"},
            body: JSON.stringify({ origem: enderecoOrigem, destino: `${bairro}, Ilhabela, SP, Brasil` }),
          });
          const data2 = await resp2.json();
          if (!cancelado && data2.ok) {
            setDistanciaKmReg(data2.km.toFixed(1));
            setTaxaKmReg(calcularTaxaPorKmReg(data2.km));
          } else if (!cancelado) {
            setDistanciaKmReg(null); setErroCalculoReg(true);
          }
        }
      } catch(e) {
        console.log("Erro ao calcular distância (Registrar Entrega):", e);
        if (!cancelado) { setDistanciaKmReg(null); setErroCalculoReg(true); }
      } finally {
        if (!cancelado) setCalcKmReg(false);
      }
    })();
    return () => { cancelado = true; };
  }, [abaEmp, sel, formRegistro.rua, formRegistro.num, formRegistro.bairro, empSel?.modeloPrecificacao, empSel?.enderecoEstab, empSel?.enderecoTaxas, empSel?.bairro]);

  function abrirEmp(emp) { setSel(emp.id); setAbaEmp("geral"); setTaxasEdit(JSON.parse(JSON.stringify(emp.taxas||{}))); setTaxaSalva(false); }

  async function salvarTaxas() {
    await supabase.from("empresarios").update({taxas: taxasEdit}).eq("id", sel);
    setEmpresarios(p=>p.map(e=>e.id===sel?{...e,taxas:taxasEdit}:e));
    setTaxaSalva(true);
    setTimeout(()=>setTaxaSalva(false),3000);
  }

  function adicionarBairro() {
    const nome = novoBairro.trim();
    if (!nome) return;
    setTaxasEdit(p=>({...p,[nome]:{e:0,m:0}}));
    setNovoBairro("");
  }

  function excluirBairro(b) {
    setTaxasEdit(p=>{ const novo={...p}; delete novo[b]; return novo; });
  }

  function renomearBairro(bAntigo) {
    const novoNome = novoNomeBairro.trim();
    if (!novoNome || novoNome===bAntigo) { setBairroEditando(null); return; }
    setTaxasEdit(p=>{
      const novo={};
      Object.entries(p).forEach(([k,v])=>{ novo[k===bAntigo?novoNome:k]=v; });
      return novo;
    });
    setBairroEditando(null);
  }

  async function ativarGratis(id, meses) {
    let update = {};
    if (meses===0) update = {plano_gratis:false, data_fim_gratis:null};
    else if (meses===-1) update = {plano_gratis:true, data_fim_gratis:null, mensalidade_paga:true, bloqueado:false};
    else {
      const fim = new Date(); fim.setMonth(fim.getMonth()+meses);
      update = {plano_gratis:true, data_fim_gratis:dataLocalISO(fim), mensalidade_paga:true, bloqueado:false};
    }
    await supabase.from("empresarios").update(update).eq("id", id);
    setEmpresarios(p=>p.map(e=>{
      if (e.id!==id) return e;
      if (meses===0) return {...e,planoGratis:false,dataFimGratis:null};
      if (meses===-1) return {...e,planoGratis:true,dataFimGratis:"∞",mensalidadePaga:true,bloqueado:false};
      const fim = new Date(); fim.setMonth(fim.getMonth()+meses);
      return {...e,planoGratis:true,dataFimGratis:dataLocalISO(fim),mensalidadePaga:true,bloqueado:false};
    }));
  }

  // Marca de "conta de teste" (07/12/2026): só o Admin liga/desliga. Conta de teste só
  // enxerga/recebe pedidos de outras contas de teste e fica fora de cobranças e relatórios.
  async function alternarContaTeste(id) {
    const emp = empresarios.find(e=>e.id===id);
    if (!emp) return;
    const novo = !emp.contaTeste;
    const msg = novo
      ? `Marcar "${emp.nome}" como CONTA DE TESTE?\n\nOs pedidos dela só serão vistos por motoboys de teste e ela sai das cobranças e dos relatórios.`
      : `Tirar a marca de teste de "${emp.nome}"?\n\nEla volta a valer como estabelecimento real (pedidos para motoboys reais, cobranças e relatórios).`;
    if (!window.confirm(msg)) return;
    const { error } = await supabase.from("empresarios").update({conta_teste: novo}).eq("id", id);
    if (error) { alert("⚠️ Não consegui alterar a marca de teste: " + error.message); return; }
    setEmpresarios(p=>p.map(e=>e.id===id?{...e,contaTeste:novo}:e));
  }

  // Modo "só com crédito" (22/12/2026): a loja só consegue chamar motoboy se tiver crédito.
  // A trava fica no banco (trigger trg_exigir_credito); só o admin consegue mudar este interruptor.
  async function alternarSomenteCredito(id) {
    const emp = empresarios.find(e=>e.id===id);
    if (!emp) return;
    const novo = !emp.somenteCredito;
    const msg = novo
      ? `Colocar "${emp.nome}" no modo SÓ COM CRÉDITO?\n\nA loja só vai conseguir chamar motoboy se tiver crédito para a entrega. Acabou o crédito, ela recarrega para voltar a pedir. Não existe mais pagar no dia seguinte nem na segunda.\n\nAvise a loja antes.`
      : `Tirar "${emp.nome}" do modo SÓ COM CRÉDITO?\n\nEla volta a poder chamar motoboy e pagar no dia seguinte ou na segunda-feira, conforme o plano dela.`;
    if (!window.confirm(msg)) return;
    const { error } = await supabase.from("empresarios").update({somente_credito: novo}).eq("id", id);
    if (error) { alert("⚠️ Não consegui alterar o modo de crédito: " + error.message); return; }
    setEmpresarios(p=>p.map(e=>e.id===id?{...e,somenteCredito:novo}:e));
  }

  async function toggleBloqueio(id) {
    const emp = empresarios.find(e=>e.id===id);
    await supabase.from("empresarios").update({bloqueado: !emp.bloqueado}).eq("id", id);
    setEmpresarios(p=>p.map(e=>e.id===id?{...e,bloqueado:!e.bloqueado}:e));
  }

  // Adicionado em 30/08/2026 — plano B2B "Prioridade Garantida" (R$20/dia).
  // Quando ativo, os pedidos desse estabelecimento passam na frente de
  // outros que estejam esperando o mesmo motoboy ao mesmo tempo.
  async function togglePrioridadePaga(id) {
    const emp = empresarios.find(e=>e.id===id);
    await supabase.from("empresarios").update({prioridade_paga: !emp.prioridadePaga}).eq("id", id);
    setEmpresarios(p=>p.map(e=>e.id===id?{...e,prioridadePaga:!e.prioridadePaga}:e));
  }

  async function mudarModeloPrecificacao(id, modelo) {
    const { error } = await supabase.from("empresarios").update({modelo_precificacao: modelo}).eq("id", id);
    if (error) {
      alert("❌ Erro ao salvar: " + error.message);
      return;
    }
    setEmpresarios(p=>p.map(e=>e.id===id?{...e,modeloPrecificacao:modelo}:e));
  }

  async function marcarMensalidade(id) {
    const agoraISO = new Date().toISOString();
    const { error } = await supabase.from("empresarios").update({mensalidade_paga:true, mensalidade_paga_em: agoraISO, bloqueado:false}).eq("id", id);
    if (error) {
      alert("❌ Erro ao salvar no banco de dados: " + error.message + "\n\nA mensalidade NÃO foi marcada como paga. Tenta de novo.");
      return;
    }
    setEmpresarios(p=>p.map(e=>e.id===id?{...e,mensalidadePaga:true,mensalidadePagaEm:agoraISO,bloqueado:false}:e));
  }

  async function atualizarValorPagoSemana(id, semanaChave, valor) {
    const emp = empresarios.find(e=>e.id===id);
    const novoPag = {...(emp.pagamentosSemanais||{}), [semanaChave]: valor};
    // CORRIGIDO em 01/09/2026: também grava taxa_semanal_paga_em = agora —
    // sem isso, o cron de bloqueio automático (que roda toda segunda 23h30)
    // nunca ficava sabendo que o pagamento foi marcado aqui, e podia
    // bloquear de novo o estabelecimento mesmo já tendo sido pago.
    const { error } = await supabase.from("empresarios").update({
      pagamentos_semanais: novoPag,
      taxa_semanal_paga_em: new Date().toISOString(),
    }).eq("id", id);
    if (error) {
      alert("❌ Erro ao salvar no banco de dados: " + error.message + "\n\nO valor NÃO foi salvo. Tenta de novo.");
      return;
    }
    setEmpresarios(p=>p.map(e=>e.id===id?{...e,pagamentosSemanais:novoPag,taxaSemanalPagaEm:new Date().toISOString()}:e));
  }

  async function marcarTaxaSemanalPaga(id, semanaChave, valorTotal) {
    await atualizarValorPagoSemana(id, semanaChave, valorTotal);
  }

  async function toggleDia(id, dia) {
    const emp = empresarios.find(e=>e.id===id);
    const novoPag = {...(emp.pagamentosDiarios||{}),[dia]:!emp.pagamentosDiarios?.[dia]};
    const { error } = await supabase.from("empresarios").update({pagamentos_diarios: novoPag}).eq("id", id);
    if (error) {
      alert("❌ Erro ao salvar o pagamento no banco de dados: " + error.message + "\n\nA marcação NÃO foi salva. Tenta de novo, e se continuar dando erro, me avisa.");
      return;
    }
    setEmpresarios(p=>p.map(e=>e.id===id?{...e,pagamentosDiarios:novoPag}:e));
  }

  async function cadastrar() {
    if (!form.nome.trim()) return;
    const t = {}; BAIRROS.forEach(b=>{t[b]={e:0,m:0};});
    const mg = parseInt(mesesGratis);
    let dataFim = null;
    if (mg>0) { const d=new Date(); d.setMonth(d.getMonth()+mg); dataFim=dataLocalISO(d); }
    const { data, error } = await supabase.from("empresarios").insert({
      nome: form.nome, telefone: form.tel, bairro: form.bairro.trim(),
      cnpj: form.cnpj, nome_dono: form.nomeDono, tel_dono: form.telDono,
      nome_socio: form.nomeSocio, tel_socio: form.telSocio,
      endereco_estabelecimento: form.enderecoEstab,
      horario_funcionamento: form.horarioFuncionamento,
      plano_pagamento: form.planoPagamento,
      plano_pagamento_motoboy: form.planoPagamentoMotoboy,
      plano_gratis: mg!==0, data_fim_gratis: mg===-1?null:dataFim,
      bloqueado: false, mensalidade_paga: mg!==0, pagamentos_diarios: {}, taxas: t,
      aprovado: true,
    }).select().single();
    if (!error && data) {
      setEmpresarios(p=>[...p,{
        id:data.id, nome:form.nome, tel:form.tel, bairro:form.bairro.trim(),
        cnpj:form.cnpj, nomeDono:form.nomeDono, telDono:form.telDono,
        nomeSocio:form.nomeSocio, telSocio:form.telSocio, enderecoEstab:form.enderecoEstab,
        horarioFuncionamento:form.horarioFuncionamento,
        planoPagamento:form.planoPagamento, planoPagamentoMotoboy:form.planoPagamentoMotoboy,
        planoGratis:mg!==0, dataFimGratis:mg===-1?"∞":dataFim,
        bloqueado:false, mensalidadePaga:mg!==0, pagamentosDiarios:{}, taxas:t,
      }]);
    }
    setModalCad(false); setForm(FVAZIO); setMesesGratis("0");
  }

  function totalSemana(emp) {
    const segundaAtual2 = segundaFeiraDaSemana(new Date());
    const ents = historico.filter(e=>e.empresarioId===emp.id&&e.status==="Entregue"&&e.semana===segundaAtual2&&!e.repasePago);
    const taxas = ents.reduce((s,e)=>s+e.cobravelEmp,0);
    const valorPlano = emp.planoPagamento==="mensal" ? MENSALIDADE*4 : MENSALIDADE;
    const mens = emp.planoGratis||emp.mensalidadePaga?0:valorPlano;
    return {taxas:+taxas.toFixed(2), mensalidade:mens, total:+(taxas+mens).toFixed(2), qtd:ents.length};
  }

  function motivoInadimplencia(emp) {
    if (emp.planoGratis) return null;
    const m = [];
    if (!emp.mensalidadePaga) m.push("mensalidade não paga");
    if (emp.planoPagamentoMotoboy==="diario") {
      const diasComEntregaEmp = [...new Set(
        historico.filter(e=>e.empresarioId===emp.id&&e.status==="Entregue").map(e=>e.data)
      )];
      const pend = diasComEntregaEmp.filter(d=>!emp.pagamentosDiarios?.[d]);
      if (pend.length>0) m.push(`${pend.length} dia(s) de taxas pendentes`);
    }
    return m.length>0 ? m.join(" · ") : null;
  }

  const bloqueados = empresarios.filter(e=>e.bloqueado).length;
  const inadimplentes = empresarios.filter(e=>!e.contaTeste&&!e.mensalidadePaga&&!e.planoGratis).length;
  // Lista já com os dois filtros aplicados: nome (busca) + bloqueado (quando o
  // filtro "só bloqueados" está ativo). Numa variável só, pra não repetir a
  // mesma expressão de filtro em vários lugares do JSX abaixo.
  const empresariosFiltrados = empresarios
    .filter(emp=>normalizarTexto(emp.nome).includes(normalizarTexto(buscaEstab)))
    .filter(emp=>!somenteBloqueados || emp.bloqueado);

  const hojeEhSegunda = new Date().getDay() === 1;
  const paraCobrar = empresarios.filter(e=>
    !e.contaTeste && e.planoPagamento==="semanal" && !e.planoGratis && !e.mensalidadePaga && !hojeEhSegunda
  );

  function mensagemCobranca(emp) {
    const primeiroNome = (emp.nomeDono || emp.nome || "").split(" ")[0];
    return `Olá${primeiroNome?" "+primeiroNome:""}! Passando pra lembrar que a mensalidade semanal do MotoFast (R$${MENSALIDADE}) do ${emp.nome} venceu segunda-feira e ainda consta em aberto. Pra evitar o bloqueio automático da conta, pode regularizar o quanto antes? Qualquer dúvida, é só chamar por aqui. 🙏`;
  }

  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14,flexWrap:"wrap",gap:10}}>
        <div>
          <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>🏪 Estabelecimentos</div>
          <div style={{color:"#6b7280",fontSize:13}}>
            {empresarios.length} cadastrados
            {bloqueados>0 && <span style={{color:"#ef4444",fontWeight:700,marginLeft:10}}>⛔ {bloqueados} bloqueado(s)</span>}
            {inadimplentes>0 && <span style={{color:"#fbbf24",fontWeight:700,marginLeft:10}}>⚠️ {inadimplentes} inadimplente(s)</span>}
          </div>
        </div>
        <Btn onClick={()=>setModalCad(true)}>+ Cadastrar Estabelecimento</Btn>
      </div>

      <div style={{position:"relative",marginBottom:14}}>
        <input value={buscaEstab} onChange={e=>setBuscaEstab(e.target.value)} placeholder="🔍 Buscar estabelecimento pelo nome..."
          style={{background:"#0f172a",border:"1px solid #374151",borderRadius:10,color:"#f9fafb",padding:"11px 16px",width:"100%",fontSize:14,outline:"none",boxSizing:"border-box"}}/>
      </div>

      {paraCobrar.length>0 && (
        <Card style={{marginBottom:14,background:"#1a0a0a",border:"1px solid #ef4444"}}>
          <div style={{color:"#f87171",fontWeight:800,fontSize:14,marginBottom:4}}>📞 Cobrança pendente — {paraCobrar.length} estabelecimento{paraCobrar.length!==1?"s":""}</div>
          <div style={{color:"#9ca3af",fontSize:12,marginBottom:12}}>Não pagaram a mensalidade semanal (venceu segunda-feira)</div>
          {paraCobrar.map(emp=>(
            <div key={emp.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",background:"#0f172a",borderRadius:8,padding:"10px 14px",marginBottom:8,flexWrap:"wrap",gap:8}}>
              <div>
                <div style={{color:"#f9fafb",fontWeight:700,fontSize:14}}>{emp.nome}</div>
                <div style={{color:"#6b7280",fontSize:12}}>👤 {emp.nomeDono||"—"} · R${MENSALIDADE} pendente</div>
              </div>
              <a href={`https://wa.me/55${(emp.telDono||emp.tel||"").replace(/\D/g,"")}?text=${encodeURIComponent(mensagemCobranca(emp))}`}
                target="_blank" rel="noreferrer"
                style={{background:"#10b981",color:"#fff",padding:"8px 14px",borderRadius:8,fontSize:12,fontWeight:700,textDecoration:"none",whiteSpace:"nowrap"}}>
                💬 Cobrar no WhatsApp
              </a>
            </div>
          ))}
        </Card>
      )}

      <div style={{background:"#1a1000",border:"1px solid #f59e0b",borderRadius:10,padding:"11px 16px",marginBottom:14}}>
        <span style={{color:"#fbbf24",fontWeight:700,fontSize:13}}>🔒 Cobrança toda segunda · Bloqueio automático toda terça às 23h30 se não pagar · Mensalidade R${MENSALIDADE}/semana</span>
      </div>

      {/* Chip do filtro "só bloqueados" — só aparece quando ativo, com botão pra limpar
          e voltar a ver todos. Fica logo acima da lista, sem sumir do lugar do botão
          que ativou ele (esse continua lá em cima, do lado de "Meu lucro"). */}
      {somenteBloqueados && (
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",background:"#3d1010",border:"1px solid #ef4444",borderRadius:10,padding:"10px 16px",marginBottom:14}}>
          <span style={{color:"#f87171",fontWeight:700,fontSize:13}}>⛔ Mostrando somente estabelecimentos bloqueados</span>
          <button onClick={()=>setSomenteBloqueados(false)} style={{background:"#1f2937",border:"1px solid #374151",borderRadius:8,color:"#9ca3af",padding:"5px 12px",cursor:"pointer",fontSize:12,fontWeight:700}}>✕ Ver todos</button>
        </div>
      )}

      {empresarios.length===0 && (
        <Card style={{textAlign:"center",padding:30}}>
          <div style={{color:"#4b5563",fontSize:14}}>Nenhum estabelecimento aprovado ainda.</div>
        </Card>
      )}

      {empresarios.length>0 && empresariosFiltrados.length===0 && (
        <Card style={{textAlign:"center",padding:30}}>
          <div style={{color:"#4b5563",fontSize:14}}>{somenteBloqueados ? "Nenhum estabelecimento bloqueado no momento." : "Nenhum estabelecimento encontrado com esse nome."}</div>
        </Card>
      )}

      {empresariosFiltrados.map(emp=>{
        const ts = totalSemana(emp);
        const motInad = motivoInadimplencia(emp);
        const borda = emp.bloqueado?"1px solid #ef4444":(motInad?"1px solid #f59e0b":"1px solid #1f2937");
        return (
          <Card key={emp.id} style={{marginBottom:10,border:borda}}>
            <div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap"}}>
              <div style={{flex:1,minWidth:180}}>
                <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4,flexWrap:"wrap"}}>
                  <span style={{color:"#f9fafb",fontWeight:800,fontSize:15}}>{emp.nome}</span>
                  {emp.contaTeste && <Tag label="🧪 TESTE" cor="#f59e0b"/>}
                  {emp.somenteCredito && <Tag label="💰 SÓ CRÉDITO" cor="#34d399"/>}
                  {emp.bloqueado ? <Tag label="⛔ BLOQUEADO" cor="#ef4444"/> : emp.planoGratis ? <Tag label="🎁 Grátis" cor="#a78bfa"/> : <Tag label="✅ Ativo" cor="#34d399"/>}
                  <Tag label={emp.planoPagamento==="mensal"?"🗓️ Mensal":"📋 Semanal"} cor="#60a5fa"/>
                  <Tag label={(emp.modeloPrecificacao||"km")==="bairro"?"🗺️ Por bairro":"📍 Por km"} cor={(emp.modeloPrecificacao||"km")==="bairro"?"#a78bfa":"#34d399"}/>
                </div>
                <div style={{color:"#6b7280",fontSize:12}}>📍 {emp.bairro} · 📞 {emp.tel}</div>
                {emp.horarioFuncionamento
                  ? <div style={{color:"#60a5fa",fontSize:12,marginTop:2}}>🕐 {emp.horarioFuncionamento}</div>
                  : <div style={{color:"#f59e0b",fontSize:12,marginTop:2}}>⚠️ Horário de funcionamento não cadastrado</div>}
                {emp.enderecoEstab && <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>🏠 {emp.enderecoEstab}</div>}
                {emp.cnpj && <div style={{color:"#4b5563",fontSize:11,marginTop:1}}>CNPJ: {emp.cnpj}</div>}
                {emp.nomeDono && <div style={{color:"#4b5563",fontSize:11,marginTop:1}}>👤 Dono: {emp.nomeDono}{emp.telDono?` · 📞 ${emp.telDono}`:""}</div>}
                {emp.nomeSocio && <div style={{color:"#4b5563",fontSize:11,marginTop:1}}>👥 Sócio: {emp.nomeSocio}{emp.telSocio?` · 📞 ${emp.telSocio}`:""}</div>}
                <div style={{color:"#4b5563",fontSize:11,marginTop:1}}>
                  {emp.aprovadoEm
                    ? `✅ Na plataforma desde ${new Date(emp.aprovadoEm).toLocaleDateString("pt-BR")}`
                    : "⏳ Ainda não aprovado"}
                </div>
                {(()=>{
                  const meta = 40;
                  const atual = emp.entregasMes || 0;
                  const pct = Math.min((atual/meta)*100, 100);
                  const bateu = atual >= meta;
                  return (
                    <div style={{marginTop:6}}>
                      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:3}}>
                        <span style={{color: bateu?"#f59e0b":"#6b7280", fontSize:11, fontWeight:700}}>
                          {bateu ? "🏆 Meta batida — cobrar mensalidade!" : `📦 ${atual}/${meta} entregas este mês`}
                        </span>
                        <span style={{color: bateu?"#f59e0b":"#4b5563", fontSize:10}}>
                          {bateu ? "✅ Acima de 40" : `faltam ${meta-atual}`}
                        </span>
                      </div>
                      <div style={{background:"#1f2937",borderRadius:4,height:5}}>
                        <div style={{
                          background: bateu?"#f59e0b":"#3b82f6",
                          borderRadius:4, height:5,
                          width:`${pct}%`,
                          transition:"width 0.5s"
                        }}/>
                      </div>
                    </div>
                  );
                })()}

                {emp.planoGratis && emp.dataFimGratis && emp.dataFimGratis !== "∞" && (()=>{
                  const d = new Date(emp.dataFimGratis+"T12:00:00");
                  const hoje = new Date();
                  const diffMs = d - hoje;
                  const diffDias = Math.ceil(diffMs/(1000*60*60*24));
                  const meses = Math.round(diffDias/30);
                  const dataFmt = d.toLocaleDateString("pt-BR");
                  const label = meses>=3?"3 meses grátis":meses>=2?"2 meses grátis":meses>=1?"1 mês grátis":"período grátis";
                  return <div style={{color:"#a78bfa",fontSize:12,marginTop:2}}>🎁 {label} — até {dataFmt}</div>;
                })()}
                {emp.planoGratis && emp.dataFimGratis === "∞" && <div style={{color:"#a78bfa",fontSize:12,marginTop:2}}>♾️ Sempre grátis</div>}
                {!emp.planoGratis && !emp.mensalidadePaga && <div style={{color:"#ef4444",fontSize:12,marginTop:2,fontWeight:700}}>🔴 Período grátis encerrado — cobrar mensalidade!</div>}
                {motInad && emp.mensalidadePaga !== false && <div style={{color:"#fbbf24",fontSize:12,marginTop:2}}>⚠️ Inadimplente: {motInad}</div>}
              </div>
              <div style={{display:"flex",gap:12,flexWrap:"wrap",alignItems:"center"}}>
                <div style={{textAlign:"center"}}><div style={{color:"#60a5fa",fontWeight:700,fontSize:16}}>R${ts.taxas}</div><div style={{color:"#6b7280",fontSize:10}}>taxas semana</div></div>
                <div style={{textAlign:"center"}}><div style={{color:emp.planoGratis||emp.mensalidadePaga?"#34d399":"#ef4444",fontWeight:700,fontSize:13}}>{emp.planoGratis?"🎁 Grátis":emp.mensalidadePaga?"✅ Pago":`❌ R$${MENSALIDADE}`}</div><div style={{color:"#6b7280",fontSize:10}}>mensalidade</div></div>
                <div style={{textAlign:"center"}}><div style={{color:"#a78bfa",fontWeight:900,fontSize:20}}>R${ts.total}</div><div style={{color:"#6b7280",fontSize:10}}>total a cobrar</div></div>
              </div>
              <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                {emp.planoGratis ? (
                  <Btn small cor="amarelo" onClick={()=>ativarGratis(emp.id,0)}>💰 Ativar cobrança</Btn>
                ) : (
                  <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
                    <Btn small cor="roxo" onClick={()=>ativarGratis(emp.id,1)}>🎁 1 mês</Btn>
                    <Btn small cor="roxo" onClick={()=>ativarGratis(emp.id,2)}>🎁 2 meses</Btn>
                    <Btn small cor="roxo" onClick={()=>ativarGratis(emp.id,3)}>🎁 3 meses</Btn>
                    <Btn small cor="roxo" onClick={()=>ativarGratis(emp.id,-1)}>♾️ Sempre</Btn>
                  </div>
                )}
                {!emp.mensalidadePaga&&!emp.planoGratis && <Btn small cor="amarelo" onClick={()=>marcarMensalidade(emp.id)}>💰 Mensalidade paga</Btn>}
                <Btn small cor={emp.prioridadePaga?"roxo":"cinza"} onClick={()=>togglePrioridadePaga(emp.id)}>{emp.prioridadePaga?"⭐ Prioridade Ativa":"⭐ Ativar Prioridade"}</Btn>
                <Btn small cor={emp.bloqueado?"verde":"perigo"} onClick={()=>toggleBloqueio(emp.id)}>{emp.bloqueado?"🔓 Desbloquear":"⛔ Bloquear"}</Btn>
                <Btn small cor="cinza" onClick={()=>abrirEmp(emp)}>⚙️ Gerenciar</Btn>
                <Btn small cor={emp.somenteCredito?"verde":"cinza"} onClick={()=>alternarSomenteCredito(emp.id)}>💰 {emp.somenteCredito?"Tirar modo só crédito":"Só com crédito"}</Btn>
                <Btn small cor={emp.contaTeste?"amarelo":"cinza"} onClick={()=>alternarContaTeste(emp.id)}>🧪 {emp.contaTeste?"Tirar marca de teste":"Marcar como teste"}</Btn>
              </div>
            </div>
          </Card>
        );
      })}

      {sel && empSel && (
        <Overlay onClose={()=>setSel(null)} maxW={660}>
          <OvHeader titulo={empSel.nome} sub={`📍 ${empSel.bairro} · 📞 ${empSel.tel}`} onClose={()=>setSel(null)}/>
          <div style={{display:"flex",gap:0,marginBottom:16,borderBottom:"1px solid #1f2937"}}>
            {[["geral","📊 Visão Geral"],["porDia","📅 Por Dia"],["registrar","➕ Registrar Entrega"],["pagamentos","💰 Pagamentos"],["taxas","🗺️ Taxas"]].map(([id,label])=>(
              <button key={id} onClick={()=>setAbaEmp(id)} style={{background:"transparent",border:"none",borderBottom:abaEmp===id?"2px solid #34d399":"2px solid transparent",color:abaEmp===id?"#34d399":"#6b7280",padding:"8px 16px",cursor:"pointer",fontWeight:700,fontSize:13}}>{label}</button>
            ))}
          </div>

          {abaEmp==="geral" && (
            <div>
              <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:14}}>
                <Stat label="Taxas semana" value={`R$${totalSemana(empSel).taxas}`} cor="#60a5fa"/>
                <Stat label="Mensalidade" value={empSel.planoGratis?"🎁 Grátis":empSel.mensalidadePaga?"✅ Paga":"❌ Pendente"} cor={empSel.planoGratis?"#a78bfa":empSel.mensalidadePaga?"#34d399":"#ef4444"}/>
                <Stat label="Total a cobrar" value={`R$${totalSemana(empSel).total}`} cor="#a78bfa"/>
              </div>
              <Card style={{marginBottom:14,padding:"14px 16px",background:"#0f172a"}}>
                <SectionTitle>✏️ Nome do Estabelecimento</SectionTitle>
                <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                  <input
                    defaultValue={empSel.nome}
                    id={`nome-emp-${empSel.id}`}
                    placeholder="Nome do estabelecimento"
                    style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",flex:1,minWidth:180,fontSize:14,outline:"none"}}
                  />
                  <button onClick={async()=>{
                    const val = document.getElementById(`nome-emp-${empSel.id}`).value.trim();
                    if (!val) return;
                    await supabase.from("empresarios").update({nome:val}).eq("id",empSel.id);
                    setEmpresarios(p=>p.map(e=>e.id===empSel.id?{...e,nome:val}:e));
                  }} style={{padding:"9px 16px",borderRadius:8,background:"#10b981",border:"none",color:"#fff",fontWeight:700,fontSize:13,cursor:"pointer"}}>
                    💾 Salvar
                  </button>
                </div>
              </Card>
              {/* Taxa de chamado: só aparece pra quem tem esse valor definido */}
              {empSel.taxaChamado > 0 && <ChamadasMotoboyCard empresaId={empSel.id} valor={empSel.taxaChamado}/>}
              <Card style={{marginBottom:14,padding:"14px 16px",background:"#0f172a"}}>
                <SectionTitle>📋 Dados Cadastrais</SectionTitle>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
                  {[["CNPJ",empSel.cnpj],["Telefone",empSel.tel],["Endereço (retirada)",empSel.enderecoEstab],...(empSel.enderecoTaxas?[["Endereço p/ taxas",empSel.enderecoTaxas]]:[]),["Bairro",empSel.bairro],["Dono",empSel.nomeDono],["Tel. Dono",empSel.telDono],["Sócio",empSel.nomeSocio||"—"],["Tel. Sócio",empSel.telSocio||"—"]].map(([l,v])=>(
                    <div key={l}><div style={{color:"#4b5563",fontSize:11}}>{l}</div><div style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{v||"—"}</div></div>
                  ))}
                </div>
              </Card>
              <Card style={{marginBottom:14,padding:"14px 16px",background:"#0f172a"}}>
                <SectionTitle>💰 Como calcular a taxa de entrega</SectionTitle>
                <div style={{color:"#6b7280",fontSize:12,marginBottom:10}}>
                  Define se esse estabelecimento cobra pela distância real (calculada automaticamente) ou por uma tabela fixa de bairros (configurada na aba "🗺️ Taxas").
                </div>
                <div style={{display:"flex",gap:8}}>
                  {[["km","📍 Por km (distância real)"],["bairro","🗺️ Por bairro (tabela fixa)"]].map(([val,label])=>(
                    <button key={val} onClick={()=>mudarModeloPrecificacao(empSel.id,val)} style={{flex:1,padding:"10px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,
                      background:(empSel.modeloPrecificacao||"km")===val?"#0d3d2e":"#111827",
                      border:(empSel.modeloPrecificacao||"km")===val?"2px solid #34d399":"2px solid #1f2937",
                      color:(empSel.modeloPrecificacao||"km")===val?"#34d399":"#6b7280"}}>
                      {label} {(empSel.modeloPrecificacao||"km")===val?"✅":""}
                    </button>
                  ))}
                </div>
              </Card>
              <Card style={{marginBottom:14,padding:"14px 16px",background:empSel.horarioFuncionamento?"#0f172a":"#1a1000",border:empSel.horarioFuncionamento?"1px solid #1f2937":"1px solid #f59e0b"}}>
                <SectionTitle>🕐 Horário de Funcionamento</SectionTitle>
                <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                  <input
                    defaultValue={empSel.horarioFuncionamento}
                    id={`horario-func-${empSel.id}`}
                    placeholder="Ex: 08:00 às 18:00"
                    style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",flex:1,minWidth:180,fontSize:14,outline:"none"}}
                  />
                  <button onClick={async()=>{
                    const val = document.getElementById(`horario-func-${empSel.id}`).value.trim();
                    await supabase.from("empresarios").update({horario_funcionamento:val}).eq("id",empSel.id);
                    setEmpresarios(p=>p.map(e=>e.id===empSel.id?{...e,horarioFuncionamento:val}:e));
                  }} style={{padding:"9px 16px",borderRadius:8,background:"#10b981",border:"none",color:"#fff",fontWeight:700,fontSize:13,cursor:"pointer"}}>
                    💾 Salvar
                  </button>
                </div>
                {!empSel.horarioFuncionamento && <div style={{color:"#fbbf24",fontSize:11,marginTop:6}}>⚠️ Sem horário cadastrado — preencha para seu controle interno</div>}
              </Card>
              <Card style={{marginBottom:14,padding:"14px 16px",background:"#0f172a"}}>
                <SectionTitle>🔑 Redefinir Senha</SectionTitle>
                <div style={{color:"#6b7280",fontSize:11,marginBottom:8}}>Use quando o empresário esquecer a senha e não conseguir entrar</div>
                <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                  <input
                    type="text"
                    placeholder="Nova senha (mín. 6 caracteres)"
                    id={`nova-senha-emp-${empSel.id}`}
                    style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",flex:1,minWidth:180,fontSize:14,outline:"none"}}
                  />
                  <button onClick={async()=>{
                    const campo = document.getElementById(`nova-senha-emp-${empSel.id}`);
                    const senha = campo.value.trim();
                    if (senha.length < 6) { alert("A senha precisa ter pelo menos 6 caracteres."); return; }
                    const resp = await fetch("/api/redefinir-senha", {
                      method: "POST",
                      headers: {"Content-Type":"application/json", "Authorization": "Bearer " + (await tokenDoAdmin())},
                      body: JSON.stringify({ userId: empSel.userId, novaSenha: senha }),
                    });
                    const data = await resp.json();
                    if (data.success) { alert("✅ Senha redefinida! Já pode passar essa senha nova pro empresário."); campo.value=""; }
                    else { alert("❌ Erro ao redefinir: " + (data.error||"desconhecido")); }
                  }} style={{padding:"9px 16px",borderRadius:8,background:"#7c3aed",border:"none",color:"#fff",fontWeight:700,fontSize:13,cursor:"pointer"}}>
                    🔑 Redefinir
                  </button>
                </div>
              </Card>
              <Card style={{padding:"14px 16px",background:"#0f172a"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                  <div style={{color:empSel.bloqueado?"#ef4444":"#34d399",fontWeight:700,fontSize:14}}>{empSel.bloqueado?"⛔ BLOQUEADO":"✅ Ativo"}</div>
                  <Btn small cor={empSel.bloqueado?"verde":"perigo"} onClick={()=>toggleBloqueio(empSel.id)}>{empSel.bloqueado?"🔓 Desbloquear":"⛔ Bloquear"}</Btn>
                </div>
                {!empSel.mensalidadePaga&&!empSel.planoGratis && <Btn cor="amarelo" full onClick={()=>marcarMensalidade(empSel.id)}>💰 Confirmar pagamento R${empSel.planoPagamento==="mensal"?MENSALIDADE*4:MENSALIDADE}</Btn>}
                {!empSel.planoGratis && (
                  <div style={{marginTop:10}}>
                    <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,marginBottom:8}}>🎁 Conceder período grátis:</div>
                    <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                      <Btn small cor="roxo" onClick={()=>{ativarGratis(empSel.id,1);setSel(null);}}>🎁 1 mês</Btn>
                      <Btn small cor="roxo" onClick={()=>{ativarGratis(empSel.id,2);setSel(null);}}>🎁 2 meses</Btn>
                      <Btn small cor="roxo" onClick={()=>{ativarGratis(empSel.id,3);setSel(null);}}>🎁 3 meses</Btn>
                      <Btn small cor="roxo" onClick={()=>{ativarGratis(empSel.id,-1);setSel(null);}}>♾️ Sempre grátis</Btn>
                    </div>
                  </div>
                )}
                {empSel.planoGratis && (
                  <div style={{marginTop:10}}>
                    <Btn cor="amarelo" full onClick={()=>{ativarGratis(empSel.id,0);setSel(null);}}>💰 Encerrar período grátis — ativar cobrança</Btn>
                  </div>
                )}
              </Card>
            </div>
          )}

          {abaEmp==="porDia" && (()=>{
            const entregasDia = historico.filter(e=>e.empresarioId===empSel.id&&e.status==="Entregue"&&e.data===dataSelecionadaEmp);
            const totalDia = entregasDia.reduce((s,e)=>s+e.cobravelEmp,0);
            const dataFmt = new Date(dataSelecionadaEmp+"T12:00:00").toLocaleDateString("pt-BR");
            const hojeISO = dataLocalISO();
            const ontemISO = (()=>{ const d=new Date(); d.setDate(d.getDate()-1); return dataLocalISO(d); })();
            const planoDiarioEmp = empSel.planoPagamentoMotoboy === "diario";
            function statusDoDiaEmp(data) {
              if (planoDiarioEmp) {
                if (empSel.pagamentosDiarios?.[data]) return "pago";
                // dia em que TODAS as entregas foram pagas com crédito: está pago
                const doDiaEmp = historico.filter(e=>e.empresarioId===empSel.id&&e.status==="Entregue"&&e.data===data);
                if (doDiaEmp.length > 0 && doDiaEmp.every(e=>e.pagoComSaldo)) return "pago";
                return "pendente";
              }
              const semanaDoDia = segundaFeiraDaSemana(new Date(data+"T12:00:00"));
              const totalSemanaDoDia = historico.filter(e=>e.empresarioId===empSel.id&&e.status==="Entregue"&&e.semana===semanaDoDia).reduce((s,e)=>s+e.cobravelEmp,0);
              const pagoSemanaDoDia = empSel.pagamentosSemanais?.[semanaDoDia] || 0;
              return (totalSemanaDoDia - pagoSemanaDoDia <= 0.001) ? "pago" : "pendente";
            }
            const statusDataSelecionadaEmp = statusDoDiaEmp(dataSelecionadaEmp);

            const semanaChaveEmp = segundaFeiraDaSemana(new Date(dataSelecionadaEmp+"T12:00:00"));
            function fmtDiaMesEmp(iso) {
              const d = new Date(iso+"T12:00:00");
              return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}`;
            }
            const fimSemanaEmp = (()=>{ const d=new Date(semanaChaveEmp+"T12:00:00"); d.setDate(d.getDate()+6); return dataLocalISO(d); })();

            const porSemanaMap = {};
            if (!planoDiarioEmp) {
              historico.filter(e=>e.empresarioId===empSel.id&&e.status==="Entregue").forEach(e=>{
                if (!porSemanaMap[e.semana]) porSemanaMap[e.semana] = {qtd:0, total:0};
                porSemanaMap[e.semana].qtd++;
                porSemanaMap[e.semana].total += e.cobravelEmp;
              });
            }
            const semanasOrdenadas = Object.entries(porSemanaMap).sort((a,b)=>b[0].localeCompare(a[0]));

            let entregasSemanaPendentesEmp, totalSemanaPendenteEmp;
            if (planoDiarioEmp) {
              entregasSemanaPendentesEmp = historico.filter(e=>e.empresarioId===empSel.id&&e.status==="Entregue"&&!e.pagoComSaldo&&!empSel.pagamentosDiarios?.[e.data]);
              totalSemanaPendenteEmp = entregasSemanaPendentesEmp.reduce((s,e)=>s+e.cobravelEmp,0);
            } else {
              entregasSemanaPendentesEmp = [];
              totalSemanaPendenteEmp = semanasOrdenadas.reduce((s,[semana,info])=>{
                const pago = empSel.pagamentosSemanais?.[semana] || 0;
                return s + Math.max(0, info.total - pago);
              }, 0);
            }

            const porDia = {};
            historico.filter(e=>e.empresarioId===empSel.id&&e.status==="Entregue").forEach(e=>{
              if (!porDia[e.data]) porDia[e.data] = {qtd:0, total:0};
              porDia[e.data].qtd++;
              porDia[e.data].total += e.cobravelEmp;
            });
            const diasOrdenados = Object.entries(porDia).sort((a,b)=>b[0].localeCompare(a[0]));

            return (
              <div>
                <Card style={{marginBottom:14,background:"#0d3d2e",border:"1px solid #34d399"}}>
                  <SectionTitle>💰 Taxas por dia — {empSel.nome}</SectionTitle>
                  <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginBottom:14}}>
                    <input type="date" value={dataSelecionadaEmp} onChange={e=>setDataSelecionadaEmp(e.target.value)}
                      style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",fontSize:14,outline:"none"}}/>
                    <button onClick={()=>setDataSelecionadaEmp(hojeISO)} style={{padding:"8px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12,background:dataSelecionadaEmp===hojeISO?"#0d3d2e":"#1f2937",border:dataSelecionadaEmp===hojeISO?"1px solid #34d399":"1px solid #374151",color:dataSelecionadaEmp===hojeISO?"#34d399":"#9ca3af"}}>Hoje</button>
                    <button onClick={()=>setDataSelecionadaEmp(ontemISO)} style={{padding:"8px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12,background:dataSelecionadaEmp===ontemISO?"#0d3d2e":"#1f2937",border:dataSelecionadaEmp===ontemISO?"1px solid #34d399":"1px solid #374151",color:dataSelecionadaEmp===ontemISO?"#34d399":"#9ca3af"}}>Ontem</button>
                  </div>
                  <div style={{color:"#6b7280",fontSize:12,marginBottom:4}}>{dataFmt}</div>
                  <div style={{color:"#34d399",fontSize:32,fontWeight:900}}>R${totalDia}</div>
                  <div style={{display:"flex",alignItems:"center",gap:8,marginTop:2,flexWrap:"wrap"}}>
                    <span style={{color:"#6b7280",fontSize:12}}>{entregasDia.length} entrega{entregasDia.length!==1?"s":""} nesta data</span>
                    {entregasDia.length>0 && statusDataSelecionadaEmp==="pago" && <Tag label="✅ Pago" cor="#34d399"/>}
                    {entregasDia.length>0 && statusDataSelecionadaEmp==="pendente" && <Tag label="⚠️ Pendente" cor="#fbbf24"/>}
                  </div>
                </Card>

                <Card style={{marginBottom:14,background:"#0d2a4a",border:"1px solid #60a5fa"}}>
                  <SectionTitle>💰 Falta receber (tudo pendente)</SectionTitle>
                  <div style={{color:totalSemanaPendenteEmp>0?"#60a5fa":"#34d399",fontSize:32,fontWeight:900}}>R${totalSemanaPendenteEmp.toFixed(2)}</div>
                  {totalSemanaPendenteEmp>0 ? (
                    planoDiarioEmp ? (
                      <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>{entregasSemanaPendentesEmp.length} entrega{entregasSemanaPendentesEmp.length!==1?"s":""} ainda pendente{entregasSemanaPendentesEmp.length!==1?"s":""} no total</div>
                    ) : (
                      <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>{semanasOrdenadas.filter(([s,i])=>Math.max(0,i.total-(empSel.pagamentosSemanais?.[s]||0))>0).length} semana(s) com saldo pendente</div>
                    )
                  ) : (
                    <div style={{color:"#34d399",fontSize:12,marginTop:2}}>✅ Tudo pago</div>
                  )}
                </Card>

                {!planoDiarioEmp && semanasOrdenadas.length>0 && (
                  <Card style={{marginBottom:14}}>
                    <SectionTitle>📅 Semanas anteriores</SectionTitle>
                    {semanasOrdenadas.slice(0,20).map(([semana,info])=>{
                      const pago = empSel.pagamentosSemanais?.[semana] || 0;
                      const pendenteSemana = Math.max(0, info.total-pago);
                      const fimSemanaLista = (()=>{ const d=new Date(semana+"T12:00:00"); d.setDate(d.getDate()+6); return dataLocalISO(d); })();
                      const inputIdLista = `valor-pago-lista-${empSel.id}-${semana}`;
                      return (
                        <div key={semana} style={{background:pendenteSemana<=0?"#0d3d2e":"#0f172a",border:pendenteSemana<=0?"1px solid #34d399":"1px solid #1f2937",borderRadius:8,padding:"10px 14px",marginBottom:8}}>
                          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:6,marginBottom:6}}>
                            <span style={{color:"#d1d5db",fontSize:13,fontWeight:600}}>{fmtDiaMesEmp(semana)} a {fmtDiaMesEmp(fimSemanaLista)}</span>
                            <span style={{color:"#6b7280",fontSize:12}}>{info.qtd} entrega{info.qtd!==1?"s":""} · total R${info.total.toFixed(2)}</span>
                            {pendenteSemana<=0 ? <Tag label="✅ Pago" cor="#34d399"/> : <Tag label={`⚠️ Falta R$${pendenteSemana.toFixed(2)}`} cor="#fbbf24"/>}
                          </div>
                          <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                            <span style={{color:"#6b7280",fontSize:11}}>Valor pago:</span>
                            <input id={inputIdLista} type="number" defaultValue={pago||""} placeholder="0,00"
                              style={{background:"#111827",border:"1px solid #374151",borderRadius:6,color:"#f9fafb",padding:"6px 10px",width:90,fontSize:13,outline:"none"}}/>
                            <button onClick={()=>{
                              const val = parseFloat(document.getElementById(inputIdLista).value) || 0;
                              atualizarValorPagoSemana(empSel.id, semana, val);
                            }} style={{padding:"6px 12px",borderRadius:6,background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",fontWeight:700,fontSize:11,cursor:"pointer"}}>
                              💾 Salvar
                            </button>
                            {pendenteSemana>0 && (
                              <button onClick={()=>atualizarValorPagoSemana(empSel.id, semana, info.total)}
                                style={{padding:"6px 12px",borderRadius:6,background:"#0d3d2e",border:"1px solid #34d399",color:"#34d399",fontWeight:700,fontSize:11,cursor:"pointer"}}>
                                ✅ Pagar tudo
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </Card>
                )}

                {entregasDia.length>0 && (
                  <Card style={{marginBottom:14}}>
                    <SectionTitle>Entregas de {dataFmt}</SectionTitle>
                    {entregasDia.map(e=>{
                      const mbEntrega = motoboys.find(m=>m.id===e.motoboyId);
                      return (
                      <div key={e.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"8px 0",borderBottom:"1px solid #1f2937"}}>
                        <div>
                          <span style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{e.clienteNome}</span>
                          <span style={{color:"#6b7280",fontSize:12,marginLeft:8}}>{e.bairro}</span>
                          <div style={{color:"#9ca3af",fontSize:11,marginTop:2}}>
                            🏍️ {mbEntrega?.nomeCompleto || "Motoboy não identificado"}
                          </div>
                          {/* Mesma linha do tempo que o estabelecimento vê no histórico dele */}
                          <div style={{color:"#6b7280",fontSize:11,marginTop:3,lineHeight:1.5}}>
                            {e.horaChamou && <>🕐 chamou {e.horaChamou}</>}
                            {e.horaAceite && (e.adicionadoCorrida
                              ? <> · entrou numa corrida que o motoboy já estava fazendo</>
                              : <> · aceitou {e.horaAceite}</>)}
                            {e.horaChegou && <> · chegou na loja {e.horaChegou}</>}
                            {e.horaSaida && e.horaSaida !== "—" && <> · saiu {e.horaSaida}</>}
                            {e.horaEntrega && e.horaEntrega !== "—" && <> · entregou {e.horaEntrega}</>}
                          </div>
                          {(e.minutosEspera!=null || e.minutosAteChegar!=null || e.minutosNaLoja!=null || e.minutosAteCliente!=null) && (
                            <div style={{color:"#6b7280",fontSize:11,lineHeight:1.5}}>
                              {e.minutosEspera!=null && !e.adicionadoCorrida && <>⏳ esperou motoboy <b style={{color:"#d1d5db"}}>{duracaoAdm(e.minutosEspera)}</b></>}
                              {e.minutosAteChegar!=null && <>{e.minutosEspera!=null && !e.adicionadoCorrida ? " · " : ""}🏪 até chegar <b style={{color:"#d1d5db"}}>{duracaoAdm(e.minutosAteChegar)}</b></>}
                              {e.minutosNaLoja!=null && <> · ⏱️ no balcão <b style={{color:"#d1d5db"}}>{duracaoAdm(e.minutosNaLoja)}</b></>}
                              {e.minutosAteCliente!=null && <> · 🚀 até o cliente <b style={{color:"#d1d5db"}}>{duracaoAdm(e.minutosAteCliente)}</b></>}
                            </div>
                          )}
                          {e.chegouLat != null && e.chegouLng != null && (
                            <a href={`https://www.google.com/maps?q=${e.chegouLat},${e.chegouLng}`} target="_blank" rel="noreferrer"
                              style={{color:"#60a5fa",fontSize:11,fontWeight:700,textDecoration:"none"}}>
                              📍 ver onde ele clicou "Cheguei na loja"
                            </a>
                          )}
                        </div>
                        <div style={{textAlign:"right"}}>
                          <div style={{color:"#60a5fa",fontWeight:700,fontSize:13}}>R${e.taxaEmpresario}{e.pagoComSaldo && <span style={{color:"#34d399",fontSize:10,fontWeight:800,marginLeft:6}}>💰 Paga com crédito</span>}</div>
                          {e.taxaChamado > 0 && <div style={{color:"#fbbf24",fontSize:10,fontWeight:700}}>inclui R${e.taxaChamado} de locação</div>}
                          {e.status==="Entregue" && (
                            <button onClick={()=>{ setRecalcE(e); setRecalcLink(""); setRecalcKm(""); setRecalcMsg(""); }}
                              style={{marginTop:4,padding:"3px 8px",borderRadius:6,background:"transparent",border:"1px solid #374151",color:"#9ca3af",fontSize:10,fontWeight:700,cursor:"pointer"}}>
                              🔧 Recalcular taxa
                            </button>
                          )}
                        </div>
                      </div>
                      );
                    })}
                  </Card>
                )}

                {recalcE && (() => {
                  const kmNum = parseFloat(String(recalcKm).replace(",", "."));
                  const base = Number.isFinite(kmNum) && kmNum > 0 ? calcularTaxaPorKmReg(kmNum) : null;
                  const chamado = Number(recalcE.taxaChamado) || 0;
                  const novo = base ? { e: +(base.e + chamado).toFixed(2), m: +(base.m + chamado).toFixed(2) } : null;
                  const origemTaxas = empSel.enderecoTaxas || empSel.enderecoEstab || "";
                  async function calcularPeloMapa() {
                    const c = extrairCoordenadasMaps(recalcLink);
                    if (!c || c.fora) { setRecalcMsg(c && c.fora ? "Essa localização está fora de Ilhabela." : "Não consegui ler o link. Cole o link completo do Google Maps (com as coordenadas) ou \"-23.81235, -45.352342\"."); return; }
                    if (!origemTaxas) { setRecalcMsg("Esse estabelecimento não tem endereço cadastrado para calcular."); return; }
                    setRecalcBusy(true); setRecalcMsg("");
                    try {
                      const r = await fetch("/api/calcular-distancia", { method: "POST", headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ origem: `${origemTaxas}, Ilhabela, SP, Brasil`, destinoLatLng: c }) });
                      const d = await r.json();
                      if (d.ok) { setRecalcKm(d.km.toFixed(1)); setRecalcMsg(`Distância de moto até o ponto: ${d.km.toFixed(1)} km (saindo de: ${origemTaxas}).`); }
                      else setRecalcMsg("Não consegui calcular: " + (d.erro || "erro desconhecido"));
                    } catch (err) { setRecalcMsg("Erro de conexão ao calcular."); }
                    setRecalcBusy(false);
                  }
                  async function aplicar() {
                    if (!novo) return;
                    if (!window.confirm(`Confirma? A entrega de ${recalcE.clienteNome} passa de R$${recalcE.taxaEmpresario} para R$${novo.e} (motoboy recebe R$${novo.m}).`)) return;
                    setRecalcBusy(true);
                    const { error } = await supabase.from("pedidos").update({
                      taxa: novo.e, taxa_empresario: novo.e, taxa_motoboy: novo.m,
                      distancia_km: kmNum, metodo_calculo_km: "Recalculado pelo Admin (localização exata do cliente)",
                    }).eq("id", recalcE.id);
                    setRecalcBusy(false);
                    if (error) { setRecalcMsg("Erro ao salvar: " + error.message); return; }
                    setRecalcE(null);
                    if (onRecarregar) await onRecarregar();
                  }
                  return (
                    <Overlay onClose={()=>setRecalcE(null)} maxW={460}>
                      <OvHeader titulo="🔧 Recalcular taxa da entrega" onClose={()=>setRecalcE(null)}/>
                      <div style={{color:"#d1d5db",fontSize:13,marginBottom:4}}><b>{recalcE.clienteNome}</b> · {recalcE.bairro}</div>
                      <div style={{color:"#9ca3af",fontSize:12,marginBottom:12}}>Cobrado hoje: R${recalcE.taxaEmpresario}{chamado>0 ? ` (inclui R$${chamado} de locação, que continua)` : ""}</div>
                      <Inp label="📍 Localização do cliente (link do Google Maps)" value={recalcLink} onChange={setRecalcLink} placeholder="Cole o link ou as coordenadas"/>
                      <Btn onClick={calcularPeloMapa} full disabled={recalcBusy || !recalcLink.trim()}>{recalcBusy ? "Calculando..." : "📏 Calcular distância pelo mapa"}</Btn>
                      <div style={{height:10}}/>
                      <Inp label="Distância (km) — preenchida sozinha, ou digite" value={recalcKm} onChange={setRecalcKm} placeholder="Ex: 8,4"/>
                      {recalcMsg && <div style={{color:"#fbbf24",fontSize:12,margin:"4px 0 8px",lineHeight:1.5}}>{recalcMsg}</div>}
                      {novo && (
                        <div style={{background:"#0f172a",border:"1px solid #34d399",borderRadius:10,padding:"10px 14px",marginBottom:10}}>
                          <div style={{color:"#9ca3af",fontSize:11}}>Valor certo para {kmNum} km</div>
                          <div style={{color:"#34d399",fontWeight:900,fontSize:22}}>R${novo.e.toFixed(2)} <span style={{color:"#9ca3af",fontSize:12,fontWeight:600}}>(estabelecimento paga)</span></div>
                          <div style={{color:"#fbbf24",fontWeight:700,fontSize:14}}>Motoboy recebe R${novo.m.toFixed(2)}</div>
                        </div>
                      )}
                      <div style={{display:"flex",gap:8}}>
                        <Btn onClick={aplicar} full disabled={!novo || recalcBusy}>✅ Aplicar essa taxa</Btn>
                        <Btn cor="cinza" onClick={()=>setRecalcE(null)}>Cancelar</Btn>
                      </div>
                    </Overlay>
                  );
                })()}

                {diasOrdenados.length>0 && (
                  <Card>
                    <SectionTitle>📅 Dias anteriores</SectionTitle>
                    {diasOrdenados.slice(0,30).map(([data,info])=>{
                      const dFmt = new Date(data+"T12:00:00").toLocaleDateString("pt-BR");
                      const sel = data===dataSelecionadaEmp;
                      const statusDia = statusDoDiaEmp(data);
                      return (
                        <div key={data} onClick={()=>setDataSelecionadaEmp(data)}
                          style={{display:"flex",justifyContent:"space-between",alignItems:"center",background:sel?"#0d3d2e":"#0f172a",border:sel?"1px solid #34d399":"1px solid #1f2937",borderRadius:8,padding:"9px 14px",marginBottom:6,cursor:"pointer",flexWrap:"wrap",gap:6}}>
                          <span style={{color:sel?"#34d399":"#d1d5db",fontSize:13,fontWeight:600}}>{dFmt}</span>
                          <span style={{color:"#6b7280",fontSize:12}}>{info.qtd} entrega{info.qtd!==1?"s":""}</span>
                          <span style={{color:"#60a5fa",fontWeight:700,fontSize:14}}>R${info.total.toFixed(2)}</span>
                          {statusDia==="pago" && <Tag label="✅ Pago" cor="#34d399"/>}
                          {statusDia==="pendente" && <Tag label="⚠️ Pendente" cor="#fbbf24"/>}
                        </div>
                      );
                    })}
                  </Card>
                )}
              </div>
            );
          })()}

          {abaEmp==="registrar" && (()=>{
            const bairrosEmp = Object.keys(empSel.taxas||{});
            const bairroSel = formRegistro.bairro || bairrosEmp[0] || "";
            const taxaKeyReg = bairrosEmp.find(k=>k.trim().toLowerCase()===bairroSel.trim().toLowerCase()) || bairroSel;
            const taxaBairroReg = (empSel.taxas||{})[taxaKeyReg] || {e:0,m:0};
            const usandoKm = empSel.modeloPrecificacao==="km" && distanciaKmReg && taxaKmReg.e>0;
            const taxaReg = usandoKm ? taxaKmReg : taxaBairroReg;

            async function registrarEntrega() {
              if (!formRegistro.clienteNome.trim() || !formRegistro.rua.trim() || !formRegistro.num.trim()) {
                setErroRegistro("Preencha nome do cliente, rua e número.");
                return;
              }
              setSalvandoRegistro(true);
              setErroRegistro("");
              try {
                await supabase.from("clientes").insert({
                  empresario_id: empSel.id,
                  nome: formRegistro.clienteNome,
                  telefone: formRegistro.clienteTel || "Não informado",
                  rua: formRegistro.rua,
                  numero: formRegistro.num,
                  bairro: bairroSel,
                  referencia: formRegistro.ref,
                });
                const agoraISO = new Date().toISOString();
                const { error } = await supabase.from("pedidos").insert({
                  empresario_id: empSel.id,
                  motoboy_id: formRegistro.motoboyId || null,
                  cliente_nome: formRegistro.clienteNome,
                  cliente_telefone: formRegistro.clienteTel,
                  rua: formRegistro.rua,
                  numero: formRegistro.num,
                  bairro: bairroSel,
                  referencia: formRegistro.ref,
                  forma_pagamento: formRegistro.pagamento,
                  taxa: taxaReg.e,
                  taxa_motoboy: taxaReg.m,
                  taxa_empresario: taxaReg.e,
                  distancia_km: usandoKm ? parseFloat(distanciaKmReg) : null,
                  metodo_calculo_km: usandoKm ? "Google Maps (Registrar Entrega — Admin)" : "tabela fixa por bairro",
                  status: "entregue",
                  saiu_estabelecimento_em: agoraISO,
                  entregue_em: agoraISO,
                });
                if (error) { setErroRegistro("Erro ao salvar: " + error.message); setSalvandoRegistro(false); return; }
                setFormRegistro(FORM_REGISTRO_VAZIO);
                if (onRecarregar) await onRecarregar();
                setSalvandoRegistro(false);
              } catch (err) {
                setErroRegistro("Erro inesperado: " + err.message);
                setSalvandoRegistro(false);
              }
            }

            return (
              <div>
                <div style={{color:"#9ca3af",fontSize:12,marginBottom:14,background:"#0f172a",borderRadius:8,padding:"10px 14px"}}>
                  Use isso quando VOCÊ (admin) fez ou precisa lançar uma entrega manualmente para este estabelecimento — sem precisar do login dele. A entrega já entra como "Entregue" no histórico de hoje.
                </div>
                {erroRegistro && <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px",marginBottom:12,color:"#f87171",fontSize:13}}>{erroRegistro}</div>}
                <Inp label="Nome do cliente *" value={formRegistro.clienteNome} onChange={v=>setFormRegistro(f=>({...f,clienteNome:v}))} placeholder="Nome completo"/>
                <Inp label="Telefone do cliente" value={formRegistro.clienteTel} onChange={v=>setFormRegistro(f=>({...f,clienteTel:v}))} placeholder="(12) 99999-0000"/>
                <div style={{display:"flex",gap:10}}>
                  <div style={{flex:3}}><Inp label="Rua *" value={formRegistro.rua} onChange={v=>setFormRegistro(f=>({...f,rua:v}))} placeholder="Ex: Rua das Flores"/></div>
                  <div style={{flex:1}}><Inp label="Nº *" value={formRegistro.num} onChange={v=>setFormRegistro(f=>({...f,num:v}))} placeholder="123"/></div>
                </div>
                <SelInput label="Bairro" value={bairroSel} onChange={v=>setFormRegistro(f=>({...f,bairro:v}))}>
                  {bairrosEmp.map(b=><option key={b}>{b}</option>)}
                </SelInput>
                <Inp label="Referência (opcional)" value={formRegistro.ref} onChange={v=>setFormRegistro(f=>({...f,ref:v}))} placeholder="Casa de cor, portão..."/>
                <div style={{marginBottom:12}}>
                  <div style={{color:"#9ca3af",fontSize:12,fontWeight:600,marginBottom:6}}>Forma de pagamento</div>
                  <div style={{display:"flex",gap:8}}>
                    {Object.entries(PG).map(([k,p])=>(
                      <button key={k} onClick={()=>setFormRegistro(f=>({...f,pagamento:k}))} style={{flex:1,padding:"9px 6px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12,background:formRegistro.pagamento===k?"#1e293b":"#0f172a",border:formRegistro.pagamento===k?`2px solid ${p.cor}`:"2px solid #1f2937",color:formRegistro.pagamento===k?p.cor:"#6b7280"}}>{p.icon} {p.label}</button>
                    ))}
                  </div>
                </div>
                <SelInput label="Quem entregou (opcional)" value={formRegistro.motoboyId} onChange={v=>setFormRegistro(f=>({...f,motoboyId:v}))}>
                  <option value="">— Não informado / eu mesmo —</option>
                  {motoboys.filter(m=>!m.banido).map(m=><option key={m.id} value={m.id}>{m.nomeCompleto}</option>)}
                </SelInput>
                <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:8,padding:"10px 14px",marginBottom:14}}>
                  <div style={{color:"#9ca3af",fontSize:11}}>
                    Taxa {usandoKm ? `— calculada por km (${distanciaKmReg}km)` : `— ${bairroSel || "selecione um bairro"}`}
                  </div>
                  {empSel.modeloPrecificacao==="km" && calcKmReg && (
                    <div style={{color:"#fbbf24",fontSize:13,marginTop:4}}>⏳ Calculando distância pelo Google Maps...</div>
                  )}
                  {empSel.modeloPrecificacao==="km" && !calcKmReg && erroCalculoReg && (
                    <div style={{color:"#f87171",fontSize:12,marginTop:4}}>⚠️ Não conseguiu calcular a distância — usando reserva por bairro abaixo.</div>
                  )}
                  {empSel.modeloPrecificacao==="km" && !calcKmReg && avisoEnderecoImprecisoReg && (
                    <div style={{background:"#3d2a00",border:"1px solid #f59e0b",borderRadius:8,padding:"8px 12px",marginTop:6}}>
                      <div style={{color:"#fbbf24",fontSize:11,fontWeight:700}}>⚠️ Endereço não bateu exatamente</div>
                      <div style={{color:"#d1d5db",fontSize:11,marginTop:2}}>Google calculou usando "<strong>{avisoEnderecoImprecisoReg}</strong>" — confere se é o lugar certo.</div>
                    </div>
                  )}
                  <div style={{color:"#34d399",fontWeight:800,fontSize:20,marginTop:4}}>Cliente R${taxaReg.e} → Motoboy R${taxaReg.m}</div>
                </div>
                <Btn onClick={registrarEntrega} full disabled={salvandoRegistro}>{salvandoRegistro?"Salvando...":"✅ Registrar Entrega (já feita)"}</Btn>
              </div>
            );
          })()}

          {abaEmp==="pagamentos" && (
            <div>
              <Card style={{marginBottom:12,padding:"14px 16px",background:"#0f172a"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                  <div style={{color:"#9ca3af",fontWeight:700,fontSize:13}}>💰 Comissão MotoFast</div>
                  <div style={{display:"flex",gap:6,alignItems:"center"}}>
                    {empSel.planoGratis ? <Tag label="🎁 Grátis" cor="#a78bfa"/> : empSel.mensalidadePaga ? (
                      <div style={{display:"flex",gap:6}}>
                        <Tag label="✅ Paga" cor="#34d399"/>
                        <Btn small cor="perigo" onClick={async()=>{
                          await supabase.from("empresarios").update({mensalidade_paga:false, mensalidade_paga_em:null}).eq("id",empSel.id);
                          setEmpresarios(p=>p.map(e=>e.id===empSel.id?{...e,mensalidadePaga:false,mensalidadePagaEm:null}:e));
                        }}>❌ Desmarcar</Btn>
                      </div>
                    ) : (
                      <Btn small cor="amarelo" onClick={()=>marcarMensalidade(empSel.id)}>💰 Marcar paga</Btn>
                    )}
                  </div>
                </div>
                <div style={{color:"#6b7280",fontSize:12,marginBottom:10}}>Plano atual: <strong style={{color:"#f9fafb"}}>{empSel.planoPagamento==="mensal"?"🗓️ Mensal (R$"+MENSALIDADE*4+"/mês)":"📋 Semanal (R$"+MENSALIDADE+"/semana — toda segunda)"}</strong></div>
                <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,marginBottom:6}}>Mudar plano de pagamento:</div>
                <div style={{display:"flex",gap:8,marginBottom:10}}>
                  {[["semanal","📋 Semanal (toda segunda)"],["mensal","🗓️ Mensal"]].map(([val,label])=>(
                    <button key={val} onClick={async()=>{
                      await supabase.from("empresarios").update({plano_pagamento:val}).eq("id",empSel.id);
                      setEmpresarios(p=>p.map(e=>e.id===empSel.id?{...e,planoPagamento:val}:e));
                    }} style={{flex:1,padding:"10px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,
                      background:empSel.planoPagamento===val?"#0d3d2e":"#0f172a",
                      border:empSel.planoPagamento===val?"2px solid #34d399":"2px solid #374151",
                      color:empSel.planoPagamento===val?"#34d399":"#6b7280"}}>
                      {label} {empSel.planoPagamento===val?"✅":""}
                    </button>
                  ))}
                </div>
                {empSel.planoPagamento==="mensal" && (
                  <div style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,padding:"12px 14px"}}>
                    <div style={{color:"#9ca3af",fontSize:12,fontWeight:700,marginBottom:8}}>📅 Qual dia do mês o empresário vai pagar?</div>
                    <div style={{display:"flex",gap:8,alignItems:"center"}}>
                      <input
                        type="number" min="1" max="28"
                        defaultValue={empSel.diaVencimento || new Date(empSel.criadoEm||Date.now()).getDate()}
                        id={`dia-venc-${empSel.id}`}
                        style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"8px 12px",width:80,fontSize:16,fontWeight:700,outline:"none",textAlign:"center"}}
                      />
                      <span style={{color:"#6b7280",fontSize:13}}>de cada mês</span>
                      <button onClick={async()=>{
                        const dia = parseInt(document.getElementById(`dia-venc-${empSel.id}`).value);
                        if (!dia || dia<1 || dia>28) return;
                        await supabase.from("empresarios").update({dia_vencimento:dia}).eq("id",empSel.id);
                        setEmpresarios(p=>p.map(e=>e.id===empSel.id?{...e,diaVencimento:dia}:e));
                        alert(`✅ Dia de vencimento atualizado para todo dia ${dia}!`);
                      }} style={{padding:"8px 16px",borderRadius:8,background:"#10b981",border:"none",color:"#fff",fontWeight:700,fontSize:13,cursor:"pointer"}}>
                        💾 Salvar dia
                      </button>
                    </div>
                    <div style={{color:"#4b5563",fontSize:11,marginTop:6}}>
                      ⚠️ Máximo dia 28 — para funcionar em todos os meses do ano
                    </div>
                  </div>
                )}
              </Card>
              <Card style={{marginBottom:12,padding:"14px 16px",background:"#0f172a"}}>
                <div style={{color:"#9ca3af",fontWeight:700,fontSize:13,marginBottom:6}}>🏍️ Pagamento ao motoboy</div>
                <div style={{color:"#6b7280",fontSize:12,marginBottom:10}}>Plano atual: <strong style={{color:"#f9fafb"}}>{empSel.planoPagamentoMotoboy==="diario"?"📅 Diário (dia seguinte)":"📋 Semanal (toda segunda)"}</strong></div>
                <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,marginBottom:6}}>Mudar forma de pagamento ao motoboy:</div>
                <div style={{display:"flex",gap:8}}>
                  {[["diario","📅 Diário"],["semanal","📋 Semanal"]].map(([val,label])=>(
                    <button key={val} onClick={async()=>{
                      await supabase.from("empresarios").update({plano_pagamento_motoboy:val}).eq("id",empSel.id);
                      setEmpresarios(p=>p.map(e=>e.id===empSel.id?{...e,planoPagamentoMotoboy:val}:e));
                    }} style={{flex:1,padding:"10px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,
                      background:empSel.planoPagamentoMotoboy===val?"#1a2f4a":"#0f172a",
                      border:empSel.planoPagamentoMotoboy===val?"2px solid #fbbf24":"2px solid #374151",
                      color:empSel.planoPagamentoMotoboy===val?"#fbbf24":"#6b7280"}}>
                      {label} {empSel.planoPagamentoMotoboy===val?"✅":""}
                    </button>
                  ))}
                </div>
              </Card>
              {empSel.planoPagamentoMotoboy==="diario" && (()=>{
                const todosDiasComEntrega = [...new Set(
                  historico.filter(e=>e.empresarioId===empSel.id&&e.status==="Entregue").map(e=>e.data)
                )];
                const semanaEspecificaPag = semanaPagDiaria!=="pendentes" ? semanaPagDiaria : null;
                const diasComEntrega = (semanaEspecificaPag
                  ? todosDiasComEntrega.filter(d=>segundaFeiraDaSemana(new Date(d+"T12:00:00"))===semanaEspecificaPag)
                  : todosDiasComEntrega.filter(d=>!empSel.pagamentosDiarios?.[d])
                ).sort((a,b)=>b.localeCompare(a));
                const nomesDiaSemana = ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"];
                return (
                <div>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:8,marginBottom:10}}>
                    <div style={{color:"#9ca3af",fontSize:12,fontWeight:700}}>
                      {semanaEspecificaPag ? `Semana de ${labelSemanaPagDiaria(semanaEspecificaPag)} — todos os dias` : "⚠️ Dias pendentes de pagamento:"}
                    </div>
                    <select value={semanaPagDiaria} onChange={e=>setSemanaPagDiaria(e.target.value)}
                      style={{background:semanaEspecificaPag?"#0d3d2e":"#1f2937",border:semanaEspecificaPag?"1px solid #34d399":"1px solid #374151",borderRadius:8,color:semanaEspecificaPag?"#34d399":"#9ca3af",padding:"6px 10px",fontSize:12,fontWeight:700,outline:"none"}}>
                      <option value="pendentes">⚠️ Só pendentes (qualquer data)</option>
                      {semanasPagDiariaDisponiveis.map(s=>(
                        <option key={s.chave} value={s.chave}>📅 Semana {s.label}{s.chave===segundaAtualPagDiaria?" (atual)":""}</option>
                      ))}
                    </select>
                  </div>
                  {diasComEntrega.length===0 && <div style={{color:"#4b5563",fontSize:13}}>{semanaEspecificaPag ? "Nenhuma entrega nessa semana." : "Nenhum dia pendente — tudo em dia! ✅"}</div>}
                  {diasComEntrega.map(dia=>{
                    const pago = empSel.pagamentosDiarios?.[dia];
                    const ents = historico.filter(e=>e.empresarioId===empSel.id&&e.data===dia&&e.status==="Entregue");
                    const total = ents.reduce((s,e)=>s+e.cobravelEmp,0).toFixed(2);
                    const bg = pago?"#0d3d2e":"#0f172a";
                    const brd = pago?"#34d399":"#374151";
                    const nomeDia = nomesDiaSemana[new Date(dia+"T12:00:00").getDay()];
                    return (
                      <div key={dia} style={{display:"flex",alignItems:"center",justifyContent:"space-between",background:bg,border:`1px solid ${brd}`,borderRadius:8,padding:"9px 14px",marginBottom:6,flexWrap:"wrap",gap:8}}>
                        <div style={{display:"flex",alignItems:"center",gap:10}}>
                          <span style={{color:"#9ca3af",fontSize:12,minWidth:28}}>{nomeDia}</span>
                          <span style={{color:"#6b7280",fontSize:12}}>{dia.split("-").reverse().join("/")}</span>
                          <span style={{color:"#60a5fa",fontWeight:700}}>R${total}</span>
                          <span style={{color:"#4b5563",fontSize:11}}>{ents.length} ent.</span>
                          {ents.some(e=>e.pagoComSaldo) && <span style={{color:"#34d399",fontSize:10,fontWeight:800}}>💰 {ents.filter(e=>e.pagoComSaldo).length} paga(s) com crédito</span>}
                        </div>
                        <div style={{display:"flex",alignItems:"center",gap:8}}>
                          {pago ? <Tag label="✅ Pago" cor="#34d399"/> : <Tag label="⚠️ Pendente" cor="#fbbf24"/>}
                          <button onClick={()=>toggleDia(empSel.id,dia)} style={{background:pago?"#1f2937":"#0d3d2e",border:`1px solid ${pago?"#374151":"#34d399"}`,borderRadius:6,color:pago?"#9ca3af":"#34d399",padding:"4px 10px",cursor:"pointer",fontWeight:700,fontSize:12}}>
                            {pago?"Desmarcar":"✅ Marcar pago"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                );
              })()}
              {empSel.planoPagamentoMotoboy==="semanal" && (()=>{
                // CORRIGIDO em 20/09/2026: antes usava a semana ATUAL (ainda em
                // andamento) — quem paga durante a semana, referente à semana
                // anterior que já fechou, marcava "pago" num total que ainda
                // ia crescer com as entregas dos dias seguintes, fazendo
                // "voltar a ficar pendente" sem ser um bug de reversão de
                // verdade — era dívida NOVA se somando à antiga já marcada.
                // Agora aponta pra semana ANTERIOR (já fechada, não recebe
                // mais entrega nova) — que é a que realmente é paga toda
                // semana, então marcar como paga aqui fica definitivo.
                const semanaAnterior3 = segundaFeiraDaSemana(new Date(new Date().setDate(new Date().getDate()-7)));
                const entsSemana = historico.filter(e=>e.empresarioId===empSel.id&&e.status==="Entregue"&&e.semana===semanaAnterior3);
                const totalSemanaTaxa = entsSemana.reduce((s,e)=>s+e.cobravelEmp,0);
                const valorJaPago = empSel.pagamentosSemanais?.[semanaAnterior3] || 0;
                const pendenteSemanaAtual = Math.max(0, totalSemanaTaxa - valorJaPago);
                const inputId = `valor-pago-semana-${empSel.id}`;
                const porSemanaMapPag = {};
                historico.filter(e=>e.empresarioId===empSel.id&&e.status==="Entregue").forEach(e=>{
                  if (!porSemanaMapPag[e.semana]) porSemanaMapPag[e.semana] = 0;
                  porSemanaMapPag[e.semana] += e.cobravelEmp;
                });
                const totalPendenteGeral = Object.entries(porSemanaMapPag).reduce((s,[sem,tot])=>{
                  const pg = empSel.pagamentosSemanais?.[sem] || 0;
                  return s + Math.max(0, tot-pg);
                }, 0);
                const temPendenciaAntiga = totalPendenteGeral > pendenteSemanaAtual + 0.01;
                return (
                  <Card style={{padding:"14px 16px",background:"#0f172a"}}>
                    <div style={{color:"#9ca3af",fontWeight:700,fontSize:13,marginBottom:6}}>💵 Taxa semanal (dinheiro do motoboy — separado da comissão)</div>

                    <div style={{background:temPendenciaAntiga?"#3d2a00":"#0d3d2e",border:`1px solid ${temPendenciaAntiga?"#f59e0b":"#34d399"}`,borderRadius:8,padding:"10px 14px",marginBottom:12}}>
                      <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase"}}>Falta receber no total (todas as semanas)</div>
                      <div style={{color:totalPendenteGeral>0?"#fbbf24":"#34d399",fontSize:24,fontWeight:900}}>R${totalPendenteGeral.toFixed(2)}</div>
                      {temPendenciaAntiga && (
                        <div style={{color:"#fbbf24",fontSize:11,marginTop:4}}>⚠️ Inclui semana(s) anterior(es) em aberto — desce até "📅 Semanas anteriores" na aba "Por Dia" pra ver e marcar cada uma.</div>
                      )}
                    </div>

                    <div style={{color:"#6b7280",fontSize:12,marginBottom:10}}>Semana anterior (já fechada): {entsSemana.length} entrega(s) · Total: <strong style={{color:"#60a5fa"}}>R${totalSemanaTaxa.toFixed(2)}</strong></div>
                    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:10}}>
                      {pendenteSemanaAtual<=0 && totalSemanaTaxa>0 ? <Tag label="✅ Pago essa semana" cor="#34d399"/> : <Tag label={`⚠️ Falta R$${pendenteSemanaAtual.toFixed(2)} essa semana`} cor="#fbbf24"/>}
                      {valorJaPago>0 && <span style={{color:"#6b7280",fontSize:11}}>já registrado: R${valorJaPago.toFixed(2)}</span>}
                    </div>
                    <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                      <input id={inputId} type="number" defaultValue={valorJaPago||""} placeholder="0,00"
                        style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"8px 12px",width:110,fontSize:14,outline:"none"}}/>
                      <button onClick={()=>{
                        const val = parseFloat(document.getElementById(inputId).value) || 0;
                        atualizarValorPagoSemana(empSel.id, semanaAnterior3, val);
                      }} style={{padding:"8px 14px",borderRadius:8,background:"#0d3d2e",border:"1px solid #34d399",color:"#34d399",fontWeight:700,fontSize:12,cursor:"pointer"}}>
                        💾 Salvar valor pago (semana anterior)
                      </button>
                      <button onClick={()=>marcarTaxaSemanalPaga(empSel.id, semanaAnterior3, totalSemanaTaxa)}
                        style={{padding:"8px 14px",borderRadius:8,background:"#10b981",border:"none",color:"#fff",fontWeight:700,fontSize:12,cursor:"pointer"}}>
                        ✅ Marcar tudo como pago (semana anterior)
                      </button>
                    </div>
                  </Card>
                );
              })()}
            </div>
          )}

          {abaEmp==="taxas" && (
            <div>
              <div style={{color:"#9ca3af",fontSize:12,marginBottom:12}}>
                <span style={{color:"#60a5fa"}}>Azul</span> = cliente paga · <span style={{color:"#fbbf24"}}>Amarelo</span> = motoboy recebe · <span style={{color:"#a78bfa"}}>Roxo</span> = seu lucro
              </div>
              <div style={{display:"flex",gap:8,marginBottom:14,alignItems:"flex-end"}}>
                <div style={{flex:1}}>
                  <div style={{color:"#9ca3af",fontSize:12,marginBottom:4,fontWeight:600}}>Adicionar novo bairro</div>
                  <input value={novoBairro} onChange={e=>setNovoBairro(e.target.value)}
                    onKeyDown={e=>e.key==="Enter"&&adicionarBairro()}
                    placeholder="Ex: Feiticeira, Siriúba..."
                    style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",width:"100%",fontSize:14,outline:"none",boxSizing:"border-box"}}/>
                </div>
                <Btn cor="azul" onClick={adicionarBairro}>+ Adicionar</Btn>
              </div>
              <table style={{width:"100%",borderCollapse:"collapse"}}>
                <thead>
                  <tr style={{background:"#0f172a"}}>
                    {["Bairro","Cliente (R$)","Motoboy (R$)","Lucro","Ações"].map((h,i)=>(
                      <th key={h} style={{padding:"9px 12px",textAlign:"left",fontSize:10,fontWeight:700,textTransform:"uppercase",color:i===0?"#6b7280":i===1?"#60a5fa":i===2?"#fbbf24":i===3?"#a78bfa":"#6b7280"}}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(taxasEdit).map(([b,t])=>{
                    const lucro = (t.e-t.m).toFixed(2);
                    const editando = bairroEditando===b;
                    return (
                      <tr key={b} style={{borderBottom:"1px solid #1f2937"}}>
                        <td style={{padding:"7px 12px"}}>
                          {editando
                            ? <input value={novoNomeBairro} onChange={e=>setNovoNomeBairro(e.target.value)}
                                onKeyDown={e=>{if(e.key==="Enter")renomearBairro(b);if(e.key==="Escape")setBairroEditando(null);}}
                                autoFocus style={{background:"#0f172a",border:"1px solid #60a5fa",borderRadius:6,color:"#f9fafb",padding:"5px 9px",fontSize:13,outline:"none",width:120}}/>
                            : <span style={{color:"#f9fafb",fontWeight:600,fontSize:13}}>{b}</span>}
                        </td>
                        <td style={{padding:"7px 12px"}}>
                          <input type="number" value={t.e} min="0" step="0.5" onChange={e=>setTaxasEdit(p=>({...p,[b]:{...p[b],e:+e.target.value}}))}
                            style={{background:"#0f172a",border:"1px solid #374151",borderRadius:6,color:"#60a5fa",padding:"5px 9px",width:70,fontSize:14,fontWeight:700,outline:"none"}}/>
                        </td>
                        <td style={{padding:"7px 12px"}}>
                          <input type="number" value={t.m} min="0" step="0.5" onChange={e=>setTaxasEdit(p=>({...p,[b]:{...p[b],m:+e.target.value}}))}
                            style={{background:"#0f172a",border:"1px solid #374151",borderRadius:6,color:"#fbbf24",padding:"5px 9px",width:70,fontSize:14,fontWeight:700,outline:"none"}}/>
                        </td>
                        <td style={{padding:"9px 12px",color:+lucro>0?"#a78bfa":"#f87171",fontWeight:700,fontSize:14}}>R${lucro}</td>
                        <td style={{padding:"7px 12px"}}>
                          <div style={{display:"flex",gap:6}}>
                            {editando
                              ? <button onClick={()=>renomearBairro(b)} style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:6,color:"#34d399",padding:"4px 9px",cursor:"pointer",fontSize:11,fontWeight:700}}>✅ Salvar</button>
                              : <button onClick={()=>{setBairroEditando(b);setNovoNomeBairro(b);}} style={{background:"#1a2f4a",border:"1px solid #3b82f6",borderRadius:6,color:"#60a5fa",padding:"4px 9px",cursor:"pointer",fontSize:11,fontWeight:700}}>✏️ Editar</button>}
                            <button onClick={()=>excluirBairro(b)} style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:6,color:"#f87171",padding:"4px 9px",cursor:"pointer",fontSize:11,fontWeight:700}}>🗑️ Excluir</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div style={{marginTop:12,display:"flex",alignItems:"center",gap:10}}>
                <Btn onClick={salvarTaxas} full>💾 Salvar Taxas</Btn>
                {taxaSalva && <span style={{color:"#34d399",fontWeight:700,fontSize:13}}>✅ Taxas salvas!</span>}
              </div>
            </div>
          )}
        </Overlay>
      )}

      {modalCad && (
        <Overlay onClose={()=>setModalCad(false)} maxW={520}>
          <OvHeader titulo="Cadastrar Estabelecimento" onClose={()=>setModalCad(false)}/>
          <SectionTitle>Dados do estabelecimento</SectionTitle>
          <Inp label="Nome *" value={form.nome} onChange={v=>setForm(f=>({...f,nome:v}))} placeholder="Ex: Pizzaria da Ilha"/>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:1}}><Inp label="CNPJ" value={form.cnpj} onChange={v=>setForm(f=>({...f,cnpj:v}))} placeholder="00.000.000/0001-00"/></div>
            <div style={{flex:1}}><Inp label="Telefone" value={form.tel} onChange={v=>setForm(f=>({...f,tel:v}))} placeholder="(12) 3894-0000"/></div>
          </div>
          <Inp label="Endereço completo" value={form.enderecoEstab} onChange={v=>setForm(f=>({...f,enderecoEstab:v}))} placeholder="Ex: Rua da Padroeira, 45, Vila, Ilhabela/SP"/>
          <Inp label="Bairro *" value={form.bairro} onChange={v=>setForm(f=>({...f,bairro:v}))} placeholder="Digite o bairro"/>
          <Inp label="🕐 Horário de funcionamento *" value={form.horarioFuncionamento} onChange={v=>setForm(f=>({...f,horarioFuncionamento:v}))} placeholder="Ex: 08:00 às 18:00"/>
          <Divider/>
          <SectionTitle>Responsáveis</SectionTitle>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:1}}><Inp label="Nome do dono *" value={form.nomeDono} onChange={v=>setForm(f=>({...f,nomeDono:v}))} placeholder="Nome completo"/></div>
            <div style={{flex:1}}><Inp label="WhatsApp do dono *" value={form.telDono} onChange={v=>setForm(f=>({...f,telDono:v}))} placeholder="(12) 99999-0000"/></div>
          </div>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:1}}><Inp label="Nome do sócio (opcional)" value={form.nomeSocio} onChange={v=>setForm(f=>({...f,nomeSocio:v}))} placeholder="Nome completo"/></div>
            <div style={{flex:1}}><Inp label="WhatsApp do sócio (opcional)" value={form.telSocio} onChange={v=>setForm(f=>({...f,telSocio:v}))} placeholder="(12) 99999-0000"/></div>
          </div>
          <Divider/>
          <div style={{marginBottom:12}}>
            <div style={{color:"#9ca3af",fontSize:12,fontWeight:600,marginBottom:8}}>Plano de pagamento — comissão MotoFast</div>
            <div style={{display:"flex",gap:8}}>
              {[["semanal","📋 Semanal (toda segunda)"],["mensal","🗓️ Mensal (uma vez)"]].map(([val,label])=>(
                <button key={val} onClick={()=>setForm(f=>({...f,planoPagamento:val}))} style={{flex:1,padding:"10px 8px",borderRadius:10,cursor:"pointer",fontWeight:700,fontSize:13,background:form.planoPagamento===val?"#1e293b":"#0f172a",border:form.planoPagamento===val?"2px solid #34d399":"2px solid #1f2937",color:form.planoPagamento===val?"#34d399":"#6b7280"}}>{label}</button>
              ))}
            </div>
          </div>
          <div style={{marginBottom:12}}>
            <div style={{color:"#9ca3af",fontSize:12,fontWeight:600,marginBottom:8}}>Como o estabelecimento paga o motoboy</div>
            <div style={{display:"flex",gap:8}}>
              {[["diario","📅 Diário (dia seguinte)"],["semanal","📋 Semanal (toda segunda)"]].map(([val,label])=>(
                <button key={val} onClick={()=>setForm(f=>({...f,planoPagamentoMotoboy:val}))} style={{flex:1,padding:"10px 8px",borderRadius:10,cursor:"pointer",fontWeight:700,fontSize:13,background:form.planoPagamentoMotoboy===val?"#1e293b":"#0f172a",border:form.planoPagamentoMotoboy===val?"2px solid #fbbf24":"2px solid #1f2937",color:form.planoPagamentoMotoboy===val?"#fbbf24":"#6b7280"}}>{label}</button>
              ))}
            </div>
          </div>
          <div style={{marginBottom:14}}>
            <div style={{color:"#9ca3af",fontSize:12,fontWeight:600,marginBottom:8}}>Período grátis</div>
            <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
              {[["0","💰 Cobrar já"],["1","🎁 1 mês"],["2","🎁 2 meses"],["3","🎁 3 meses"],["-1","♾️ Sempre grátis"]].map(([val,label])=>(
                <button key={val} onClick={()=>setMesesGratis(val)} style={{flex:1,minWidth:70,padding:"8px 6px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12,background:mesesGratis===val?"#1e293b":"#0f172a",border:mesesGratis===val?"2px solid #a78bfa":"2px solid #1f2937",color:mesesGratis===val?"#a78bfa":"#6b7280"}}>{label}</button>
              ))}
            </div>
          </div>
          <div style={{display:"flex",gap:8}}>
            <Btn onClick={cadastrar} full>Cadastrar</Btn>
            <Btn cor="cinza" onClick={()=>setModalCad(false)}>Cancelar</Btn>
          </div>
        </Overlay>
      )}
    </div>
  );
}

// ─── CLIENTES ─────────────────────────────────────────────────────────────────
// Adicionado em 26/10/2026: LOCALIZAÇÃO EXATA do cliente. Quando o Google não conhece a
// rua (ex.: Rua do Retiro, 158, Cocaia), o empresário cola o link do Google Maps que o
// cliente mandou; guardamos latitude/longitude e a distância passa a ser calculada até
// esse ponto exato, sem depender do Google achar o nome da rua.
function extrairCoordenadasMaps(texto) {
  const t = String(texto || "").trim();
  if (!t) return null;
  const padroes = [
    /[?&](?:q|query|ll|destination)=(-?\d{1,3}\.\d+)[,%2C\s]+(-?\d{1,3}\.\d+)/i,
    /@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/,
    /!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/,
    /^(-?\d{1,3}\.\d+)\s*[,;]\s*(-?\d{1,3}\.\d+)$/,
  ];
  for (const p of padroes) {
    const m = t.match(p);
    if (m) {
      const lat = parseFloat(m[1]), lng = parseFloat(m[2]);
      // Só aceita pontos dentro de Ilhabela (evita colar link de outra cidade por engano).
      if (lat >= -23.98 && lat <= -23.70 && lng >= -45.52 && lng <= -45.25) return { lat, lng };
      return { fora: true };
    }
  }
  return null;
}

function Clientes({ clientes, setClientes, historico, empresarios }) {
  const [busca, setBusca] = useState("");
  const [editId, setEditId] = useState(null);
  const [detalheId, setDetalheId] = useState(null);
  const [form, setForm] = useState({nome:"",tel:"",endereco:{rua:"",num:"",bairro:BAIRROS[0],ref:"",mapa:""}});
  const [erroEd, setErroEd] = useState("");

  const filtrados = clientes.filter(c=>!busca||c.nome.toLowerCase().includes(busca.toLowerCase())||c.tel.includes(busca));
  const editCli = editId ? clientes.find(c=>c.id===editId) : null;
  const detCli  = detalheId ? clientes.find(c=>c.id===detalheId) : null;

  function abrirEdicao(c) { setErroEd(""); setEditId(c.id); setForm({nome:c.nome,tel:c.tel,endereco:{...c.endereco,mapa:(c.lat!=null&&c.lng!=null)?`${c.lat}, ${c.lng}`:""}}); }

  async function salvar() {
    // Localização exata (26/10/2026): link do Google Maps ou coordenadas. Vazio = sem localização.
    const txt = (form.endereco.mapa || "").trim();
    let lat = null, lng = null;
    if (txt) {
      const c = extrairCoordenadasMaps(txt);
      if (c && !c.fora) { lat = c.lat; lng = c.lng; }
      else if (c && c.fora) { setErroEd("Essa localização está fora de Ilhabela. Confira o link."); return; }
      else { setErroEd("Não consegui ler a localização. Cole o link completo do Google Maps (ex.: maps.google.com/?q=-23.81,-45.35) ou as coordenadas \"-23.81235, -45.352342\". Link curto (maps.app.goo.gl) não funciona: abra o link e copie o endereço da barra."); return; }
    }
    const { error } = await supabase.from("clientes").update({
      nome: form.nome, telefone: form.tel,
      rua: form.endereco.rua, numero: form.endereco.num,
      bairro: form.endereco.bairro, referencia: form.endereco.ref,
      latitude: lat, longitude: lng,
    }).eq("id", editId);
    if (error) { setErroEd("Erro ao salvar: " + error.message); return; }
    setClientes(p=>p.map(c=>c.id===editId?{...c,nome:form.nome,tel:form.tel,endereco:{rua:form.endereco.rua,num:form.endereco.num,bairro:form.endereco.bairro,ref:form.endereco.ref},lat,lng}:c));
    setErroEd("");
    setEditId(null);
  }

  function histPorEmp(clienteNome) {
    return empresarios.map(emp=>{
      const ents = historico.filter(e=>e.clienteNome===clienteNome&&e.empresarioId===emp.id&&e.status==="Entregue");
      return {...emp, qtd:ents.length, total:ents.reduce((s,e)=>s+e.taxaEmpresario,0).toFixed(2)};
    }).filter(e=>e.qtd>0).sort((a,b)=>b.qtd-a.qtd);
  }

  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14,flexWrap:"wrap",gap:10}}>
        <div>
          <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>👤 Clientes</div>
          <div style={{color:"#6b7280",fontSize:13}}>{clientes.length} cadastrados</div>
        </div>
        <input value={busca} onChange={e=>setBusca(e.target.value)} placeholder="🔍 Nome ou telefone..."
          style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"8px 14px",fontSize:13,outline:"none",width:240}}/>
      </div>
      {clientes.length===0 && <Card style={{textAlign:"center",padding:30}}><div style={{color:"#4b5563"}}>Nenhum cliente cadastrado ainda.</div></Card>}
      {clientes.length>0 && (
        <Card style={{padding:0,overflow:"hidden"}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}>
            <thead>
              <tr style={{background:"#0f172a",borderBottom:"1px solid #1f2937"}}>
                {["Nome","Telefone","Endereço","Referência","Pedidos",""].map(h=>(
                  <th key={h} style={{padding:"10px 14px",textAlign:"left",color:"#6b7280",fontSize:10,fontWeight:700,textTransform:"uppercase"}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtrados.map(c=>{
                const pedidos = historico.filter(e=>e.clienteNome===c.nome&&e.status==="Entregue").length;
                return (
                  <tr key={c.id} style={{borderBottom:"1px solid #1a2035"}} onMouseOver={e=>e.currentTarget.style.background="#0f172a"} onMouseOut={e=>e.currentTarget.style.background="transparent"}>
                    <td style={{padding:"10px 14px",color:"#f9fafb",fontWeight:600}}>{c.nome}</td>
                    <td style={{padding:"10px 14px"}}><a href={`https://wa.me/55${c.tel.replace(/\D/g,"")}`} target="_blank" rel="noreferrer" style={{color:"#34d399",textDecoration:"none",fontWeight:600}}>💬 {c.tel}</a></td>
                    <td style={{padding:"10px 14px",color:"#d1d5db",fontSize:12}}>{c.endereco?.rua}, {c.endereco?.num} — <span style={{color:"#34d399"}}>{c.endereco?.bairro}</span></td>
                    <td style={{padding:"10px 14px",color:"#fbbf24",fontSize:12}}>{c.endereco?.ref||"—"}</td>
                    <td style={{padding:"10px 14px",color:"#60a5fa",fontWeight:700,cursor:"pointer",textDecoration:"underline"}} onClick={()=>setDetalheId(c.id)}>{pedidos}</td>
                    <td style={{padding:"10px 14px"}}><Btn small cor="cinza" onClick={()=>abrirEdicao(c)}>✏️ Editar</Btn></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtrados.length===0 && <div style={{textAlign:"center",padding:30,color:"#4b5563"}}>Nenhum cliente encontrado.</div>}
        </Card>
      )}

      {detalheId && detCli && (
        <Overlay onClose={()=>setDetalheId(null)} maxW={500}>
          <OvHeader titulo={detCli.nome} sub="Pedidos por estabelecimento" onClose={()=>setDetalheId(null)}/>
          <div style={{color:"#6b7280",fontSize:13,marginBottom:12}}>Total: {historico.filter(e=>e.clienteNome===detCli.nome&&e.status==="Entregue").length} pedidos</div>
          {histPorEmp(detCli.nome).map(emp=>(
            <Card key={emp.id} style={{marginBottom:10,padding:"14px 16px",background:"#0f172a"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <div>
                  <div style={{color:"#f9fafb",fontWeight:700,fontSize:14}}>{emp.nome}</div>
                  <div style={{color:"#6b7280",fontSize:12}}>📍 {emp.bairro}</div>
                </div>
                <div style={{textAlign:"right"}}>
                  <div style={{color:"#60a5fa",fontWeight:800,fontSize:18}}>{emp.qtd} pedido{emp.qtd!==1?"s":""}</div>
                  <div style={{color:"#34d399",fontSize:12}}>R${emp.total} em taxas</div>
                </div>
              </div>
            </Card>
          ))}
          {histPorEmp(detCli.nome).length===0 && <div style={{color:"#4b5563",textAlign:"center",padding:20}}>Nenhum pedido.</div>}
        </Overlay>
      )}

      {editId && editCli && (
        <Overlay onClose={()=>setEditId(null)} maxW={440}>
          <OvHeader titulo="✏️ Editar Cliente" onClose={()=>setEditId(null)}/>
          {erroEd && <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px",marginBottom:12,color:"#f87171",fontSize:13}}>{erroEd}</div>}
          <Inp label="Nome" value={form.nome} onChange={v=>setForm(f=>({...f,nome:v}))}/>
          <Inp label="Telefone" value={form.tel} onChange={v=>setForm(f=>({...f,tel:v}))}/>
          <Divider/>
          <SectionTitle>Endereço</SectionTitle>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:3}}><Inp label="Rua" value={form.endereco.rua} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,rua:v}}))}/></div>
            <div style={{flex:1}}><Inp label="Nº" value={form.endereco.num} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,num:v}}))}/></div>
          </div>
          <SelInput label="Bairro" value={form.endereco.bairro} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,bairro:v}}))}>
            {BAIRROS.map(b=><option key={b}>{b}</option>)}
          </SelInput>
          <Inp label="Ponto de referência" value={form.endereco.ref} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,ref:v}}))} placeholder="Casa de cor, portão..."/>
          <Inp label="📍 Localização exata (opcional)" value={form.endereco.mapa||""} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,mapa:v}}))}
            placeholder="Link do Google Maps ou coordenadas"
            hint="Use quando o Google não achar a rua. A taxa das próximas entregas desse cliente passa a ser calculada até esse ponto exato. Apague o campo para voltar ao cálculo pelo endereço."/>
          <div style={{display:"flex",gap:8,marginTop:8}}>
            <Btn onClick={salvar} full>Salvar</Btn>
            <Btn cor="cinza" onClick={()=>setEditId(null)}>Cancelar</Btn>
          </div>
        </Overlay>
      )}
    </div>
  );
}

// ─── HISTÓRICO ────────────────────────────────────────────────────────────────
function Historico({ historico, motoboys, empresarios }) {
  const [filtroStatus, setFiltroStatus] = useState("Todos");
  const [filtroMes, setFiltroMes] = useState("Todos");
  const [filtroMb, setFiltroMb] = useState("Todos");
  const ss = {background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"7px 10px",fontSize:13};

  const mesesDisponiveis = [...new Set(historico.map(e=>MESES[e.mes-1]))];

  const lista = historico.filter(e=>{
    if (filtroStatus!=="Todos"&&e.status!==filtroStatus) return false;
    if (filtroMes!=="Todos"&&MESES[e.mes-1]!==filtroMes) return false;
    if (filtroMb!=="Todos"&&String(e.motoboyId)!==filtroMb) return false;
    return true;
  });

  const ents = lista.filter(e=>e.status==="Entregue");
  const cobrado = ents.reduce((s,e)=>s+e.taxaEmpresario,0).toFixed(2);
  const lucro   = ents.reduce((s,e)=>s+e.lucro,0).toFixed(2);

  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14,flexWrap:"wrap",gap:10}}>
        <div>
          <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>📋 Histórico de Entregas</div>
          <div style={{color:"#6b7280",fontSize:13}}>{lista.length} registros · Faturado: <span style={{color:"#60a5fa",fontWeight:700}}>R${cobrado}</span> · Lucro: <span style={{color:"#a78bfa",fontWeight:700}}>R${lucro}</span></div>
        </div>
        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
          <select value={filtroStatus} onChange={e=>setFiltroStatus(e.target.value)} style={ss}>{["Todos","Entregue","Cancelada"].map(o=><option key={o}>{o}</option>)}</select>
          <select value={filtroMes} onChange={e=>setFiltroMes(e.target.value)} style={ss}>
            <option value="Todos">Todos os meses</option>
            {mesesDisponiveis.map(o=><option key={o}>{o}</option>)}
          </select>
          <select value={filtroMb} onChange={e=>setFiltroMb(e.target.value)} style={ss}>
            <option value="Todos">Todos motoboys</option>
            {motoboys.filter(m=>!m.banido).map(m=><option key={m.id} value={String(m.id)}>{m.nomeCompleto}</option>)}
          </select>
        </div>
      </div>
      {historico.length===0 && <Card style={{textAlign:"center",padding:30}}><div style={{color:"#4b5563"}}>Nenhuma entrega registrada ainda.</div></Card>}
      {historico.length>0 && (
        <Card style={{padding:0,overflow:"visible"}}>
          {filtroMes==="Todos" && filtroMb==="Todos" && lista.length>100 && (
            <div style={{background:"#1a1000",borderBottom:"1px solid #f59e0b",padding:"9px 14px"}}>
              <span style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>⚠️ Mostrando as 100 entregas mais recentes de {lista.length} no total. Escolha um mês ou motoboy no filtro acima pra ver o período completo, sem cortar nada.</span>
            </div>
          )}
          <div style={{overflowX:"auto",WebkitOverflowScrolling:"touch"}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:11}}>
            <thead>
              <tr style={{background:"#0f172a",borderBottom:"1px solid #1f2937"}}>
                {["Data","Saiu às","Entregue às","Cliente","Bairro","Km","Motoboy","Estabelecimento","Pgto (cliente)","Taxa loja","Motoboy","Lucro","Status"].map(h=>(
                  <th key={h} style={{padding:"9px 7px",textAlign:"left",color:"#6b7280",fontSize:10,fontWeight:700,textTransform:"uppercase",whiteSpace:"nowrap"}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(filtroMes==="Todos" && filtroMb==="Todos" ? lista.slice(0,100) : lista).map(e=>{
                const mb  = motoboys.find(m=>m.id===e.motoboyId);
                const emp = empresarios.find(x=>x.id===e.empresarioId);
                const pg  = PG[e.pagamento] || {icon:"•",cor:"#9ca3af"};
                const entregue = e.status==="Entregue";
                return (
                  <tr key={e.id} style={{borderBottom:"1px solid #1a2035",background:"transparent"}} onMouseOver={ev=>ev.currentTarget.style.background="#0f172a"} onMouseOut={ev=>ev.currentTarget.style.background="transparent"}>
                    <td style={{padding:"7px 7px",color:"#9ca3af",whiteSpace:"nowrap"}}>{e.data.split("-").reverse().join("/")}</td>
                    <td style={{padding:"7px 7px",color:"#fbbf24",fontWeight:700,whiteSpace:"nowrap"}}>🏍️ {e.horaSaida||"—"}</td>
                    <td style={{padding:"7px 7px",color:"#34d399",fontWeight:700,whiteSpace:"nowrap"}}>✅ {e.horaEntrega||"—"}</td>
                    <td style={{padding:"7px 7px",color:"#f9fafb",fontWeight:600}}>{e.clienteNome}</td>
                    <td style={{padding:"7px 7px",color:"#34d399"}}>{e.bairro}</td>
                    <td style={{padding:"7px 7px",color:"#a78bfa"}} title={e.metodoCalculoKm||"Sem registro do método de cálculo"}>{e.distanciaKm?`${e.distanciaKm}km`:"—"}</td>
                    <td style={{padding:"7px 7px",color:"#d1d5db"}}>{mb?.nomeCompleto||"—"}</td>
                    <td style={{padding:"7px 7px",color:"#d1d5db",fontSize:11}}>{emp?.nome?.split(" ").slice(0,2).join(" ")||"—"}</td>
                    <td style={{padding:"7px 7px",minWidth:150,maxWidth:210}}>
                      {/* Prova de cobrança (04/11/2026): valor que a loja digitou + forma de pagamento + edições */}
                      <span style={{color:pg.cor,fontWeight:700,whiteSpace:"nowrap"}}>{pg.icon} {e.valorPedido!=null&&Number(e.valorPedido)>0?"R$"+Number(e.valorPedido).toFixed(2).replace(".",","):"s/ valor"} {({pix:"Pix",cartao:"Cartão",dinheiro:"Dinheiro"})[e.pagamento]||""}</span>
                      {(e.edicoes||[]).filter(x=>(Number(x.de?.valor_pedido)||0)!==(Number(x.para?.valor_pedido)||0)||x.de?.forma_pagamento!==x.para?.forma_pagamento).map((x,i)=>(
                        <div key={i} style={{color:"#fbbf24",fontSize:10,fontWeight:700}} title="Valor/forma de pagamento alterados depois de publicar">
                          ✏️ {new Date(x.em).toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})}: {x.de?.valor_pedido!=null?"R$"+Number(x.de.valor_pedido).toFixed(2).replace(".",","):"—"} {({pix:"Pix",cartao:"Cartão",dinheiro:"Dinheiro"})[x.de?.forma_pagamento]||""} → {x.para?.valor_pedido!=null?"R$"+Number(x.para.valor_pedido).toFixed(2).replace(".",","):"—"} {({pix:"Pix",cartao:"Cartão",dinheiro:"Dinheiro"})[x.para?.forma_pagamento]||""}
                        </div>
                      ))}
                    </td>
                    <td style={{padding:"7px 7px",color:"#60a5fa",fontWeight:700}}>R${e.taxaEmpresario}</td>
                    <td style={{padding:"7px 7px",color:"#fbbf24",fontWeight:700}}>R${e.taxaMotoboy}</td>
                    <td style={{padding:"7px 7px",color:"#a78bfa",fontWeight:700}}>R${e.lucro}</td>
                    <td style={{padding:"7px 7px"}}>
                      <span style={{background:entregue?"#0d3d2e":"#3d1010",color:entregue?"#34d399":"#f87171",padding:"2px 8px",borderRadius:20,fontSize:11,fontWeight:700}} title={e.horaCancelamento ? `${e.motivoCancelamento||""} (às ${e.horaCancelamento})` : (e.motivoCancelamento||"")}>
                        {entregue?"✅":"❌"} {e.status}
                      </span>
                      {e.cancelamentoCobrado && (
                        <div style={{marginTop:3,fontSize:10,fontWeight:700,color:"#f59e0b"}}>
                          ⚠️ Taxa de cancelamento ({e.cancelamentoTipo==="total"?"total":"50%"}){e.taxaOriginal?` — pedido era R$${e.taxaOriginal}`:""}
                          <button onClick={async()=>{
                            if(!window.confirm("Perdoar a taxa de cancelamento? O pedido volta a valer R$0 (empresário não paga e o motoboy não recebe).")) return;
                            const {error:errP}=await supabase.from("pedidos").update({cancelamento_cobrado:false,taxa_cancelamento:0,ganho_cancelamento_motoboy:0,taxa:0,taxa_empresario:0,taxa_motoboy:0}).eq("id",e.id);
                            if(errP){alert("Erro: "+errP.message);return;}
                            window.location.reload();
                          }} style={{marginLeft:6,padding:"2px 6px",borderRadius:6,border:"1px solid #f59e0b66",background:"transparent",color:"#f59e0b",fontSize:10,fontWeight:700,cursor:"pointer"}}>Perdoar taxa</button>
                        </div>
                      )}
                      {!entregue && (
                        <div style={{marginTop:3,fontSize:10,fontWeight:700,color:e.canceladoPorMotoboy?"#f59e0b":"#6b7280"}}>
                          {e.canceladoPorMotoboy ? "🏍️ pelo motoboy" : "🏪 pelo estabelecimento"}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          {lista.length===0 && <div style={{textAlign:"center",padding:30,color:"#4b5563"}}>Nenhum registro encontrado.</div>}
        </Card>
      )}
    </div>
  );
}

// ─── AVALIAÇÕES ───────────────────────────────────────────────────────────────
function Avaliacoes({ avaliacoes, motoboys }) {
  const [filtroMb, setFiltroMb] = useState("Todos");

  const lista = filtroMb === "Todos"
    ? avaliacoes
    : avaliacoes.filter(a => a.motoboy_nome === filtroMb);

  const medias = motoboys.filter(m=>!m.banido).map(mb => {
    const avs = avaliacoes.filter(a => a.motoboy_nome === mb.nomeCompleto);
    const mediaMb = avs.length > 0
      ? (avs.reduce((s,a)=>s+(a.nota_motoboy||0),0)/avs.length).toFixed(1)
      : "—";
    const mediaMf = avs.length > 0
      ? (avs.reduce((s,a)=>s+(a.nota_motofast||0),0)/avs.length).toFixed(1)
      : "—";
    return {...mb, qtdAval: avs.length, mediaMotoboy: mediaMb, mediaMotofast: mediaMf};
  }).sort((a,b)=>b.qtdAval-a.qtdAval);

  const mediaGeralMb = avaliacoes.length > 0
    ? (avaliacoes.reduce((s,a)=>s+(a.nota_motoboy||0),0)/avaliacoes.length).toFixed(1)
    : "—";
  const mediaGeralMf = avaliacoes.length > 0
    ? (avaliacoes.reduce((s,a)=>s+(a.nota_motofast||0),0)/avaliacoes.length).toFixed(1)
    : "—";

  function Estrelinhas({ nota }) {
    if (!nota || nota === "—") return <span style={{color:"#4b5563"}}>—</span>;
    const n = parseFloat(nota);
    return (
      <span style={{color:"#f59e0b",fontSize:13}}>
        {"⭐".repeat(Math.round(n))}{"☆".repeat(5-Math.round(n))}
        <span style={{color:"#fbbf24",fontWeight:700,marginLeft:4}}>{nota}</span>
      </span>
    );
  }

  return (
    <div>
      <div style={{marginBottom:16}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>⭐ Avaliações</div>
        <div style={{color:"#6b7280",fontSize:13}}>{avaliacoes.length} avaliações recebidas</div>
      </div>

      <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:20}}>
        <Stat icon="⭐" label="Média dos Motoboys" value={mediaGeralMb} sub={`${avaliacoes.length} avaliações`} cor="#f59e0b"/>
        <Stat icon="⚡" label="Média do MotoFast" value={mediaGeralMf} sub="satisfação geral" cor="#34d399"/>
        <Stat icon="📋" label="Total de avaliações" value={avaliacoes.length} cor="#60a5fa"/>
      </div>

      <Card style={{marginBottom:16,background:"#0f172a"}}>
        <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>📖 Significado das estrelas</div>
        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
          {[["⭐","1 — Muito ruim","#ef4444"],["⭐⭐","2 — Ruim","#f97316"],["⭐⭐⭐","3 — Regular","#fbbf24"],["⭐⭐⭐⭐","4 — Bom","#84cc16"],["⭐⭐⭐⭐⭐","5 — Excelente","#34d399"]].map(([s,l,c])=>(
            <div key={l} style={{background:"#111827",borderRadius:8,padding:"8px 12px",flex:1,minWidth:100,textAlign:"center"}}>
              <div style={{fontSize:14}}>{s}</div>
              <div style={{color:c,fontSize:11,fontWeight:700,marginTop:3}}>{l}</div>
            </div>
          ))}
        </div>
      </Card>

      <div style={{marginBottom:20}}>
        <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>🏆 Ranking por Motoboy</div>
        {medias.filter(m=>m.qtdAval>0).length === 0 && (
          <Card><div style={{color:"#4b5563",textAlign:"center",padding:20}}>Nenhuma avaliação ainda.</div></Card>
        )}
        {medias.filter(m=>m.qtdAval>0).map((mb,i)=>(
          <Card key={mb.id} style={{marginBottom:10,border: parseFloat(mb.mediaMotoboy)<3?"1px solid #ef4444":"1px solid #1f2937"}}>
            <div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap"}}>
              <div style={{width:32,height:32,borderRadius:"50%",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:800,fontSize:14,background:i===0?"#f59e0b":i===1?"#9ca3af":i===2?"#b45309":"#1f2937",color:i<3?"#000":"#6b7280",flexShrink:0}}>{i+1}</div>
              <div style={{flex:1}}>
                <div style={{color:"#f9fafb",fontWeight:700,fontSize:14,marginBottom:4}}>{mb.nomeCompleto}</div>
                <div style={{display:"flex",gap:16,flexWrap:"wrap"}}>
                  <div>
                    <div style={{color:"#6b7280",fontSize:10,fontWeight:600,marginBottom:2}}>🏍️ ENTREGA</div>
                    <Estrelinhas nota={mb.mediaMotoboy}/>
                  </div>
                  <div>
                    <div style={{color:"#6b7280",fontSize:10,fontWeight:600,marginBottom:2}}>⚡ MOTOFAST</div>
                    <Estrelinhas nota={mb.mediaMotofast}/>
                  </div>
                  <div>
                    <div style={{color:"#6b7280",fontSize:10,fontWeight:600,marginBottom:2}}>📋 AVALIAÇÕES</div>
                    <span style={{color:"#60a5fa",fontWeight:700}}>{mb.qtdAval}</span>
                  </div>
                </div>
              </div>
              {parseFloat(mb.mediaMotoboy)<3 && (
                <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"6px 12px"}}>
                  <div style={{color:"#f87171",fontSize:11,fontWeight:700}}>⚠️ Nota baixa — verificar</div>
                </div>
              )}
            </div>
          </Card>
        ))}
      </div>

      <div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10,flexWrap:"wrap",gap:8}}>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1}}>📋 Todas as Avaliações</div>
          <select value={filtroMb} onChange={e=>setFiltroMb(e.target.value)}
            style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"6px 10px",fontSize:12}}>
            <option value="Todos">Todos os motoboys</option>
            {motoboys.filter(m=>!m.banido).map(m=>(
              <option key={m.id} value={m.nomeCompleto}>{m.nomeCompleto}</option>
            ))}
          </select>
        </div>

        {lista.length === 0 && (
          <Card><div style={{color:"#4b5563",textAlign:"center",padding:20}}>Nenhuma avaliação encontrada.</div></Card>
        )}

        <Card style={{padding:0,overflow:"hidden"}}>
          <table style={{width:"100%",borderCollapse:"collapse",fontSize:13}}>
            <thead>
              <tr style={{background:"#0f172a",borderBottom:"1px solid #1f2937"}}>
                {["Data","Cliente","Estabelecimento","Motoboy","🏍️ Entrega","⚡ MotoFast"].map(h=>(
                  <th key={h} style={{padding:"10px 14px",textAlign:"left",color:"#6b7280",fontSize:10,fontWeight:700,textTransform:"uppercase"}}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {lista.map((a,i)=>(
                <tr key={i} style={{borderBottom:"1px solid #1a2035"}}
                  onMouseOver={e=>e.currentTarget.style.background="#0f172a"}
                  onMouseOut={e=>e.currentTarget.style.background="transparent"}>
                  <td style={{padding:"10px 14px",color:"#9ca3af",fontSize:12}}>
                    {new Date(a.criado_em).toLocaleDateString("pt-BR")}
                  </td>
                  <td style={{padding:"10px 14px",color:"#f9fafb",fontSize:12,fontWeight:600}}>{a.cliente_nome||"—"}</td>
                  <td style={{padding:"10px 14px",color:"#d1d5db",fontSize:12}}>{a.empresa_nome||"—"}</td>
                  <td style={{padding:"10px 14px",color:"#f9fafb",fontWeight:600,fontSize:12}}>{a.motoboy_nome?.split(" ")[0]||"—"}</td>
                  <td style={{padding:"10px 14px"}}>
                    <span style={{color:"#f59e0b"}}>{"⭐".repeat(a.nota_motoboy||0)}</span>
                    <span style={{color:"#fbbf24",fontWeight:700,marginLeft:4}}>{a.nota_motoboy}/5</span>
                  </td>
                  <td style={{padding:"10px 14px"}}>
                    <span style={{color:"#34d399"}}>{"⭐".repeat(a.nota_motofast||0)}</span>
                    <span style={{color:"#34d399",fontWeight:700,marginLeft:4}}>{a.nota_motofast}/5</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {lista.length===0 && <div style={{textAlign:"center",padding:24,color:"#4b5563"}}>Nenhuma avaliação.</div>}
        </Card>
      </div>
    </div>
  );
}

// ─── CORRIDAS ATIVAS ──────────────────────────────────────────────────────────
// ─── FILA DO RODÍZIO (ao vivo) ─────────────────────────────────────────────
// Mostra, pra um pedido específico ainda "aguardando", por quem o sistema já
// passou (aceitou/recusou/não respondeu a tempo) e pra quem está oferecendo
// AGORA — dá pra ver ao vivo o rodízio acontecendo, sem precisar de SQL.
// Consulta a tabela nova ofertas_pedido (isolada, criada em 28/08/2026 pro
// sistema de rodízio) — não mexe em nada da tabela pedidos.
function FilaRodizioPedido({ pedidoId }) {
  const [ofertas, setOfertas] = useState([]);
  const [tick, setTick] = useState(0);

  useEffect(()=>{
    let cancelado = false;
    async function carregar() {
      // Busca em DUAS etapas separadas, sem depender de junção automática —
      // as tabelas ofertas_pedido e motoboys não têm vínculo direto (FK) de
      // propósito, então o "motoboys(nome_completo)" embutido numa consulta
      // só nunca funcionava (falhava calado, sem erro visível), e por isso a
      // fila nunca aparecia pra ninguém, mesmo com dados reais no banco.
      const { data: ofertasDB, error: erroOfertas } = await supabase
        .from("ofertas_pedido")
        .select("motoboy_id, oferecido_em, expira_em, respondido, aceito")
        .eq("pedido_id", pedidoId)
        .order("oferecido_em", { ascending: true });
      if (erroOfertas) { console.error("Erro ao buscar ofertas_pedido:", erroOfertas); return; }
      if (!ofertasDB || ofertasDB.length === 0) { if (!cancelado) setOfertas([]); return; }

      const idsMotoboys = [...new Set(ofertasDB.map(o => o.motoboy_id))];
      const { data: motoboysDB } = await supabase
        .from("motoboys")
        .select("id, nome_completo")
        .in("id", idsMotoboys);
      const mapaNomes = {};
      (motoboysDB || []).forEach(m => { mapaNomes[m.id] = m.nome_completo; });

      const combinado = ofertasDB.map(o => ({
        ...o,
        motoboys: { nome_completo: mapaNomes[o.motoboy_id] || "Motoboy" },
      }));
      if (!cancelado) setOfertas(combinado);
    }
    carregar();
    const intervalo = setInterval(carregar, 3000);
    const relogio = setInterval(()=>setTick(x=>x+1), 1000);
    return () => { cancelado = true; clearInterval(intervalo); clearInterval(relogio); };
  },[pedidoId]);

  if (ofertas.length === 0) {
    return <div style={{color:"#6b7280",fontSize:11,marginTop:8,fontStyle:"italic"}}>Aguardando o sistema escolher o primeiro motoboy...</div>;
  }

  return (
    <div style={{marginTop:10,background:"#0f172a",borderRadius:8,padding:"8px 12px"}}>
      <div style={{color:"#6b7280",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>🔄 Fila do rodízio, ao vivo</div>
      {ofertas.map((o,i)=>{
        const nome = o.motoboys?.nome_completo || "Motoboy";
        const expirou = new Date(o.expira_em).getTime() < Date.now();
        let status, cor;
        if (o.aceito) { status = "✅ Aceitou"; cor = "#34d399"; }
        else if (o.respondido) { status = "❌ Recusou"; cor = "#f87171"; }
        else if (expirou) { status = "⌛ Não respondeu a tempo"; cor = "#6b7280"; }
        else {
          const restam = Math.max(0, Math.ceil((new Date(o.expira_em).getTime() - Date.now())/1000));
          status = `🔔 Tocando agora — ${restam}s`; cor = "#fbbf24";
        }
        return (
          <div key={i} style={{display:"flex",justifyContent:"space-between",fontSize:12,padding:"3px 0"}}>
            <span style={{color:"#d1d5db"}}>{i+1}º — {nome}</span>
            <span style={{color:cor,fontWeight:700}}>{status}</span>
          </div>
        );
      })}
    </div>
  );
}

function CorridasAtivas({ corridasAtivas, onRecarregar, motoboys }) {
  const [tick, setTick] = useState(0);
  const [reenviando, setReenviando] = useState(null); // id do pedido sendo processado
  const [atribuindoId, setAtribuindoId] = useState(null); // pedido cujo dropdown está aberto
  const [motoboySelecionado, setMotoboySelecionado] = useState({});
  const [motoboySelecionadoTroca, setMotoboySelecionadoTroca] = useState({}); // reatribuição de corrida já aceita
  const [buscaMotoboyTroca, setBuscaMotoboyTroca] = useState({}); // filtro de texto por nome, um por pedido
  const [buscaMotoboyAguardando, setBuscaMotoboyAguardando] = useState({}); // mesmo filtro, pro atribuir manual de pedido aguardando
  const [trocandoId, setTrocandoId] = useState(null); // id do pedido sendo reatribuído agora
  useEffect(()=>{
    const t = setInterval(()=>setTick(x=>x+1), 1000);
    return ()=>clearInterval(t);
  },[]);

  function formatTempo(ms) {
    const s = Math.max(0, Math.floor(ms/1000));
    const m = Math.floor(s/60), r = s%60;
    return m>0?`${m}m ${r}s`:`${r}s`;
  }

  // Corrigido em 22/10/2026: ao atribuir um pedido a um motoboy que JÁ estava em corrida,
  // o Admin podia pegar um pedido dele sem corrida_id e criar uma corrida NOVA, e o
  // painel mostrava o mesmo motoboy em dois cartões separados. Agora procura a corrida
  // que já tem (ignorando pedidos sem corrida_id), cria só se não existir nenhuma e
  // ainda religa à mesma corrida qualquer pedido ativo dele que estivesse solto.
  async function corridaParaMotoboy(motoboyId) {
    const { data: ativos } = await supabase
      .from("pedidos")
      .select("id, corrida_id")
      .eq("motoboy_id", motoboyId)
      .in("status", ["aceito", "saiu_estabelecimento"])
      .order("aceito_em", { ascending: true });
    let corridaId = (ativos || []).find(p => p.corrida_id)?.corrida_id;
    if (!corridaId) {
      const { data: corridaDB } = await supabase
        .from("corridas")
        .insert({ motoboy_id: motoboyId, status: "ativa" })
        .select()
        .single();
      corridaId = corridaDB?.id;
    }
    const soltos = (ativos || []).filter(p => !p.corrida_id).map(p => p.id);
    if (corridaId && soltos.length > 0) {
      await supabase.from("pedidos").update({ corrida_id: corridaId }).in("id", soltos);
    }
    return corridaId;
  }

  // Adicionado em 30/08/2026 — atribuição manual: o Alessandro escolhe
  // direto qualquer motoboy (mesmo que já esteja em outra corrida — nesse
  // caso, entra como um pedido A MAIS na mesma corrida dele) pra assumir um
  // pedido "aguardando", sem precisar que ninguém aceite pelo app.
  async function atribuirManualmente(pedidoId, motoboyId) {
    if (!motoboyId) return;
    // Confere se esse motoboy já tem uma corrida em andamento — se tiver,
    // reaproveita ela (agrupa), em vez de criar uma corrida nova solta.
    const corridaIdParaUsar = await corridaParaMotoboy(motoboyId);

    const { error } = await supabase.from("pedidos").update({
      status: "aceito",
      motoboy_id: motoboyId,
      corrida_id: corridaIdParaUsar,
      aceito_em: new Date().toISOString(),
    }).eq("id", pedidoId).eq("status", "aguardando");

    if (error) { alert("❌ Erro ao atribuir: " + error.message); return; }
    setAtribuindoId(null);
    if (onRecarregar) await onRecarregar();
  }

  // Adicionado em 07/09/2026 — diferente do "devolver pra fila" (que joga o
  // pedido de volta pra qualquer motoboy aceitar), isso REATRIBUI uma corrida
  // que JÁ foi aceita (por você ou por qualquer motoboy) direto pra um
  // motoboy específico que você escolhe. Uso típico: você (ou uma conta de
  // monitoramento) aceitou a corrida porque não tinha ninguém específico no
  // momento, e agora quer passar ela pra um motoboy certo, sem abrir pra
  // qualquer um pegar. O motoboy novo entra igual se tivesse aceitado ele
  // mesmo — some da corrida de quem tinha antes.
  async function reatribuirParaOutroMotoboy(pedidoId, novoMotoboyId) {
    if (!novoMotoboyId) return;
    const corridaIdParaUsar = await corridaParaMotoboy(novoMotoboyId);

    const { error } = await supabase.from("pedidos").update({
      motoboy_id: novoMotoboyId,
      corrida_id: corridaIdParaUsar,
      status: "aceito",
      aceito_em: new Date().toISOString(),
      saiu_estabelecimento_em: null,
    }).eq("id", pedidoId).in("status", ["aceito", "saiu_estabelecimento"]);

    if (error) { alert("❌ Erro ao reatribuir: " + error.message); return; }
    setTrocandoId(null);
    if (onRecarregar) await onRecarregar();
  }

  // Uso: quando um motoboy aceita por engano e pede pra trocar. Devolve o pedido
  // pra fila ("aguardando") SEM apagar nem mudar nenhum dado do cliente/endereço/
  // valor — o empresário não recebe alerta de cancelamento nenhum, só volta a ver
  // o pedido como "Aguardando motoboy" (do jeito que já era antes de alguém aceitar).
  // O criado_em é atualizado pra AGORA de propósito — isso reinicia o relógio de
  // 5 minutos do lado do empresário (senão ele veria o aviso de "sem motoboy"
  // quase na hora, já que o pedido tecnicamente já está "velho") e também faz o
  // pedido entrar na fila de forma justa, atrás de quem já estava esperando.
  async function reenviarPedidoParaFila(pedidoId, motoboyNome) {
    if (!window.confirm(`Confirma? "${motoboyNome}" vai perder essa entrega e ela volta a tocar pra todos os motoboys online. Os dados do cliente continuam exatamente os mesmos — o empresário não vai ver nenhum alerta.`)) return;
    setReenviando(pedidoId);
    const { error } = await supabase.from("pedidos").update({
      status: "aguardando",
      motoboy_id: null,
      corrida_id: null,
      aceito_em: null,
      saiu_estabelecimento_em: null,
      criado_em: new Date().toISOString(),
    }).eq("id", pedidoId);
    setReenviando(null);
    if (error) { alert("❌ Erro ao reenviar: " + error.message); return; }
    if (onRecarregar) await onRecarregar();
  }

  const aguardando = corridasAtivas.filter(p=>p.status==="aguardando");
  // Ajustado em 07/09/2026: inclui também os já "entregue" que ainda
  // pertencem a uma corrida com pelo menos um pedido não finalizado, pra dar
  // pra ver "✅ Finalizado" item por item em vez do card sumir só quando
  // TUDO terminar.
  const emRota = corridasAtivas.filter(p=>p.status==="aceito"||p.status==="saiu_estabelecimento"||p.status==="entregue");

  const porCorrida = {};
  emRota.forEach(p=>{
    if (!porCorrida[p.corridaId]) porCorrida[p.corridaId] = [];
    porCorrida[p.corridaId].push(p);
  });
  const corridas = Object.values(porCorrida)
    .filter(lista => lista.some(p => p.status !== "entregue"))
    .map(lista=>lista.slice().sort((a,b)=>a.criadoEm-b.criadoEm));

  return (
    <div>
      <div style={{marginBottom:16}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>🛵 Corridas Ativas</div>
        <div style={{color:"#6b7280",fontSize:13}}>Quem está entregando o quê, em tempo real</div>
      </div>

      {aguardando.length===0 && corridas.length===0 && (
        <Card style={{textAlign:"center",padding:40}}>
          <div style={{fontSize:48,marginBottom:12}}>😴</div>
          <div style={{color:"#6b7280",fontSize:15}}>Nenhuma corrida em andamento agora</div>
        </Card>
      )}

      {aguardando.length>0 && (
        <div style={{marginBottom:20}}>
          <div style={{color:"#fbbf24",fontWeight:700,fontSize:13,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>
            ⏳ Aguardando algum motoboy aceitar — {aguardando.length}
          </div>
          {aguardando.map(p=>(
            <Card key={p.id} style={{marginBottom:10,border:"1px solid #fbbf24"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:8}}>
                <div>
                  <div style={{color:"#f9fafb",fontWeight:700,fontSize:15}}>{p.clienteNome}</div>
                  <div style={{color:"#6b7280",fontSize:12}}>🏪 {p.empresaNome} · 📍 {p.bairro}{p.distanciaKm ? ` · 🛣️ ${p.distanciaKm}km` : ""}</div>
                </div>
                <div style={{textAlign:"right"}}>
                  <Tag label="⏳ Ninguém aceitou ainda" cor="#fbbf24"/>
                  <div style={{color:"#6b7280",fontSize:11,marginTop:4}}>{formatTempo(Date.now()-p.criadoEm)} atrás</div>
                </div>
              </div>
              <FilaRodizioPedido pedidoId={p.id}/>
              <div style={{marginTop:10,display:"flex",gap:8,flexWrap:"wrap",alignItems:"center",borderTop:"1px solid #1f2937",paddingTop:10}}>
                <span style={{color:"#6b7280",fontSize:12,fontWeight:600}}>👤 Atribuir manualmente:</span>
                <input type="text" placeholder="🔎 Buscar motoboy pelo nome..."
                  value={buscaMotoboyAguardando[p.id] || ""}
                  onChange={e=>setBuscaMotoboyAguardando(prev=>({...prev,[p.id]:e.target.value}))}
                  style={{flex:1,minWidth:140,background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"6px 10px",fontSize:12,outline:"none"}}/>
              </div>
              <div style={{marginTop:6,display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
                <select value={motoboySelecionado[p.id] || ""} onChange={e=>setMotoboySelecionado(prev=>({...prev,[p.id]:e.target.value}))}
                  style={{flex:1,minWidth:140,background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"6px 10px",fontSize:13}}>
                  <option value="">Selecione um motoboy...</option>
                  {(motoboys||[])
                    .filter(m=>!m.banido && m.online)
                    .filter(m=>(m.nomeCompleto||"").toLowerCase().includes((buscaMotoboyAguardando[p.id]||"").toLowerCase()))
                    .map(m => <option key={m.id} value={m.id}>{m.nomeCompleto} 🟢</option>)}
                </select>
                <Btn small cor="azul" disabled={!motoboySelecionado[p.id]} onClick={()=>atribuirManualmente(p.id, motoboySelecionado[p.id])}>Atribuir</Btn>
              </div>
            </Card>
          ))}
        </div>
      )}

      {corridas.length>0 && (
        <div>
          <div style={{color:"#34d399",fontWeight:700,fontSize:13,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>
            🏍️ Motoboys em rota — {corridas.length}
          </div>
          {corridas.map(pedidosDaCorrida=>{
            const primeiro = pedidosDaCorrida[0];
            const totalMotoboy = pedidosDaCorrida.reduce((s,p)=>s+(p.taxaMotoboy||0),0).toFixed(2);
            return (
              <Card key={primeiro.corridaId} style={{marginBottom:10,border:"1px solid #34d399"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:10,flexWrap:"wrap",gap:8}}>
                  <div>
                    <div style={{color:"#34d399",fontWeight:800,fontSize:16}}>🏍️ {primeiro.motoboyNome || "Motoboy"}</div>
                    <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>
                      {pedidosDaCorrida.length} pedido{pedidosDaCorrida.length!==1?"s":""} nesta corrida ·{" "}
                      {/* CORRIGIDO em 24/09/2026: antes sempre dizia "saiu há X"
                          usando criado_em como base quando ele ainda nem tinha
                          retirado o pedido — dava a entender que ele já estava
                          a caminho do cliente há mais tempo do que a
                          realidade. Agora diferencia as duas fases certinho. */}
                      {primeiro.saiuEstabelecimentoEm
                        ? `saiu do estabelecimento há ${formatTempo(Date.now()-primeiro.saiuEstabelecimentoEm)}`
                        : primeiro.aceitoEm
                          ? `aceitou há ${formatTempo(Date.now()-primeiro.aceitoEm)} — ainda buscando no estabelecimento`
                          : `criado há ${formatTempo(Date.now()-primeiro.criadoEm)}`}
                    </div>
                  </div>
                  <div style={{textAlign:"right"}}>
                    <div style={{color:"#6b7280",fontSize:11}}>Vai receber</div>
                    <div style={{color:"#fbbf24",fontWeight:800,fontSize:18}}>R${totalMotoboy}</div>
                  </div>
                </div>
                {pedidosDaCorrida.map((p,i)=>{
                  const PRAZO_CHEGADA_MIN = prazoChegadaMotoboyMin();
                  // Se o pedido não tem o próprio horário de aceite (ex: adicionado
                  // pelo empresário por uma página ainda na versão antiga), usa o
                  // horário do aceite mais antigo da MESMA corrida.
                  const temposAceite = pedidosDaCorrida.map(x => x.aceitoEm).filter(Boolean);
                  const aceitoEmEfetivo = p.aceitoEm || (temposAceite.length ? Math.min(...temposAceite) : null);
                  const aindaNoEstabelecimento = p.status==="aceito" && aceitoEmEfetivo;
                  const minutosDesdeAceite = aindaNoEstabelecimento ? Math.max(0, (Date.now() - aceitoEmEfetivo) / 60000) : 0;
                  const dentroDoPrazo = minutosDesdeAceite < PRAZO_CHEGADA_MIN;
                  const minutosRestantes = Math.max(0, Math.ceil(PRAZO_CHEGADA_MIN - minutosDesdeAceite));
                  return (
                  <div key={p.id} style={{background:"#0f172a",borderRadius:8,padding:"9px 12px",marginBottom:6,opacity:p.status==="entregue"?0.6:1}}>
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:6}}>
                      <div>
                        <span style={{color:"#60a5fa",fontSize:11,fontWeight:700}}>#{i+1} — {p.clienteNome}</span>
                        <div style={{color:"#6b7280",fontSize:11,marginTop:1}}>🏪 {p.empresaNome} · 📍 {p.bairro}{p.distanciaKm ? ` · 🛣️ ${p.distanciaKm}km` : ""}</div>
                      </div>
                      {p.status==="entregue"
                        ? <Tag label="✅ Finalizado" cor="#34d399"/>
                        : <Tag label={p.status==="saiu_estabelecimento"?"🚀 A caminho do cliente":"📦 Buscando no estabelecimento"} cor={p.status==="saiu_estabelecimento"?"#34d399":"#60a5fa"}/>}
                    </div>
                    {/* Adicionado em 24/09/2026: cronômetro do prazo de 12min
                        pra chegar no estabelecimento, contado a partir do
                        aceite — pra você conferir na hora se a reclamação de
                        um estabelecimento sobre demora é real ou não. */}
                    {/* Adicionado em 18/10/2026: o cronômetro de chegada para quando o
                        motoboy clica "Cheguei na loja"; daí conta a espera do pedido. */}
                    {p.status!=="entregue" && p.chegouLojaEm && (()=>{
                      const aceitoMsEf = aceitoEmEfetivo ? Number(aceitoEmEfetivo) : null;
                      const minAteChegar = aceitoMsEf ? (p.chegouLojaEm - aceitoMsEf) / 60000 : null;
                      const noPrazo = minAteChegar != null && minAteChegar <= PRAZO_CHEGADA_MIN;
                      const fim = p.saiuEstabelecimentoEm || Date.now();
                      return (
                        <>
                          <div style={{marginTop:6,display:"inline-block",padding:"3px 10px",borderRadius:20,fontSize:11,fontWeight:800,
                            background:noPrazo?"#0d3d2e":"#3d1010",color:noPrazo?"#34d399":"#f87171"}}>
                            {`✅ Chegou na loja às ${new Date(p.chegouLojaEm).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}`}{minAteChegar != null && (noPrazo ? ` — no prazo (${formatarAtraso(minAteChegar)})` : ` — ${formatarAtraso(minAteChegar - PRAZO_CHEGADA_MIN)} de atraso`)}
                          </div>
                          <div style={{marginTop:4,marginLeft:6,display:"inline-block",padding:"3px 10px",borderRadius:20,fontSize:11,fontWeight:800,background:"#3d2a00",color:"#fbbf24"}}>
                            {p.saiuEstabelecimentoEm ? "⏳ Esperou o pedido " : "⏳ Aguardando o pedido há "}{formatTempo(fim - p.chegouLojaEm)}
                          </div>
                        </>
                      );
                    })()}
                    {aindaNoEstabelecimento && !p.chegouLojaEm && (
                      <div style={{marginTop:6,display:"inline-block",padding:"3px 10px",borderRadius:20,fontSize:11,fontWeight:800,
                        background:dentroDoPrazo?"#0d3d2e":"#3d1010",color:dentroDoPrazo?"#34d399":"#f87171"}}>
                        {dentroDoPrazo
                          ? `⏱️ Dentro do prazo — chega em até ${minutosRestantes} min`
                          : `⏱️ Motoboy está ${formatarAtraso(minutosDesdeAceite - PRAZO_CHEGADA_MIN)} atrasado`}
                      </div>
                    )}
                    {p.status!=="entregue" && (<>
                    {/* Uso raro — só quando o motoboy pediu pra trocar (ex: aceitou
                        por engano). Fica discreto de propósito, dentro de cada
                        pedido individual, pra não ser confundido com uma ação comum. */}
                    <button onClick={()=>reenviarPedidoParaFila(p.id, primeiro.motoboyNome)} disabled={reenviando===p.id}
                      style={{marginTop:8,width:"100%",padding:"7px",borderRadius:6,background:"#1a1a2e",border:"1px dashed #4b5563",color:"#6b7280",fontWeight:700,fontSize:11,cursor:reenviando===p.id?"not-allowed":"pointer",opacity:reenviando===p.id?0.5:1}}>
                      {reenviando===p.id ? "Reenviando..." : "🔄 Motoboy pediu pra trocar — devolver pra fila"}
                    </button>
                    {/* Diferente do botão acima: isso passa a corrida direto pra um
                        motoboy ESPECÍFICO escolhido agora, sem abrir pra fila geral.
                        Ajustado em 23/09/2026 a pedido do Alessandro: só mostra
                        motoboys ONLINE (offline não adianta atribuir, não vai
                        receber) e tem busca por nome, pra não precisar rolar a
                        lista toda quando tiver muita gente online. */}
                    <div style={{marginTop:6,display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"}}>
                      <input type="text" placeholder="🔎 Buscar motoboy pelo nome..."
                        value={buscaMotoboyTroca[p.id] || ""}
                        onChange={e=>setBuscaMotoboyTroca(prev=>({...prev,[p.id]:e.target.value}))}
                        style={{flex:1,minWidth:140,background:"#0f172a",border:"1px solid #374151",borderRadius:6,color:"#f9fafb",padding:"6px 8px",fontSize:12,outline:"none"}}/>
                    </div>
                    <div style={{marginTop:6,display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"}}>
                      <select value={motoboySelecionadoTroca[p.id] || ""} onChange={e=>setMotoboySelecionadoTroca(prev=>({...prev,[p.id]:e.target.value}))}
                        style={{flex:1,minWidth:140,background:"#0f172a",border:"1px solid #374151",borderRadius:6,color:"#f9fafb",padding:"6px 8px",fontSize:12}}>
                        <option value="">👤 Atribuir a um motoboy específico...</option>
                        {(motoboys||[])
                          .filter(m=>!m.banido && m.id!==p.motoboyId && m.online)
                          .filter(m=>(m.nomeCompleto||"").toLowerCase().includes((buscaMotoboyTroca[p.id]||"").toLowerCase()))
                          .map(m => <option key={m.id} value={m.id}>{m.nomeCompleto} 🟢</option>)}
                      </select>
                      <Btn small cor="azul" disabled={!motoboySelecionadoTroca[p.id] || trocandoId===p.id}
                        onClick={()=>{setTrocandoId(p.id); reatribuirParaOutroMotoboy(p.id, motoboySelecionadoTroca[p.id]);}}>
                        {trocandoId===p.id ? "..." : "Atribuir"}
                      </Btn>
                    </div>
                    </>)}
                  </div>
                  );})}
                {primeiro.motoboyTel && (
                  <div style={{display:"flex",gap:8,marginTop:8}}>
                    <a href={`https://wa.me/55${primeiro.motoboyTel.replace(/\D/g,"")}`} target="_blank" rel="noreferrer"
                      style={{background:"#0d3d2e",color:"#34d399",padding:"6px 12px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none"}}>
                      💬 Falar com o motoboy
                    </a>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── TURNO FIXO ───────────────────────────────────────────────────────────────
// Tela criada em 30/08/2026, pro plano de "motoboys de plantão" com piso
// garantido semanal. Usa duas tabelas novas e isoladas (sem FK, sem risco de
// ambiguidade com nenhuma consulta existente):
// - motoboys_turno_fixo: quem está no turno agora (com histórico de quando
//   entrou/saiu, pra nunca perder o valor de quem foi removido no meio da
//   semana — só sai da tela depois que a semana fecha de vez)
// - turno_fixo_fechamentos: uma linha PERMANENTE por semana fechada, criada
//   automaticamente toda segunda de manhã (via cron), guardando quanto cada
//   um ganhou, quanto faltou completar, e se já foi pago — nunca é apagada,
//   dá pra comparar mês a mês, ano a ano, pra sempre.
const PISO_SEMANAL_PADRAO = 455; // R$65/dia — ajustável aqui se o valor combinado mudar


// ============================================================
// TURNOS LIVRES (04/11/2026) — garantia de R$53 por turno, vagas liberadas por dia.
// Tabelas: config_turnos (1 linha), turnos_livres_vagas (data+turno), turnos_livres_inscricoes.
// O fechamento roda sozinho de madrugada (função fechar_turnos_livres, via pg_cron).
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

// Progresso do motoboy no turno (08/12/2026): quanto ja fez de entregas ate agora, contra a meta (garantia).
function ProgressoTurno({ fez, qtd, meta, encerrado, perdeu }) {
  const bateu = meta > 0 && fez >= meta;
  const fmt = (v) => Number(v).toFixed(2).replace(".", ",");
  const falta = Math.max(0, meta - fez);
  const titulo = bateu ? "🏆 Meta batida" : encerrado ? "🏁 Turno encerrado · Fez" : "Fez";
  let direita;
  if (encerrado && !bateu) direita = perdeu ? "perdeu a garantia (recebe só as entregas)" : `a completar R$${fmt(falta)} (previsto)`;
  else direita = !bateu && meta > 0 ? `faltam R$${fmt(falta)}` : "";
  return (
    <div style={{marginTop:4,maxWidth:380}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginBottom:3,flexWrap:"wrap"}}>
        <span style={{color:bateu?"#34d399":"#fbbf24",fontSize:12,fontWeight:800}}>
          {titulo} R${fmt(fez)} de R${fmt(meta)}
        </span>
        <span style={{color:encerrado && !bateu ? "#fbbf24" : "#6b7280",fontSize:11,fontWeight:encerrado && !bateu ? 700 : 400}}>{qtd} entrega{qtd!==1?"s":""}{direita ? ` · ${direita}` : ""}</span>
      </div>
      <Bar val={Math.min(fez, meta || fez)} max={meta || 1} cor={bateu?"#34d399":"#fbbf24"}/>
    </div>
  );
}

// Recusas do motoboy dentro do turno (08/12/2026): cada vez que ele tocou em "Recusar" numa corrida.
function RecusasTurno({ lista }) {
  const hora = (ts) => new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const mostrar = lista.slice(0, 6);
  return (
    <div style={{marginTop:6,background:"#3d1010",border:"1px solid #ef444466",borderRadius:8,padding:"6px 10px",maxWidth:420}}>
      <div style={{color:"#f87171",fontWeight:800,fontSize:12}}>❌ Recusou {lista.length} corrida{lista.length!==1?"s":""} neste turno</div>
      {mostrar.map((r, k) => (
        <div key={k} style={{color:"#fca5a5",fontSize:12,marginTop:2}}>{hora(r.hora)} · {r.loja}{r.bairro ? ` (${r.bairro})` : ""}</div>
      ))}
      {lista.length > mostrar.length && <div style={{color:"#fca5a5",fontSize:11,marginTop:2}}>e mais {lista.length - mostrar.length}...</div>}
    </div>
  );
}

// ─── EXCLUSÕES DE CONTA (19/12/2026) ───────────────────────────────────────────
// Pedidos de "Excluir minha conta" feitos pelo motoboy/empresário no app (tabela solicitacoes_exclusao).
// "Concluir exclusão" chama api/excluir-conta.js, que RECUSA se houver corrida/pedido em andamento,
// anonimiza os dados pessoais, bloqueia o login e NUNCA mexe em pedidos, valores ou fechamentos.
function Exclusoes({ motoboys, empresarios, onMudou }) {
  const [lista, setLista] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [trabalhando, setTrabalhando] = useState(null);
  const [msg, setMsg] = useState(null);

  async function carregar() {
    setCarregando(true);
    const { data, error } = await supabase.from("solicitacoes_exclusao")
      .select("*").order("solicitado_em", { ascending: false }).limit(200);
    if (error) setMsg({ ok:false, texto:"Erro ao carregar os pedidos: " + error.message });
    setLista(data || []);
    setCarregando(false);
    if (onMudou) onMudou();
  }
  useEffect(() => { carregar(); }, []);

  async function concluir(sol, nome) {
    if (!window.confirm(`Concluir a exclusão da conta de ${nome}?\n\nOs dados pessoais serão apagados e a pessoa não vai mais conseguir entrar. Isso não pode ser desfeito.`)) return;
    setTrabalhando(sol.id);
    setMsg(null);
    try {
      const resp = await fetch("/api/excluir-conta", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + (await tokenDoAdmin()) },
        body: JSON.stringify({ solicitacaoId: sol.id }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.success) {
        setMsg({ ok:true, texto:`✅ Exclusão concluída (${nome}). ` + (data.etapas || []).join(" · ") + ((data.avisos || []).length ? "  ⚠️ AVISOS: " + data.avisos.join(" · ") : "") });
      } else {
        setMsg({ ok:false, texto:`❌ Não foi concluída (${nome}): ` + (data.error || "erro desconhecido") });
      }
    } catch (e) {
      setMsg({ ok:false, texto:"❌ Erro de conexão: " + e.message });
    }
    setTrabalhando(null);
    carregar();
  }

  const pendentes = lista.filter(x => x.status === "pendente");
  const feitas = lista.filter(x => x.status !== "pendente");

  function nomeDe(sol) {
    if (sol.tipo === "motoboy") {
      const m = motoboys.find(x => x.id === sol.perfil_id);
      return (m?.nomeCompleto || "Motoboy").trim();
    }
    const e = empresarios.find(x => x.id === sol.perfil_id);
    return (e?.nome || "Estabelecimento").trim();
  }
  const fmt = (d) => d ? new Date(d).toLocaleString("pt-BR", { timeZone:"America/Sao_Paulo" }) : "—";

  function Linha({ sol }) {
    const nome = nomeDe(sol);
    const pend = sol.status === "pendente";
    return (
      <Card style={{marginBottom:10}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap"}}>
          <div>
            <div style={{color:"#f9fafb",fontWeight:800,fontSize:15}}>{sol.tipo === "motoboy" ? "🏍️" : "🏪"} {nome}</div>
            <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>E-mail: {sol.email || "—"} · Pedido em {fmt(sol.solicitado_em)} · origem: {sol.origem || "—"}</div>
            {sol.motivo && <div style={{color:"#d1d5db",fontSize:12,marginTop:4}}>Motivo: {sol.motivo}</div>}
            {!pend && <div style={{color:"#34d399",fontSize:12,marginTop:4}}>Concluída em {fmt(sol.concluido_em)}</div>}
          </div>
          {pend && (
            <button onClick={() => concluir(sol, nome)} disabled={trabalhando === sol.id}
              style={{padding:"9px 16px",borderRadius:10,border:"none",background:"#dc2626",color:"#fff",fontWeight:800,fontSize:13,cursor:trabalhando===sol.id?"wait":"pointer",opacity:trabalhando===sol.id?0.6:1}}>
              {trabalhando === sol.id ? "Concluindo..." : "🗑️ Concluir exclusão"}
            </button>
          )}
        </div>
      </Card>
    );
  }

  return (
    <div>
      <div style={{color:"#9ca3af",fontSize:12,marginBottom:12,lineHeight:1.6}}>
        Pedidos de exclusão de conta feitos pelo botão "Excluir minha conta" do app. Prazo prometido: até 15 dias.
        Se a pessoa ainda tiver corrida ou pedido em andamento, o sistema recusa e você tenta de novo depois.
      </div>
      {msg && <div style={{background:msg.ok?"#0d3d2e":"#3d1010",border:`1px solid ${msg.ok?"#34d399":"#ef4444"}`,borderRadius:10,padding:"10px 14px",marginBottom:12,color:msg.ok?"#34d399":"#f87171",fontSize:13}}>{msg.texto}</div>}
      {carregando && <div style={{color:"#6b7280",fontSize:13}}>Carregando...</div>}
      {!carregando && pendentes.length === 0 && <div style={{color:"#6b7280",fontSize:13,marginBottom:12}}>Nenhum pedido pendente.</div>}
      {pendentes.map(sol => <Linha key={sol.id} sol={sol}/>)}
      {feitas.length > 0 && <>
        <SectionTitle>Já concluídos</SectionTitle>
        {feitas.map(sol => <Linha key={sol.id} sol={sol}/>)}
      </>}
    </div>
  );
}

// ─── SALDOS E RECARGAS (19/12/2026) ───────────────────────────────────────────
// Aprovar/recusar pedidos de recarga dos estabelecimentos e ver saldos. Tudo passa pelas funções
// do banco (aprovar_recarga, recusar_recarga, ajustar_saldo), que só o admin consegue executar.
function SaldosRecargas({ empresarios, onMudou }) {
  const [recargas, setRecargas] = useState([]);
  const [saldos, setSaldos] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [trabalhando, setTrabalhando] = useState(null);
  const [msg, setMsg] = useState(null);
  const [ajEmp, setAjEmp] = useState("");
  const [ajValor, setAjValor] = useState("");
  const [ajDesc, setAjDesc] = useState("");
  // Valor que realmente caiu no Pix, por pedido de recarga (preenche sozinho com o valor pedido)
  const [valorRecebido, setValorRecebido] = useState({});
  const brl = (v) => "R$" + Number(v || 0).toFixed(2).replace(".", ",");
  const quando = (d) => d ? new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  const [nomesExtra, setNomesExtra] = useState({});
  const nomeDe = (id) => (empresarios || []).find(e => e.id === id)?.nome || nomesExtra[id] || "(estabelecimento)";

  async function carregar() {
    setCarregando(true);
    const [r, s] = await Promise.all([
      supabase.from("recargas_empresario").select("*").order("criado_em", { ascending: false }).limit(150),
      supabase.from("saldo_empresario").select("*").order("atualizado_em", { ascending: false }),
    ]);
    if (r.error) setMsg({ ok:false, texto:"Erro ao carregar: " + r.error.message });
    setRecargas(r.data || []);
    setSaldos(s.data || []);
    const ids = [...new Set([...(r.data || []).map(x => x.empresario_id), ...(s.data || []).map(x => x.empresario_id)])];
    if (ids.length) {
      const { data: nomes } = await supabase.from("empresarios").select("id, nome").in("id", ids);
      const mapa = {}; (nomes || []).forEach(n => { mapa[n.id] = n.nome; });
      setNomesExtra(mapa);
    }
    setCarregando(false);
    if (onMudou) onMudou();
  }
  useEffect(() => { carregar(); }, []);

  async function aprovar(r) {
    // Se o dono pagou um valor diferente do pedido, o admin corrige o valor na hora (22/12/2026):
    // aprova o pedido (entra o valor pedido) e lança a diferença como ajuste, com motivo no extrato.
    const txt = valorRecebido[r.id];
    const recebido = (txt === undefined || String(txt).trim() === "") ? Number(r.valor) : Number(String(txt).replace(",", "."));
    if (!(recebido > 0)) { setMsg({ ok:false, texto:"Digite o valor que realmente caiu no Pix (maior que zero)." }); return; }
    const pedido = Number(r.valor);
    const dif = +(recebido - pedido).toFixed(2);
    const nome = nomeDe(r.empresario_id);
    const pergunta = dif === 0
      ? `Aprovar a recarga de ${brl(pedido)} de ${nome}?\n\nConfira se o Pix de ${brl(pedido)} realmente entrou na conta antes de aprovar.`
      : `${nome} pediu ${brl(pedido)}, mas você está confirmando ${brl(recebido)}.\n\nO crédito dela vai receber ${brl(recebido)} no total (pedido de ${brl(pedido)} ${dif > 0 ? "+" : "-"} ajuste de ${brl(Math.abs(dif))}).\n\nConfira se o Pix de ${brl(recebido)} realmente entrou na conta antes de aprovar.`;
    if (!window.confirm(pergunta)) return;
    setTrabalhando(r.id); setMsg(null);
    const { error } = await supabase.rpc("aprovar_recarga", { p_id: r.id });
    if (error) {
      setMsg({ ok:false, texto:"❌ Não aprovou: " + error.message });
    } else if (dif !== 0) {
      const desc = `Recarga via Pix de ${brl(recebido)} (pedido era de ${brl(pedido)})`;
      const { error: erroAj } = await supabase.rpc("ajustar_saldo", { p_empresario: r.empresario_id, p_valor: dif, p_descricao: desc });
      setMsg(erroAj
        ? { ok:false, texto:`⚠️ O pedido de ${brl(pedido)} foi aprovado, mas o ajuste de ${brl(dif)} NÃO entrou: ${erroAj.message}. Faça o ajuste manual abaixo.` }
        : { ok:true, texto:`✅ Recarga aprovada: ${brl(recebido)} no crédito de ${nome}.` });
    } else {
      setMsg({ ok:true, texto:`✅ Recarga de ${brl(pedido)} aprovada (${nome}).` });
    }
    setTrabalhando(null); carregar();
  }
  async function recusar(r) {
    const obs = window.prompt(`Recusar a recarga de ${brl(r.valor)} de ${nomeDe(r.empresario_id)}.\nMotivo (opcional):`, "");
    if (obs === null) return;
    setTrabalhando(r.id); setMsg(null);
    const { error } = await supabase.rpc("recusar_recarga", { p_id: r.id, p_obs: obs || null });
    setMsg(error ? { ok:false, texto:"❌ Não recusou: " + error.message } : { ok:true, texto:"Recarga recusada." });
    setTrabalhando(null); carregar();
  }
  async function ajustar() {
    const v = Number(String(ajValor).replace(",", "."));
    if (!ajEmp || !v || !ajDesc.trim()) { setMsg({ ok:false, texto:"Escolha o estabelecimento, o valor (positivo soma, negativo tira) e escreva o motivo." }); return; }
    if (!window.confirm(`Ajustar o crédito de ${nomeDe(ajEmp)} em ${v > 0 ? "+" : ""}${brl(v)}?\nMotivo: ${ajDesc}`)) return;
    setTrabalhando("ajuste"); setMsg(null);
    const { error } = await supabase.rpc("ajustar_saldo", { p_empresario: ajEmp, p_valor: v, p_descricao: ajDesc.trim() });
    setMsg(error ? { ok:false, texto:"❌ Não ajustou: " + error.message } : { ok:true, texto:"✅ Crédito ajustado." });
    if (!error) { setAjValor(""); setAjDesc(""); }
    setTrabalhando(null); carregar();
  }

  const pendentes = recargas.filter(x => x.status === "pendente");
  const resolvidas = recargas.filter(x => x.status !== "pendente").slice(0, 30);
  const th = {color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1};

  return (
    <div>
      <SectionTitle>💰 Créditos e recargas</SectionTitle>
      {msg && <div style={{background:msg.ok?"#0d3d2e":"#3d1010",border:`1px solid ${msg.ok?"#34d399":"#ef4444"}`,borderRadius:8,padding:"10px 14px",marginBottom:12,color:msg.ok?"#34d399":"#f87171",fontSize:13}}>{msg.texto}</div>}

      <Card style={{marginBottom:14,border:pendentes.length?"1px solid #f59e0b":undefined}}>
        <div style={th}>⏳ Pedidos aguardando ({pendentes.length})</div>
        {carregando && <div style={{color:"#6b7280",fontSize:13,marginTop:8}}>Carregando...</div>}
        {!carregando && pendentes.length === 0 && <div style={{color:"#6b7280",fontSize:13,marginTop:8}}>Nenhum pedido de recarga pendente.</div>}
        {pendentes.map(r => (
          <div key={r.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap",padding:"10px 0",borderTop:"1px solid #1f2937",marginTop:8}}>
            <div>
              <div style={{color:"#f9fafb",fontWeight:800,fontSize:15}}>{nomeDe(r.empresario_id)} · {brl(r.valor)}</div>
              <div style={{color:"#6b7280",fontSize:12}}>Pedido em {quando(r.criado_em)} · só aprove depois de ver o Pix na conta e o comprovante</div>
            </div>
            <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
              <label style={{color:"#9ca3af",fontSize:11,display:"flex",flexDirection:"column",gap:2}}>
                Valor que caiu no Pix
                <input value={valorRecebido[r.id] ?? String(r.valor)} onChange={ev=>setValorRecebido(p=>({...p,[r.id]:ev.target.value}))}
                  inputMode="decimal" style={{width:90,background:"#0f172a",border:"1px solid #374151",borderRadius:6,color:"#f9fafb",padding:"6px 8px",fontSize:13}}/>
              </label>
              <Btn small onClick={()=>aprovar(r)} disabled={trabalhando===r.id}>✅ Aprovar</Btn>
              <Btn small cor="perigo" onClick={()=>recusar(r)} disabled={trabalhando===r.id}>Recusar</Btn>
            </div>
          </div>
        ))}
      </Card>

      <Card style={{marginBottom:14}}>
        <div style={th}>Créditos atuais</div>
        {saldos.length === 0 && <div style={{color:"#6b7280",fontSize:13,marginTop:8}}>Nenhum estabelecimento com crédito ainda.</div>}
        {saldos.map(s => (
          <div key={s.empresario_id} style={{display:"flex",justifyContent:"space-between",padding:"8px 0",borderTop:"1px solid #1f2937",marginTop:6}}>
            <span style={{color:"#f9fafb",fontSize:13}}>{nomeDe(s.empresario_id)}</span>
            <b style={{color:Number(s.saldo)>0?"#34d399":"#9ca3af",fontSize:14}}>{brl(s.saldo)}</b>
          </div>
        ))}
      </Card>

      <Card style={{marginBottom:14}}>
        <div style={th}>Ajuste manual de crédito</div>
        <div style={{color:"#6b7280",fontSize:12,margin:"6px 0 10px"}}>Use só pra corrigir algo. Valor positivo soma, negativo tira. Fica registrado no extrato da loja.</div>
        <SelInput label="Estabelecimento" value={ajEmp} onChange={setAjEmp}>
          <option value="">Escolha...</option>
          {(empresarios || []).slice().sort((a,b)=>String(a.nome).localeCompare(String(b.nome))).map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}
        </SelInput>
        <Inp label="Valor (ex: 10 ou -10)" value={ajValor} onChange={setAjValor}/>
        <Inp label="Motivo (a loja vê isso no extrato)" value={ajDesc} onChange={setAjDesc}/>
        <Btn onClick={ajustar} disabled={trabalhando==="ajuste"} cor="amarelo">Aplicar ajuste</Btn>
      </Card>

      <Card>
        <div style={th}>Últimos pedidos resolvidos</div>
        {resolvidas.length === 0 && <div style={{color:"#6b7280",fontSize:13,marginTop:8}}>Nada ainda.</div>}
        {resolvidas.map(r => (
          <div key={r.id} style={{display:"flex",justifyContent:"space-between",gap:8,padding:"8px 0",borderTop:"1px solid #1f2937",marginTop:6,flexWrap:"wrap"}}>
            <span style={{color:"#f9fafb",fontSize:13}}>{nomeDe(r.empresario_id)} · {brl(r.valor)}{r.observacao ? <span style={{color:"#6b7280"}}> · {r.observacao}</span> : null}</span>
            <span style={{color:r.status==="aprovada"?"#34d399":"#f87171",fontSize:12,fontWeight:700}}>{r.status==="aprovada"?"Aprovada":"Recusada"} · {quando(r.resolvido_em)}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}

function TurnosLivres({ motoboys }) {
  const [cfg, setCfg] = useState(null);
  const [vagas, setVagas] = useState({});
  const [insc, setInsc] = useState([]);
  const [prog, setProg] = useState({});
  const [recusas, setRecusas] = useState({});
  const [carregando, setCarregando] = useState(true);
  const [addSel, setAddSel] = useState({});
  const [diasSel, setDiasSel] = useState([]);
  const [qtdAlmoco, setQtdAlmoco] = useState(1);
  const [qtdNoite, setQtdNoite] = useState(1);
  const hoje = dataLocalISO();
  const nomeDe = (id) => (motoboys.find(m => m.id === id)?.nomeCompleto) || "Motoboy";
  const rotulo = (t) => t === "almoco" ? "☀️ Almoço" : "🌙 Noite";
  const diaFmt = (iso) => {
    const d = new Date(iso + "T12:00:00-03:00");
    return d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
  };
  const proximos7 = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i); return dataLocalISO(d);
  });
  // Dias mostrados nos cartões: os próximos 7 + qualquer dia futuro que já tenha vaga aberta ou reserva.
  const diasComVaga = Object.keys(vagas).filter(k => vagas[k] > 0).map(k => k.split("|")[0]);
  const diasComReserva = insc.filter(i => !i.cancelado_em && i.data >= hoje).map(i => i.data);
  const dias = [...new Set([...proximos7, ...diasComVaga.filter(d => d >= hoje), ...diasComReserva])].sort();
  // Calendário (só do Admin) para escolher dias de qualquer mês.
  const [mesCal, setMesCal] = useState(() => { const n = new Date(); return { y: n.getFullYear(), m: n.getMonth() }; });
  const nomeMes = new Date(mesCal.y, mesCal.m, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const diasDoMes = new Date(mesCal.y, mesCal.m + 1, 0).getDate();
  const primeiroDow = new Date(mesCal.y, mesCal.m, 1).getDay();
  const isoDia = (n) => `${mesCal.y}-${String(mesCal.m + 1).padStart(2, "0")}-${String(n).padStart(2, "0")}`;
  function mudarMes(delta) {
    setMesCal(c => { const d = new Date(c.y, c.m + delta, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  }
  function alternarDiaSemana(dow) {
    const doDow = [];
    for (let n = 1; n <= diasDoMes; n++) {
      if (new Date(mesCal.y, mesCal.m, n).getDay() === dow && isoDia(n) >= hoje) doDow.push(isoDia(n));
    }
    if (doDow.length === 0) return;
    setDiasSel(p => doDow.every(d => p.includes(d)) ? p.filter(d => !doDow.includes(d)) : [...new Set([...p, ...doDow])]);
  }

  async function carregar() {
    const { data: c } = await supabase.from("config_turnos").select("*").eq("id", 1).maybeSingle();
    setCfg(c || null);
    const { data: v } = await supabase.from("turnos_livres_vagas").select("*").gte("data", hoje);
    const mapa = {}; (v || []).forEach(x => { mapa[x.data + "|" + x.turno] = x.vagas; });
    setVagas(mapa);
    const ini = new Date(); ini.setDate(ini.getDate() - 35);
    const { data: i } = await supabase.from("turnos_livres_inscricoes").select("*")
      .gte("data", dataLocalISO(ini)).order("data", { ascending: false });
    setInsc(i || []);
    // Quanto cada motoboy ja fez no turno (08/12/2026) - MESMA conta do fechamento da madrugada
    // (fechar_turnos_livres): soma taxa_motoboy dos pedidos entregues (ou cancelamento cobrado)
    // cujo horario (entregue_em, senao cancelado_em, senao criado_em) cai dentro da janela do turno.
    try {
      const janelaDe = (data, turno) => janelaTurno(c, data, turno);
      const agora = Date.now();
      const abertas = (i || [])
        .filter(x => !x.cancelado_em)   // 10/12/2026: inclui turnos ja fechados, para o historico mostrar quantas entregas cada um fez
        .map(x => ({ x, j: janelaDe(x.data, x.turno) }))
        .filter(o => o.j && agora >= o.j.ini.getTime());
      if (abertas.length === 0) {
        setProg({});
      } else {
        const ids = [...new Set(abertas.map(o => o.x.motoboy_id))];
        const minIni = new Date(Math.min(...abertas.map(o => o.j.ini.getTime())) - 6 * 3600 * 1000).toISOString();
        // o Supabase devolve no maximo 1.000 linhas por busca: pede pagina por pagina ate acabar
        let peds = [];
        for (let pg = 0; pg < 20; pg++) {
          const { data: parte, error: erroPeds } = await supabase.from("pedidos")
            .select("motoboy_id, taxa_motoboy, status, cancelamento_cobrado, entregue_em, cancelado_em, criado_em")
            .in("motoboy_id", ids).gte("criado_em", minIni).order("criado_em", { ascending: true })
            .range(pg * 1000, pg * 1000 + 999);
          if (erroPeds || !parte) break;
          peds = peds.concat(parte);
          if (parte.length < 1000) break;
        }
        const mapa = {};
        abertas.forEach(({ x, j }) => {
          let fez = 0, qtd = 0;
          (peds || []).forEach(p => {
            if (p.motoboy_id !== x.motoboy_id) return;
            if (!(p.status === "entregue" || p.cancelamento_cobrado === true)) return;
            const ref = new Date(p.entregue_em || p.cancelado_em || p.criado_em);
            if (ref >= j.ini && ref < j.fim) { fez += Number(p.taxa_motoboy) || 0; qtd += 1; }
          });
          mapa[x.id] = { fez: +fez.toFixed(2), qtd };
        });
        setProg(mapa);
      }
      // Recusas (08/12/2026): le acoes_motoboy (acao = "recusado", gravada pelo app quando o motoboy
      // toca em Recusar) dentro da janela de cada turno, e junta o nome da loja e o bairro do pedido.
      const todas = (i || [])
        .filter(x => !x.cancelado_em)
        .map(x => ({ x, j: janelaDe(x.data, x.turno) }))
        .filter(o => o.j && agora >= o.j.ini.getTime());
      if (todas.length === 0) {
        setRecusas({});
      } else {
        const idsMb = [...new Set(todas.map(o => o.x.motoboy_id))];
        const desde = new Date(Math.min(...todas.map(o => o.j.ini.getTime()))).toISOString();
        const { data: acs } = await supabase.from("acoes_motoboy")
          .select("motoboy_id, pedido_id, criado_em")
          .eq("acao", "recusado").in("motoboy_id", idsMb).gte("criado_em", desde)
          .order("criado_em", { ascending: true });
        const idsPed = [...new Set((acs || []).map(a => a.pedido_id).filter(Boolean))];
        const infoPed = {};
        if (idsPed.length > 0) {
          const { data: ps } = await supabase.from("pedidos").select("id, bairro, empresarios(nome)").in("id", idsPed);
          (ps || []).forEach(pd => { infoPed[pd.id] = { bairro: pd.bairro, loja: pd.empresarios?.nome }; });
        }
        const mr = {};
        todas.forEach(({ x, j }) => {
          const lista = (acs || [])
            .filter(a => a.motoboy_id === x.motoboy_id && new Date(a.criado_em) >= j.ini && new Date(a.criado_em) < j.fim)
            .map(a => ({ hora: a.criado_em, loja: infoPed[a.pedido_id]?.loja || "Estabelecimento", bairro: infoPed[a.pedido_id]?.bairro || "" }));
          if (lista.length > 0) mr[x.id] = lista;
        });
        setRecusas(mr);
      }
    } catch (e) { console.log("Nao consegui calcular o progresso dos turnos:", e); }
    setCarregando(false);
  }
  useEffect(() => { carregar(); const t = setInterval(carregar, 15000); return () => clearInterval(t); }, []);

  async function salvarCfg() {
    const { error } = await supabase.from("config_turnos").update({
      piso: Number(cfg.piso) || 0,
      almoco_inicio: cfg.almoco_inicio, almoco_fim: cfg.almoco_fim,
      noite_inicio: cfg.noite_inicio, noite_fim: cfg.noite_fim,
      antecedencia_min: Number(cfg.antecedencia_min) || 0,
      cancelar_ate_min: Number(cfg.cancelar_ate_min) || 0,
    }).eq("id", 1);
    if (error) { alert("Erro ao salvar: " + error.message); return; }
    alert("✅ Configuração dos turnos salva.");
  }
  async function mudarVagas(data, turno, n) {
    const { error } = await supabase.from("turnos_livres_vagas").upsert({ data, turno, vagas: Number(n) }, { onConflict: "data,turno" });
    if (error) { alert("Erro: " + error.message); return; }
    setVagas(p => ({ ...p, [data + "|" + turno]: Number(n) }));
  }
  async function abrirDiasMarcados() {
    if (diasSel.length === 0) { alert("Marque pelo menos um dia."); return; }
    const lista = [...diasSel].sort();
    const nomes = lista.map(diaFmt).join(", ");
    if (!window.confirm(`Abrir ${qtdAlmoco} vaga(s) no almoço e ${qtdNoite} na noite em: ${nomes}?`)) return;
    const linhas = [];
    const pulados = [];
    lista.forEach(data => {
      [["almoco", Number(qtdAlmoco)], ["noite", Number(qtdNoite)]].forEach(([turno, n]) => {
        const reservadas = insc.filter(i => i.data === data && i.turno === turno && !i.cancelado_em).length;
        if (n < reservadas) { pulados.push(`${diaFmt(data)} ${turno === "almoco" ? "almoço" : "noite"}`); return; }
        linhas.push({ data, turno, vagas: n });
      });
    });
    if (linhas.length > 0) {
      const { error } = await supabase.from("turnos_livres_vagas").upsert(linhas, { onConflict: "data,turno" });
      if (error) { alert("Erro: " + error.message); return; }
    }
    if (pulados.length > 0) alert("Estes turnos não foram alterados porque já têm mais motoboys reservados do que o número de vagas pedido: " + pulados.join("; "));
    setDiasSel([]);
    carregar();
  }
  async function adicionar(data, turno, id) {
    const key = data + "|" + turno;
    if (!id) return;
    const { error } = await supabase.from("turnos_livres_inscricoes").insert({ data, turno, motoboy_id: id });
    if (error) { alert("Erro: " + error.message); return; }
    setAddSel(p => ({ ...p, [key]: "" }));
    carregar();
  }
  async function removerReserva(id) {
    if (!window.confirm("Remover esta reserva?")) return;
    await supabase.from("turnos_livres_inscricoes").update({ cancelado_em: new Date().toISOString() }).eq("id", id);
    carregar();
  }
  async function restaurarGarantia(i) {
    if (!window.confirm("Restaurar a garantia deste motoboy neste turno?")) return;
    const falta = i.fechado_em ? Math.max(0, (Number(i.piso) || 0) - (Number(i.ganho_entregas) || 0)) : null;
    await supabase.from("turnos_livres_inscricoes").update({
      perdeu_garantia: false, saiu_offline_em: null,
      ...(falta !== null ? { valor_completar: falta } : {}),
    }).eq("id", i.id);
    carregar();
  }
  async function marcarPago(i, pago) {
    // pago_em (08/12/2026): guarda o dia em que o pagamento foi marcado, para o motoboy ver "MotoFast pagou em dd/mm".
    await supabase.from("turnos_livres_inscricoes").update({ pago, pago_em: pago ? new Date().toISOString() : null }).eq("id", i.id);
    carregar();
  }

  if (carregando) return <div style={{color:"#6b7280",padding:20}}>Carregando...</div>;
  if (!cfg) return <div style={{color:"#f87171",padding:20}}>Não achei a configuração dos turnos. Rode o SQL dos turnos livres no Supabase.</div>;

  const ativas = insc.filter(i => !i.cancelado_em);
  const passados = ativas.filter(i => {
    if (i.data < hoje || i.fechado_em) return true;
    const j = janelaTurno(cfg, i.data, i.turno);
    return !!j && Date.now() >= j.fim.getTime(); // turno de hoje que ja terminou (resultado previsto ate o fechamento)
  });
  const totalCompletar = +passados.filter(i => i.fechado_em && !i.pago).reduce((s, i) => s + (Number(i.valor_completar) || 0), 0).toFixed(2);
  const campo = { background:"#111827", border:"1px solid #374151", borderRadius:8, color:"#f9fafb", padding:"8px 10px", fontSize:13, width:"100%", boxSizing:"border-box" };
  const fmtH = (ts) => ts ? new Date(ts).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";

  return (
    <div>
      <div style={{marginBottom:16}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>🗓️ Turnos Livres — Garantia por turno</div>
        <div style={{color:"#6b7280",fontSize:13}}>Você libera as vagas de cada dia; o motoboy reserva sozinho. Ficou online até o fim = garantia de R${Number(cfg.piso).toFixed(2).replace(".", ",")}.</div>
      </div>

      <Card style={{marginBottom:16,background:"#0f172a"}}>
        <SectionTitle>⚙️ Valores e horários</SectionTitle>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:10}}>
          {[
            ["Garantia (R$)","piso","number"],["Almoço começa","almoco_inicio","text"],["Almoço termina","almoco_fim","text"],
            ["Noite começa","noite_inicio","text"],["Noite termina","noite_fim","text"],["Reservar até (min antes)","antecedencia_min","number"],["Sair do turno até (min antes)","cancelar_ate_min","number"],
          ].map(([rot, k, tp]) => (
            <div key={k}>
              <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,marginBottom:3}}>{rot}</div>
              <input type={tp} value={cfg[k] ?? ""} onChange={e => setCfg(c => ({ ...c, [k]: e.target.value }))} style={campo} placeholder={tp==="text"?"hh:mm":""}/>
            </div>
          ))}
        </div>
        <div style={{marginTop:10}}><Btn onClick={salvarCfg}>💾 Salvar</Btn></div>
      </Card>

      <Card style={{marginBottom:16,background:"#0f172a"}}>
        <SectionTitle>⚡ Abrir vários dias de uma vez</SectionTitle>
        <div style={{color:"#9ca3af",fontSize:12,marginBottom:8}}>Escolha os dias no calendário (de qualquer mês, em qualquer ordem), defina as vagas e clique em Abrir.</div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
          <button onClick={() => mudarMes(-1)} style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#d1d5db",padding:"6px 12px",cursor:"pointer",fontWeight:800}}>‹</button>
          <div style={{color:"#f9fafb",fontWeight:800,fontSize:14,textTransform:"capitalize"}}>{nomeMes}</div>
          <button onClick={() => mudarMes(1)} style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#d1d5db",padding:"6px 12px",cursor:"pointer",fontWeight:800}}>›</button>
        </div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(7,1fr)",gap:4,marginBottom:8}}>
          {["D","S","T","Q","Q","S","S"].map((l, i) => <div key={i} style={{textAlign:"center",color:"#6b7280",fontSize:11,fontWeight:700}}>{l}</div>)}
          {Array.from({ length: primeiroDow }, (_, i) => <div key={"v" + i}/>)}
          {Array.from({ length: diasDoMes }, (_, i) => {
            const n = i + 1, iso = isoDia(n);
            const passado = iso < hoje;
            const on = diasSel.includes(iso);
            const aberto = (vagas[iso + "|almoco"] || 0) > 0 || (vagas[iso + "|noite"] || 0) > 0;
            return (
              <button key={iso} disabled={passado}
                onClick={() => setDiasSel(p => on ? p.filter(x => x !== iso) : [...p, iso])}
                style={{padding:"8px 0",borderRadius:8,border:`1px solid ${on?"#34d399":aberto?"#3b82f6":"#1f2937"}`,background:on?"#0d3d2e":"#111827",color:passado?"#374151":on?"#34d399":"#d1d5db",fontSize:13,fontWeight:700,cursor:passado?"not-allowed":"pointer",position:"relative"}}>
                {n}{aberto && <span style={{position:"absolute",top:2,right:4,width:5,height:5,borderRadius:"50%",background:"#3b82f6"}}/>}
              </button>
            );
          })}
        </div>
        <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:10,alignItems:"center"}}>
          <span style={{color:"#6b7280",fontSize:11,fontWeight:700}}>Atalhos do mês:</span>
          {[["Domingos",0],["Segundas",1],["Terças",2],["Quartas",3],["Quintas",4],["Sextas",5],["Sábados",6]].map(([rot, dow]) => (
            <button key={dow} onClick={() => alternarDiaSemana(dow)}
              style={{padding:"5px 9px",borderRadius:8,border:"1px solid #374151",background:"transparent",color:"#9ca3af",fontSize:11,fontWeight:700,cursor:"pointer"}}>{rot}</button>
          ))}
          <button onClick={() => setDiasSel([])} style={{padding:"5px 9px",borderRadius:8,border:"1px solid #ef444466",background:"transparent",color:"#f87171",fontSize:11,fontWeight:700,cursor:"pointer"}}>Limpar</button>
        </div>
        <div style={{color:"#6b7280",fontSize:11,marginBottom:8}}>🔵 = dia que já tem vaga aberta · {diasSel.length} dia{diasSel.length!==1?"s":""} marcado{diasSel.length!==1?"s":""} (a marcação continua ao trocar de mês)</div>
        <div style={{display:"flex",gap:10,flexWrap:"wrap",alignItems:"flex-end"}}>
          <div>
            <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,marginBottom:3}}>☀️ Vagas no almoço</div>
            <select value={qtdAlmoco} onChange={e => setQtdAlmoco(e.target.value)} style={{...campo,width:"auto"}}>
              {[0,1,2,3,4,5].map(x => <option key={x} value={x}>{x===0?"Fechado":`${x} vaga${x>1?"s":""}`}</option>)}
            </select>
          </div>
          <div>
            <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,marginBottom:3}}>🌙 Vagas na noite</div>
            <select value={qtdNoite} onChange={e => setQtdNoite(e.target.value)} style={{...campo,width:"auto"}}>
              {[0,1,2,3,4,5].map(x => <option key={x} value={x}>{x===0?"Fechado":`${x} vaga${x>1?"s":""}`}</option>)}
            </select>
          </div>
          <Btn onClick={abrirDiasMarcados} disabled={diasSel.length === 0}>Abrir os dias marcados</Btn>
        </div>
      </Card>

      <SectionTitle>Dias abertos e próximos 7 dias — ajuste as vagas de cada um (0 = fechado)</SectionTitle>
      {dias.map(data => (
        <Card key={data} style={{marginBottom:10}}>
          <div style={{color:"#f9fafb",fontWeight:800,fontSize:14,marginBottom:8,textTransform:"capitalize"}}>{diaFmt(data)}{data===hoje?" · hoje":""}</div>
          {["almoco","noite"].map(turno => {
            const key = data + "|" + turno;
            const n = vagas[key] || 0;
            const reservas = ativas.filter(i => i.data === data && i.turno === turno && !i.cancelado_em);
            const jaIds = new Set(reservas.map(r => r.motoboy_id));
            const jan = janelaTurno(cfg, data, turno);
            const encerrado = !!jan && Date.now() >= jan.fim.getTime();
            return (
              <div key={turno} style={{borderTop:"1px solid #1f2937",padding:"8px 0"}}>
                <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
                  <div style={{color:"#d1d5db",fontWeight:700,fontSize:13,minWidth:130}}>
                    {rotulo(turno)} <span style={{color:"#6b7280",fontWeight:600}}>{turno==="almoco"?`${cfg.almoco_inicio}–${cfg.almoco_fim}`:`${cfg.noite_inicio}–${cfg.noite_fim}`}</span>
                    {encerrado && (reservas.length > 0 || n > 0) && <span style={{marginLeft:8,background:"#1f2937",border:"1px solid #fbbf2466",color:"#fbbf24",borderRadius:6,fontSize:11,fontWeight:800,padding:"2px 8px"}}>🏁 Turno encerrado</span>}
                  </div>
                  <select value={n} onChange={e => mudarVagas(data, turno, e.target.value)} style={{...campo,width:"auto"}}>
                    {[0,1,2,3,4,5].map(x => <option key={x} value={x}>{x===0?"Fechado":`${x} vaga${x>1?"s":""}`}</option>)}
                  </select>
                  <div style={{color:"#6b7280",fontSize:12}}>{reservas.length}/{n} reservada{reservas.length!==1?"s":""}</div>
                </div>
                {reservas.map(r => (
                  <div key={r.id} style={{marginTop:6}}>
                    <div style={{display:"flex",alignItems:"center",gap:8,color:"#34d399",fontSize:13,fontWeight:600}}>
                      🏍️ {nomeDe(r.motoboy_id)}
                      <button onClick={() => removerReserva(r.id)} style={{background:"transparent",border:"1px solid #ef444466",color:"#f87171",borderRadius:6,fontSize:11,cursor:"pointer",padding:"2px 8px"}}>remover</button>
                    </div>
                    {prog[r.id] && <ProgressoTurno fez={prog[r.id].fez} qtd={prog[r.id].qtd} meta={Number(r.piso ?? cfg.piso) || 0} encerrado={encerrado} perdeu={!!r.perdeu_garantia}/>}
                    {!encerrado && r.perdeu_garantia && <div style={{color:"#f87171",fontSize:12,fontWeight:700,marginTop:4}}>⚠️ Ficou mais de 10 min offline — perdeu a garantia</div>}
                    {/* 10/12/2026: aviso ao vivo. O banco só grava a perda quando o motoboy volta online (ou no fechamento da madrugada); aqui mostramos já quanto tempo ele está offline. */}
                    {!encerrado && !r.perdeu_garantia && r.saiu_offline_em && (() => {
                      const min = Math.floor((Date.now() - new Date(r.saiu_offline_em).getTime()) / 60000);
                      if (isNaN(min) || min < 0) return null;
                      return min > 10
                        ? <div style={{color:"#f87171",fontSize:12,fontWeight:700,marginTop:4}}>⚠️ Offline há {min} min (saiu às {fmtH(r.saiu_offline_em)}) — passou de 10 min, perde a garantia deste turno</div>
                        : <div style={{color:"#fbbf24",fontSize:12,fontWeight:700,marginTop:4}}>⏳ Offline há {min} min (saiu às {fmtH(r.saiu_offline_em)}) — a garantia cai se passar de 10 min seguidos</div>;
                    })()}
                    {recusas[r.id] && <RecusasTurno lista={recusas[r.id]}/>}
                  </div>
                ))}
                <div style={{marginTop:6}}>
                  <input value={addSel[key] || ""} onChange={e => setAddSel(p => ({ ...p, [key]: e.target.value }))}
                    placeholder="🔎 Buscar motoboy pelo nome para colocar neste turno..." style={campo}/>
                  {(addSel[key] || "").trim().length >= 1 && (
                    <div style={{marginTop:4,display:"flex",flexDirection:"column",gap:4}}>
                      {motoboys
                        .filter(m => !m.banido && !jaIds.has(m.id) && (m.nomeCompleto || "").toLowerCase().includes((addSel[key] || "").trim().toLowerCase()))
                        .slice(0, 6)
                        .map(m => (
                          <button key={m.id} onClick={() => adicionar(data, turno, m.id)}
                            style={{textAlign:"left",background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"8px 10px",fontSize:13,cursor:"pointer"}}>
                            ➕ {m.nomeCompleto}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </Card>
      ))}

      <div style={{marginTop:22}}>
        <SectionTitle>💰 Quem trabalhou — para pagar na terça</SectionTitle>
        <Card style={{marginBottom:12,background:"#0f172a"}}>
          <div style={{color:"#9ca3af",fontSize:12}}>Total a completar (ainda não pago)</div>
          <div style={{color:"#fbbf24",fontWeight:900,fontSize:26}}>R${totalCompletar.toFixed(2).replace(".", ",")}</div>
          <div style={{color:"#6b7280",fontSize:11,marginTop:2}}>Só soma turnos já fechados. O fechamento roda sozinho de madrugada, depois que o turno acaba.</div>
        </Card>
        {(() => {
          // 10/12/2026: resumo para estimativas (media de entregas e valor por entrega nos turnos listados abaixo)
          const com = passados.filter(i => prog[i.id] && prog[i.id].qtd > 0);
          if (com.length === 0) return null;
          const totQtd = com.reduce((s, i) => s + prog[i.id].qtd, 0);
          const totFez = com.reduce((s, i) => s + prog[i.id].fez, 0);
          const mediaQtd = totQtd / com.length;
          const porEntrega = totFez / totQtd;
          const meta = Number(cfg.piso) || 0;
          const paraMeta = porEntrega > 0 ? Math.ceil(meta / porEntrega) : 0;
          const fm = (v) => v.toFixed(2).replace(".", ",");
          return (
            <Card style={{marginBottom:12,background:"#0f172a"}}>
              <div style={{color:"#9ca3af",fontSize:12}}>Resumo dos {com.length} turno{com.length!==1?"s":""} abaixo (últimos 35 dias)</div>
              <div style={{color:"#f9fafb",fontSize:14,fontWeight:700,marginTop:4}}>
                {totQtd} entregas no total · média de {mediaQtd.toFixed(1).replace(".", ",")} por turno · R${fm(porEntrega)} por entrega em média
              </div>
              {paraMeta > 0 && <div style={{color:"#fbbf24",fontSize:12,marginTop:3}}>Com essa média, em torno de {paraMeta} entregas pagam a meta de R${fm(meta)}.</div>}
            </Card>
          );
        })()}
        {passados.length === 0 && <div style={{color:"#6b7280",fontSize:13}}>Ainda não há turnos encerrados.</div>}
        {passados.map(i => {
          const fechado = !!i.fechado_em;
          const completar = Number(i.valor_completar) || 0;
          return (
            <Card key={i.id} style={{marginBottom:8,padding:"12px 14px"}}>
              <div style={{display:"flex",justifyContent:"space-between",gap:10,flexWrap:"wrap"}}>
                <div>
                  <div style={{color:"#f9fafb",fontWeight:800,fontSize:14}}>🏍️ {nomeDe(i.motoboy_id)}</div>
                  <div style={{color:"#9ca3af",fontSize:12,textTransform:"capitalize"}}>{diaFmt(i.data)} · {rotulo(i.turno)}</div>
                  {i.perdeu_garantia
                    ? <div style={{color:"#f87171",fontSize:12,fontWeight:700,marginTop:3}}>⚠️ Ficou mais de 10 min offline{i.saiu_offline_em?` (saiu às ${fmtH(i.saiu_offline_em)})`:""} — perdeu a garantia (recebe só as entregas)</div>
                    : (() => {
                        // 10/12/2026: turno acabou mas o fechamento da madrugada ainda não rodou. Se ele estava offline
                        // há mais de 10 min quando o turno acabou, o fechamento vai tirar a garantia; avisa já.
                        const jan = janelaTurno(cfg, i.data, i.turno);
                        const ini = i.saiu_offline_em ? Math.max(new Date(i.saiu_offline_em).getTime(), jan ? jan.ini.getTime() : 0) : null;
                        const vaiPerder = !i.fechado_em && ini !== null && jan && (jan.fim.getTime() - ini) > 10 * 60000;
                        return vaiPerder
                          ? <div style={{color:"#f87171",fontSize:12,fontWeight:700,marginTop:3}}>⚠️ Estava offline (desde {fmtH(i.saiu_offline_em)}) quando o turno acabou, mais de 10 min — perde a garantia no fechamento da madrugada</div>
                          : <div style={{color:"#34d399",fontSize:12,fontWeight:700,marginTop:3}}>✅ Cumpriu o turno (sem ficar mais de 10 min offline){!i.fechado_em ? " — confirmado no fechamento" : ""}</div>;
                      })()}
                  {recusas[i.id]
                    ? <RecusasTurno lista={recusas[i.id]}/>
                    : <div style={{color:"#6b7280",fontSize:12,marginTop:3}}>Nenhuma recusa neste turno</div>}
                </div>
                <div style={{textAlign:"right"}}>
                  {fechado ? (<>
                    <div style={{color:"#9ca3af",fontSize:12}}>Fez em entregas: <b style={{color:"#f9fafb"}}>R${(Number(i.ganho_entregas)||0).toFixed(2).replace(".", ",")}</b>{prog[i.id] ? <> · <b style={{color:"#f9fafb"}}>{prog[i.id].qtd} entrega{prog[i.id].qtd!==1?"s":""}</b></> : null}</div>
                    {completar > 0
                      ? <div style={{color:"#fbbf24",fontWeight:900,fontSize:16}}>Completar R${completar.toFixed(2).replace(".", ",")}</div>
                      : <div style={{color:"#34d399",fontWeight:800,fontSize:13}}>{i.perdeu_garantia ? "Nada a completar" : "Bateu a meta — nada a completar"}</div>}
                  </>) : (<>
                    {prog[i.id] && <ProgressoTurno fez={prog[i.id].fez} qtd={prog[i.id].qtd} meta={Number(i.piso ?? cfg.piso) || 0} encerrado={true} perdeu={!!i.perdeu_garantia}/>}
                    <div style={{color:"#6b7280",fontSize:12}}>Valor final confirmado no fechamento da madrugada</div>
                  </>)}
                </div>
              </div>
              <div style={{display:"flex",gap:6,marginTop:8,flexWrap:"wrap"}}>
                {i.perdeu_garantia && <Btn small cor="cinza" onClick={() => restaurarGarantia(i)}>Restaurar garantia</Btn>}
                {fechado && completar > 0 && (
                  <Btn small cor={i.pago?"cinza":"verde"} onClick={() => marcarPago(i, !i.pago)}>{i.pago ? "✅ Pago (desfazer)" : "Marcar como pago"}</Btn>
                )}
                {fechado && completar > 0 && i.pago && i.pago_em && (
                  <span style={{color:"#6b7280",fontSize:12,alignSelf:"center"}}>pago em {new Date(i.pago_em).toLocaleDateString("pt-BR")}</span>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

function TurnoFixo({ motoboys, historico }) {
  const [turnoFixo, setTurnoFixo] = useState([]);
  const [fechamentos, setFechamentos] = useState([]);
  const [acoes, setAcoes] = useState([]);
  const [substituicoes, setSubstituicoes] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [novoMotoboyId, setNovoMotoboyId] = useState("");
  const [novoTurno, setNovoTurno] = useState("dia");
  const [substTitularId, setSubstTitularId] = useState(null); // qual card abriu o formulário de substituição
  const [substMotoboyId, setSubstMotoboyId] = useState("");
  const [substData, setSubstData] = useState(dataLocalISO());

  async function carregar() {
    // Busca TODOS (ativos e removidos recentemente) — a tela decide o que
    // mostrar com base nas datas, não só no campo "ativo".
    const { data: tfData } = await supabase
      .from("motoboys_turno_fixo")
      .select("*")
      .order("criado_em", { ascending: true });
    setTurnoFixo(tfData || []);

    const { data: fechData } = await supabase
      .from("turno_fixo_fechamentos")
      .select("*")
      .eq("pago", false)
      .order("semana_referencia", { ascending: true });
    setFechamentos(fechData || []);

    // Aceite/recusa da semana atual, pra fiscalizar quem está cumprindo o
    // compromisso do piso garantido (adicionado em 30/08/2026)
    const inicioSemanaAtual = segundaFeiraDaSemana(new Date());
    const { data: acoesData } = await supabase
      .from("acoes_motoboy")
      .select("motoboy_id, acao, criado_em")
      .gte("criado_em", inicioSemanaAtual+"T00:00:00");
    setAcoes(acoesData || []);

    // Substituições da semana atual (adicionado em 01/09/2026) — quando um
    // titular folga um dia e outro motoboy cobre, as entregas desse dia
    // contam pra vaga do titular, não pro substituto.
    const { data: substData } = await supabase
      .from("substituicoes_turno_fixo")
      .select("*")
      .gte("data", inicioSemanaAtual);
    setSubstituicoes(substData || []);

    setCarregando(false);
  }

  useEffect(()=>{ carregar(); }, []);

  async function registrarSubstituicao(titularId, turno) {
    if (!substMotoboyId || !substData) return;
    const { error } = await supabase.from("substituicoes_turno_fixo").upsert({
      motoboy_titular_id: titularId,
      motoboy_substituto_id: substMotoboyId,
      turno,
      data: substData,
    }, { onConflict: "motoboy_titular_id,data" });
    if (error) { alert("❌ Erro ao registrar: " + error.message); return; }
    setSubstTitularId(null);
    setSubstMotoboyId("");
    carregar();
  }

  async function removerSubstituicao(id) {
    await supabase.from("substituicoes_turno_fixo").delete().eq("id", id);
    carregar();
  }

  async function adicionar() {
    if (!novoMotoboyId) return;
    await supabase.from("motoboys_turno_fixo").insert({
      motoboy_id: novoMotoboyId,
      turno: novoTurno,
      ativo: true,
    });
    setNovoMotoboyId("");
    carregar();
  }

  // Remover NÃO apaga o registro — só marca ativo=false e guarda quando saiu.
  // Isso garante que o valor dele continue aparecendo na semana atual até ela
  // fechar de vez (segunda seguinte), em vez de sumir na hora.
  async function remover(id) {
    await supabase.from("motoboys_turno_fixo").update({
      ativo: false,
      removido_em: new Date().toISOString(),
    }).eq("id", id);
    carregar();
  }

  async function marcarPago(fechamentoId) {
    await supabase.from("turno_fixo_fechamentos").update({
      pago: true,
      pago_em: new Date().toISOString(),
    }).eq("id", fechamentoId);
    carregar();
  }

  const segundaAtual = segundaFeiraDaSemana(new Date());
  function fmtDiaMes(iso) {
    const d = new Date(iso+"T12:00:00");
    return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}`;
  }
  const fimSemana = (()=>{ const d = new Date(segundaAtual+"T12:00:00"); d.setDate(d.getDate()+6); return dataLocalISO(d); })();
  const inicioSemanaMs = new Date(segundaAtual+"T00:00:00").getTime();

  const nomesMotoboys = {};
  motoboys.forEach(m => { nomesMotoboys[m.id] = m.nomeCompleto; });

  // Conta pra semana ATUAL quem: entrou antes/durante essa semana, E (ainda
  // está ativo OU só saiu durante essa mesma semana — nunca antes dela).
  // Isso resolve o problema de "troquei o motoboy no meio da semana e o
  // valor dele sumiu": ele continua aparecendo até a semana fechar de vez.
  const daSemanaAtual = turnoFixo.filter(tf => {
    const entrouMs = new Date(tf.criado_em).getTime();
    if (entrouMs > new Date(fimSemana+"T23:59:59").getTime()) return false; // entrou só numa semana futura, ainda não conta
    if (tf.ativo) return true;
    const saiuMs = tf.removido_em ? new Date(tf.removido_em).getTime() : 0;
    return saiuMs >= inicioSemanaMs; // só saiu já dentro dessa semana
  });

  const linhas = daSemanaAtual.map(tf => {
    // Dias substituídos dessa vaga, essa semana (data → quem cobriu)
    const substituicoesDele = {};
    substituicoes.filter(s => s.motoboy_titular_id === tf.motoboy_id).forEach(s => {
      substituicoesDele[s.data] = s.motoboy_substituto_id;
    });

    // Pra cada entrega da semana, decide de quem ela CONTA: se o dia dela
    // tem substituição registrada, só conta se foi o SUBSTITUTO quem fez;
    // se não tem substituição, conta normal se foi o TITULAR quem fez.
    const entregasDaSemana = historico.filter(e => {
      if (e.status !== "Entregue" || e.semana !== segundaAtual) return false;
      const diaDaEntrega = dataLocalISO(new Date(e.criadoEm));
      const substitutoDoDia = substituicoesDele[diaDaEntrega];
      if (substitutoDoDia) return e.motoboyId === substitutoDoDia;
      return e.motoboyId === tf.motoboy_id;
    });
    const ganhoSemana = +entregasDaSemana.reduce((s,e)=>s+e.taxaMotoboy, 0).toFixed(2);
    const faltaCompletar = Math.max(0, +(PISO_SEMANAL_PADRAO - ganhoSemana).toFixed(2));
    const acoesDele = acoes.filter(a => a.motoboy_id === tf.motoboy_id);
    const totalAceitos = acoesDele.filter(a => a.acao === "aceito").length;
    const totalRecusados = acoesDele.filter(a => a.acao === "recusado").length;
    const substituicoesAtivas = substituicoes.filter(s => s.motoboy_titular_id === tf.motoboy_id);
    return { ...tf, nome: nomesMotoboys[tf.motoboy_id] || "Motoboy", ganhoSemana, faltaCompletar, totalAceitos, totalRecusados, substituicoesAtivas };
  });

  const totalACompletarAtual = +linhas.reduce((s,l)=>s+l.faltaCompletar, 0).toFixed(2);
  const totalPendenteAnterior = +fechamentos.reduce((s,f)=>s+f.valor_completar, 0).toFixed(2);

  // No dropdown de adicionar, só exclui quem JÁ está com uma vaga ativa
  // agora — quem foi removido pode ser adicionado de novo tranquilamente.
  const idsComVagaAtiva = new Set(turnoFixo.filter(tf=>tf.ativo).map(tf=>tf.motoboy_id));
  const motoboysDisponiveis = motoboys.filter(m => !m.banido && !idsComVagaAtiva.has(m.id));

  if (carregando) return <div style={{color:"#6b7280",padding:20}}>Carregando...</div>;

  return (
    <div>
      <div style={{marginBottom:16}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>🔒 Turno Fixo — Piso Garantido</div>
        <div style={{color:"#6b7280",fontSize:13}}>Semana atual: {fmtDiaMes(segundaAtual)} a {fmtDiaMes(fimSemana)} — fecha sozinho toda segunda de manhã</div>
      </div>

      {/* Cadastrar novo motoboy no turno fixo */}
      <Card style={{marginBottom:16,background:"#0f172a"}}>
        <SectionTitle>+ Adicionar motoboy ao turno fixo</SectionTitle>
        <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"flex-end"}}>
          <div style={{flex:2,minWidth:200}}>
            <div style={{color:"#9ca3af",fontSize:12,marginBottom:4,fontWeight:600}}>Motoboy</div>
            <select value={novoMotoboyId} onChange={e=>setNovoMotoboyId(e.target.value)}
              style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",width:"100%",fontSize:14}}>
              <option value="">Selecione...</option>
              {motoboysDisponiveis.map(m => <option key={m.id} value={m.id}>{m.nomeCompleto}</option>)}
            </select>
          </div>
          <div style={{flex:1,minWidth:140}}>
            <div style={{color:"#9ca3af",fontSize:12,marginBottom:4,fontWeight:600}}>Turno</div>
            <select value={novoTurno} onChange={e=>setNovoTurno(e.target.value)}
              style={{background:"#111827",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",width:"100%",fontSize:14}}>
              <option value="dia">☀️ Dia (09h-17h)</option>
              <option value="noite">🌙 Noite (17h-00h)</option>
            </select>
          </div>
          <Btn onClick={adicionar} disabled={!novoMotoboyId}>+ Adicionar</Btn>
        </div>
      </Card>

      {/* Pendências de semanas ANTERIORES — não some sozinho, só depois de marcar como pago */}
      {fechamentos.length > 0 && (
        <div style={{marginBottom:20}}>
          <div style={{color:"#f59e0b",fontWeight:700,fontSize:13,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>
            ⚠️ Pendências de semanas anteriores — total R${totalPendenteAnterior.toFixed(2)}
          </div>
          {fechamentos.map(f => {
            const fimDaquelaSemana = (()=>{ const d=new Date(f.semana_referencia+"T12:00:00"); d.setDate(d.getDate()+6); return dataLocalISO(d); })();
            return (
              <Card key={f.id} style={{marginBottom:8,border:"1px solid #f59e0b",background:"#1a1000"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:10}}>
                  <div>
                    <div style={{fontWeight:700,fontSize:14,color:"#f9fafb"}}>{nomesMotoboys[f.motoboy_id] || "Motoboy"}</div>
                    <div style={{color:"#6b7280",fontSize:12}}>Semana de {fmtDiaMes(f.semana_referencia)} a {fmtDiaMes(fimDaquelaSemana)} · Ganhou R${f.ganho_semana.toFixed(2)} de R${f.piso.toFixed(2)}</div>
                  </div>
                  <div style={{display:"flex",gap:10,alignItems:"center"}}>
                    <Tag label={`Falta R$${f.valor_completar.toFixed(2)}`} cor="#fbbf24"/>
                    <Btn small cor="verde" onClick={()=>marcarPago(f.id)}>✅ Já paguei</Btn>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Resumo semanal ATUAL (ainda em andamento, não fechou) */}
      {linhas.length > 0 && (
        <Card style={{marginBottom:16,background:totalACompletarAtual>0?"#1a1000":"#0d3d2e",border:totalACompletarAtual>0?"1px solid #f59e0b":"1px solid #34d399"}}>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>Semana atual — ainda contando, fecha na próxima segunda</div>
          <div style={{color:totalACompletarAtual>0?"#fbbf24":"#34d399",fontSize:28,fontWeight:900}}>Faltaria R${totalACompletarAtual.toFixed(2)} se fechasse agora</div>
        </Card>
      )}

      {/* Tabela dia/noite — semana atual */}
      {["dia","noite"].map(turno => {
        const doTurno = linhas.filter(l => l.turno === turno);
        if (doTurno.length === 0) return null;
        return (
          <div key={turno} style={{marginBottom:20}}>
            <div style={{color:turno==="dia"?"#fbbf24":"#60a5fa",fontWeight:700,fontSize:13,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>
              {turno==="dia" ? "☀️ Turno Dia (09h-17h)" : "🌙 Turno Noite (17h-00h)"}
            </div>
            {doTurno.map(l => (
              <Card key={l.id} style={{marginBottom:8,border:l.faltaCompletar>0?"1px solid #f59e0b":"1px solid #34d399",opacity:l.ativo?1:0.6}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:10}}>
                  <div style={{fontWeight:700,fontSize:14,color:"#f9fafb"}}>
                    {l.nome}{!l.ativo && <span style={{color:"#f87171",fontSize:11,marginLeft:8}}>(removido nesta semana)</span>}
                  </div>
                  <div style={{display:"flex",gap:16,alignItems:"center",flexWrap:"wrap"}}>
                    <div style={{textAlign:"center"}}>
                      <div style={{color:"#6b7280",fontSize:10}}>Ganhou essa semana</div>
                      <div style={{color:"#60a5fa",fontWeight:700,fontSize:14}}>R${l.ganhoSemana.toFixed(2)}</div>
                    </div>
                    <div style={{textAlign:"center"}}>
                      <div style={{color:"#6b7280",fontSize:10}}>Piso prometido</div>
                      <div style={{color:"#9ca3af",fontWeight:700,fontSize:14}}>R${PISO_SEMANAL_PADRAO.toFixed(2)}</div>
                    </div>
                    <div style={{textAlign:"center"}}>
                      <div style={{color:"#6b7280",fontSize:10}}>Aceitou / Recusou (semana)</div>
                      <div style={{fontWeight:700,fontSize:14}}>
                        <span style={{color:"#34d399"}}>{l.totalAceitos} ✅</span>
                        {" / "}
                        <span style={{color:l.totalRecusados>0?"#f87171":"#6b7280"}}>{l.totalRecusados} ❌</span>
                      </div>
                    </div>
                    {l.faltaCompletar > 0
                      ? <Tag label={`⚠️ Falta R$${l.faltaCompletar.toFixed(2)}`} cor="#fbbf24"/>
                      : <Tag label="✅ Já bateu o piso" cor="#34d399"/>}
                    {l.ativo && <Btn small cor="cinza" onClick={()=>remover(l.id)}>Remover do turno</Btn>}
                    <Btn small cor="azul" onClick={()=>{setSubstTitularId(substTitularId===l.id?null:l.id); setSubstMotoboyId(""); setSubstData(dataLocalISO());}}>🔁 Substituição</Btn>
                  </div>
                </div>

                {/* Substituições já registradas essa semana pra essa vaga */}
                {l.substituicoesAtivas.length > 0 && (
                  <div style={{marginTop:10,paddingTop:10,borderTop:"1px solid #1f2937"}}>
                    {l.substituicoesAtivas.map(s => {
                      const dFmt = new Date(s.data+"T12:00:00").toLocaleDateString("pt-BR");
                      return (
                        <div key={s.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",fontSize:12,padding:"4px 0"}}>
                          <span style={{color:"#9ca3af"}}>📅 {dFmt} — cobre: <strong style={{color:"#f9fafb"}}>{nomesMotoboys[s.motoboy_substituto_id]||"Motoboy"}</strong></span>
                          <Btn small cor="cinza" onClick={()=>removerSubstituicao(s.id)}>Remover</Btn>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Formulário de registrar nova substituição, só abre quando clica no botão */}
                {substTitularId === l.id && (
                  <div style={{marginTop:10,paddingTop:10,borderTop:"1px solid #1f2937",display:"flex",gap:8,flexWrap:"wrap",alignItems:"flex-end"}}>
                    <div>
                      <div style={{color:"#9ca3af",fontSize:11,marginBottom:4}}>Data que ele vai folgar</div>
                      <input type="date" value={substData} onChange={e=>setSubstData(e.target.value)}
                        style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"7px 10px",fontSize:13}}/>
                    </div>
                    <div style={{flex:1,minWidth:180}}>
                      <div style={{color:"#9ca3af",fontSize:11,marginBottom:4}}>Quem vai cobrir</div>
                      <select value={substMotoboyId} onChange={e=>setSubstMotoboyId(e.target.value)}
                        style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"7px 10px",width:"100%",fontSize:13}}>
                        <option value="">Selecione...</option>
                        {motoboys.filter(m=>!m.banido && m.id!==l.motoboy_id).map(m => <option key={m.id} value={m.id}>{m.nomeCompleto}</option>)}
                      </select>
                    </div>
                    <Btn small cor="verde" disabled={!substMotoboyId} onClick={()=>registrarSubstituicao(l.motoboy_id, l.turno)}>Confirmar</Btn>
                  </div>
                )}
              </Card>
            ))}
          </div>
        );
      })}

      {linhas.length === 0 && fechamentos.length === 0 && (
        <Card style={{textAlign:"center",padding:30}}>
          <div style={{color:"#4b5563",fontSize:14}}>Nenhum motoboy no turno fixo ainda. Adicione acima pra começar.</div>
        </Card>
      )}
    </div>
  );
}


// ─── APP ──────────────────────────────────────────────────────────────────────
export default function App() {
  const [aba, setAba] = useState("dashboard");
  // Contadores "gatilho" — cada clique no badge "X bloqueado(s)" ou "X banido(s)"
  // do topo incrementa esse número. Os componentes Estabelecimentos/Motoboys
  // observam essa mudança pra ativar o filtro "só bloqueados/banidos" sozinhos,
  // mesmo que a aba já estivesse aberta antes do clique.
  const [focoBloqueadosEstab, setFocoBloqueadosEstab] = useState(0);
  const [focoBanidosMb, setFocoBanidosMb] = useState(0);
  const [motoboys, setMotoboys]       = useState([]);
  const [empresarios, setEmpresarios] = useState([]);
  const [clientes, setClientes]       = useState([]);
  const [historico, setHistorico]     = useState([]);
  const [carregando, setCarregando]   = useState(true);

  const [avaliacoes, setAvaliacoes] = useState([]);
  const [corridasAtivas, setCorridasAtivas] = useState([]);
  const [pendentes, setPendentes] = useState({motoboys:[], empresarios:[]});
  const [emailsPend, setEmailsPend] = useState({});
  const [loadingPendentes, setLoadingPendentes] = useState(false);
  const [modalRejeitar, setModalRejeitar] = useState(null);
  const [motivoRejeicao, setMotivoRejeicao] = useState("");

  useEffect(()=>{
    carregarTudo();

    const canal = supabase
      .channel("motoboys-online")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "motoboys" }, (payload) => {
        if (payload.new) {
          setMotoboys(prev => prev.map(m =>
            m.id === payload.new.id ? {
              ...m,
              online: payload.new.online,
              ativo: !payload.new.bloqueado,
            } : m
          ));
        }
      })
      .subscribe();

    const pollingOnline = setInterval(async () => {
      const { data } = await supabase
        .from("motoboys")
        .select("id, online, bloqueado")
        .eq("aprovado", true);
      if (data) {
        setMotoboys(prev => prev.map(m => {
          const atualizado = data.find(d => d.id === m.id);
          if (!atualizado) return m;
          return {...m, online: atualizado.online, ativo: !atualizado.bloqueado};
        }));
      }
    }, 10000);

    const canalPedidos = supabase
      .channel("pedidos-mudancas")
      .on("postgres_changes", { event: "*", schema: "public", table: "pedidos" }, () => {
        carregarTudo(true);
      })
      .subscribe();

    // Reduzido de 60s pra 10s (13/08/2026) — o tempo real (canalPedidos acima)
    // deveria mostrar mudanças instantaneamente, mas quando ele falha por
    // instabilidade, esse verificador é quem garante a atualização. 60s estava
    // gerando demora perceptível na tela de Corridas Ativas.
    const pollingPedidos = setInterval(() => {
      carregarTudo(true);
    }, 10000);

    return () => {
      supabase.removeChannel(canal);
      supabase.removeChannel(canalPedidos);
      clearInterval(pollingOnline);
      clearInterval(pollingPedidos);
    };
  },[]);

  async function carregarTudo(silencioso=false) {
    if (!silencioso) setCarregando(true);
    try {
      const [mbRes, empRes, cliRes, pedRes, avalRes] = await Promise.all([
        supabase.from("motoboys").select("*").eq("aprovado", true),
        supabase.from("empresarios").select("*").eq("aprovado", true),
        buscarTodasPaginado(() => supabase.from("clientes").select("*").order("id", {ascending: true})),
        buscarTodasPaginado(() => supabase.from("pedidos").select("*").order("criado_em", {ascending: false}).order("id", {ascending: true})),
        supabase.from("avaliacoes").select("*").order("criado_em", {ascending: false}),
      ]);

      const mbs = (mbRes.data || []).map(m => ({
        id: m.id,
        userId: m.user_id || null,
        nomeCompleto: m.nome_completo || "",
        tel: m.telefone || "",
        pix: m.pix || "",
        bairroBase: m.bairro_base || "",
        tipoCelular: m.tipo_celular || "",
        cpf: m.cpf || "",
        rg: m.rg || "",
        nascimento: m.nascimento || "",
        nomePai: m.nome_pai || "",
        nomeMae: m.nome_mae || "",
        endereco: m.endereco || "",
        online: m.online || false,
        ativo: !m.bloqueado,
        banido: m.banido || false,
        contaTeste: m.conta_teste === true,
        motivoBanimento: m.motivo_banimento || null,
        dataBanimento: m.data_banimento || null,
      }));

      const emps = (empRes.data || []).map(e => ({
        id: e.id,
        userId: e.user_id || null,
        nome: e.nome || "",
        tel: e.telefone || "",
        bairro: e.bairro || "",
        cnpj: e.cnpj || "",
        nomeDono: e.nome_dono || "",
        telDono: e.tel_dono || "",
        nomeSocio: e.nome_socio || "",
        telSocio: e.tel_socio || "",
        enderecoEstab: e.endereco_estabelecimento || "",
        enderecoTaxas: e.endereco_taxas || "",
        taxaChamado: Number(e.taxa_chamado) || 0,
        planoPagamento: e.plano_pagamento || "semanal",
        planoPagamentoMotoboy: e.plano_pagamento_motoboy || "diario",
        planoGratis: e.plano_gratis || false,
        dataFimGratis: e.data_fim_gratis || null,
        bloqueado: e.bloqueado || false,
        prioridadePaga: e.prioridade_paga || false,
        mensalidadePaga: e.mensalidade_paga !== false,
        mensalidadePagaEm: e.mensalidade_paga_em || null,
        taxaSemanalPaga: e.taxa_semanal_paga || false,
        taxaSemanalPagaEm: e.taxa_semanal_paga_em || null,
        pagamentosSemanais: e.pagamentos_semanais || {},
        pagamentosDiarios: e.pagamentos_diarios || {},
        taxas: e.taxas || {},
        diaVencimento: e.dia_vencimento || new Date(e.criado_em||Date.now()).getDate(),
        horarioFuncionamento: e.horario_funcionamento || "",
        aprovadoEm: e.aprovado_em || null,
        criadoEm: e.criado_em || null,
        modeloPrecificacao: e.modelo_precificacao || "km",
        contaTeste: e.conta_teste === true,
        somenteCredito: e.somente_credito === true,
      }));

      const clis = (cliRes.data || []).map(c => ({
        id: c.id,
        nome: c.nome || "",
        tel: c.telefone || "",
        endereco: {
          rua: c.rua || "",
          num: c.numero || "",
          bairro: c.bairro || "",
          ref: c.referencia || "",
        },
        lat: c.latitude ?? null,
        lng: c.longitude ?? null,
      }));

      // Contas de teste (07/12/2026): pedidos de loja de teste ou de motoboy de teste ficam
      // FORA do histórico real, e portanto fora de repasse, cobranças, taxas e totais.
      const idsEmpTeste = new Set(emps.filter(e => e.contaTeste).map(e => e.id));
      const idsMbTeste = new Set(mbs.filter(m => m.contaTeste).map(m => m.id));
      const hist = (pedRes.data || [])
        .filter(p => p.status === "entregue" || p.status === "cancelado")
        .filter(p => !idsEmpTeste.has(p.empresario_id) && !idsMbTeste.has(p.motoboy_id))
        .map(p => {
          const criadoEm = new Date(p.criado_em);
          const mes = criadoEm.getMonth() + 1;
          const ano = criadoEm.getFullYear();
          const semanaChave = segundaFeiraDaSemana(criadoEm);
          const dataStr = dataLocalISO(criadoEm);
          let horaSaida = "—";
          if (p.saiu_estabelecimento_em) {
            const d = new Date(p.saiu_estabelecimento_em);
            horaSaida = `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
          }
          let horaEntrega = "—";
          if (p.entregue_em) {
            const d = new Date(p.entregue_em);
            horaEntrega = `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
          }
          const taxaEmp = p.taxa_empresario || p.taxa || 0;
          const taxaMb  = p.taxa_motoboy || 0;
          // Arredonda o lucro pra 2 casas decimais antes de guardar — sem isso,
          // subtrações tipo 13 - 10.4 podem gerar erro de ponto flutuante do
          // JavaScript (ex: 2.5999999999996 em vez de 2.60), que aparecia feio
          // direto na tela do Admin. +(...).toFixed(2) converte de volta pra
          // número (não string), então continua funcionando normal nas somas.
          const lucroEntrega = +(taxaEmp - taxaMb).toFixed(2);
          return {
            id: p.id,
            motoboyId: p.motoboy_id,
            empresarioId: p.empresario_id,
            clienteNome: p.cliente_nome || "",
            bairro: p.bairro || "",
            pagamento: p.forma_pagamento || "pix",
            taxaEmpresario: taxaEmp,
            // 20/12/2026: entrega paga com crédito não entra na conta do que a loja deve
            pagoComSaldo: !!p.pago_com_saldo,
            cobravelEmp: p.pago_com_saldo ? 0 : taxaEmp,
            taxaMotoboy: taxaMb,
            taxaChamado: Number(p.taxa_chamado) || 0,
            lucro: lucroEntrega,
            status: (p.status === "entregue" || p.cancelamento_cobrado) ? "Entregue" : "Cancelada",
            cancelamentoCobrado: !!p.cancelamento_cobrado, cancelamentoTipo: p.cancelamento_tipo || null, taxaOriginal: Number(p.taxa_original)||0,
            valorPedido: p.valor_pedido, valorReceber: p.valor_receber, edicoes: Array.isArray(p.edicoes) ? p.edicoes : [],
            canceladoPorMotoboy: p.cancelado_por_motoboy || false,
            motivoCancelamento: p.motivo_cancelamento || null,
            horaCancelamento: p.cancelado_em ? new Date(p.cancelado_em).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}) : null,
            data: dataStr,
            horaSaida,
            horaEntrega,
            // Adicionado em 18/10/2026: linha do tempo completa da entrega
            horaChamou: horaCurtaAdm(p.criado_em),
            horaAceite: horaCurtaAdm(p.aceito_em),
            adicionadoCorrida: !!(p.aceito_em && new Date(p.aceito_em) < new Date(p.criado_em)),
            horaChegou: horaCurtaAdm(p.chegou_loja_em),
            chegouLat: p.chegou_loja_lat != null ? Number(p.chegou_loja_lat) : null,
            chegouLng: p.chegou_loja_lng != null ? Number(p.chegou_loja_lng) : null,
            minutosAteChegar: minutosEntreAdm(
              p.aceito_em && new Date(p.aceito_em) > new Date(p.criado_em) ? p.aceito_em : p.criado_em,
              p.chegou_loja_em),
            minutosNaLoja: minutosEntreAdm(p.chegou_loja_em && new Date(p.chegou_loja_em) < new Date(p.criado_em) ? p.criado_em : p.chegou_loja_em, p.saiu_estabelecimento_em),
            minutosAteCliente: minutosEntreAdm(p.saiu_estabelecimento_em, p.entregue_em),
            minutosEspera: minutosEntreAdm(p.criado_em, p.aceito_em),
            mes,
            ano,
            semana: semanaChave,
            repasePago: p.repasse_pago || false,
            distanciaKm: p.distancia_km || null,
            metodoCalculoKm: p.metodo_calculo_km || null,
          };
        });

      const hoje = dataLocalISO();
      const vencidos = emps.filter(e =>
        e.planoGratis && e.dataFimGratis && e.dataFimGratis !== "∞" && e.dataFimGratis < hoje
      );
      for (const emp of vencidos) {
        await supabase.from("empresarios").update({
          plano_gratis: false,
          data_fim_gratis: null,
          mensalidade_paga: false,
        }).eq("id", emp.id);
        const idx = emps.findIndex(e => e.id === emp.id);
        if (idx >= 0) {
          emps[idx] = {...emps[idx], planoGratis: false, dataFimGratis: null, mensalidadePaga: false};
        }
      }

      const inicioMesAtual = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
      const { data: entregasMesDB } = await supabase
        .from("pedidos")
        .select("empresario_id")
        .eq("status", "entregue")
        .gte("criado_em", inicioMesAtual);

      const contagemEntregas = {};
      (entregasMesDB || []).forEach(p => {
        if (!p.empresario_id) return;
        contagemEntregas[p.empresario_id] = (contagemEntregas[p.empresario_id] || 0) + 1;
      });

      const empsComMeta = emps.map(e => ({...e, entregasMes: contagemEntregas[e.id] || 0}));

      const { data: ativosDB } = await supabase
        .from("pedidos")
        .select("*, motoboys!motoboy_id(nome_completo, telefone), empresarios(nome, conta_teste)")
        .in("status", ["aguardando","aceito","saiu_estabelecimento"])
        .order("criado_em", { ascending: true });

      // Adicionado em 07/09/2026: dentro de uma corrida com vários pedidos, o
      // motoboy agora grava cada entrega individualmente assim que confirma
      // (não espera terminar todas). Pra continuar mostrando a corrida
      // inteira até o motoboy finalizar todas — só que já marcando quais já
      // foram entregues — busca também os pedidos "entregue" que pertencem
      // a uma corrida que ainda tem pelo menos um pedido ativo.
      const corridaIdsAtivas = [...new Set((ativosDB || []).map(p => p.corrida_id).filter(Boolean))];
      let entreguesDaCorridaAtiva = [];
      if (corridaIdsAtivas.length > 0) {
        const { data } = await supabase
          .from("pedidos")
          .select("*, motoboys!motoboy_id(nome_completo, telefone), empresarios(nome, conta_teste)")
          .eq("status", "entregue")
          .in("corrida_id", corridaIdsAtivas);
        entreguesDaCorridaAtiva = data || [];
      }

      const ativosMapeados = ([...(ativosDB || []), ...entreguesDaCorridaAtiva]).map(p => ({
        id: p.id,
        corridaId: p.corrida_id || p.id,
        status: p.status,
        clienteNome: p.cliente_nome || "",
        bairro: p.bairro || "",
        distanciaKm: p.distancia_km || null,
        motoboyId: p.motoboy_id,
        motoboyNome: p.motoboys?.nome_completo || null,
        motoboyTel: p.motoboys?.telefone || null,
        empresaNome: (p.empresarios?.conta_teste ? "🧪 TESTE · " : "") + (p.empresarios?.nome || "Estabelecimento"),
        criadoEm: new Date(p.criado_em).getTime(),
        aceitoEm: p.aceito_em ? new Date(p.aceito_em).getTime() : null,
        chegouLojaEm: p.chegou_loja_em ? new Date(p.chegou_loja_em).getTime() : null,
        saiuEstabelecimentoEm: p.saiu_estabelecimento_em ? new Date(p.saiu_estabelecimento_em).getTime() : null,
        taxaMotoboy: p.taxa_motoboy || 0,
      }));

      setMotoboys(mbs);
      setEmpresarios(empsComMeta);
      setClientes(clis);
      setHistorico(hist);
      setAvaliacoes(avalRes.data || []);
      setCorridasAtivas(ativosMapeados);
    } catch(err) {
      console.error("Erro ao carregar dados:", err);
    }
    if (!silencioso) setCarregando(false);
  }

  useEffect(()=>{
    if (aba==="pendentes") carregarPendentes();
  },[aba]);

  useEffect(()=>{
    const intervalo = setInterval(async ()=>{
      const [mb, emp] = await Promise.all([
        supabase.from("motoboys").select("id").eq("aprovado",false).eq("rejeitado",false),
        supabase.from("empresarios").select("id").eq("aprovado",false).eq("rejeitado",false),
      ]);
      const totalNovo = (mb.data?.length||0) + (emp.data?.length||0);
      const totalAtual = pendentes.motoboys.length + pendentes.empresarios.length;
      if (totalNovo > totalAtual) {
        carregarPendentes();
      }
    }, 30000);
    return ()=>clearInterval(intervalo);
  },[pendentes]);

  async function carregarPendentes() {
    setLoadingPendentes(true);
    const [mb, emp] = await Promise.all([
      supabase.from("motoboys").select("*").eq("aprovado",false).eq("rejeitado",false),
      supabase.from("empresarios").select("*").eq("aprovado",false).eq("rejeitado",false),
    ]);
    setPendentes({
      motoboys: mb.data || [],
      empresarios: emp.data || [],
    });
    setLoadingPendentes(false);

    // E-mail da conta de cada cadastro (fica no login do Supabase, então vem do servidor)
    try {
      const ids = [...(mb.data||[]), ...(emp.data||[])].map(x=>x.user_id).filter(Boolean);
      if (ids.length>0) {
        const token = await tokenDoAdmin();
        const resp = await fetch("/api/emails-cadastros", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
          body: JSON.stringify({ userIds: ids }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok) setEmailsPend(data.emails || {});
      }
    } catch (e) { console.log("Não consegui carregar os e-mails dos cadastros"); }
  }

  async function aprovar(tipo, id, userId) {
    // Trava de segurança: motoboy sem data de nascimento válida, ou menor de 18, NÃO é aprovado.
    if (tipo === "motoboys") {
      const mbPend = pendentes.motoboys.find(x=>x.id===id);
      if (!mbPend || !nascimentoPermiteAprovar(mbPend.nascimento)) {
        alert("⛔ Este cadastro não pode ser aprovado: data de nascimento ausente/inválida ou menor de 18 anos. Use Rejeitar.");
        return;
      }
    }
    await supabase.from(tipo).update({aprovado:true, aprovado_em: new Date().toISOString()}).eq("id", id);
    if (userId) {
      try {
        const token = await tokenDoAdmin();
        await fetch("/api/confirmar-email", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
          body: JSON.stringify({ userId }),
        });
      } catch (e) {
        console.log("Erro ao confirmar e-mail automaticamente:", e);
      }
    }
    carregarPendentes();
    carregarTudo();
  }

  async function rejeitar() {
    if (!modalRejeitar || !motivoRejeicao.trim()) return;
    await supabase.from(modalRejeitar.tipo).update({rejeitado:true, motivo_rejeicao: motivoRejeicao}).eq("id", modalRejeitar.id);
    setModalRejeitar(null);
    setMotivoRejeicao("");
    carregarPendentes();
  }

  const totalPendentes = pendentes.motoboys.length + pendentes.empresarios.length;
  // CORRIGIDO em 01/09/2026: antes, esse número só somava entregas com
  // "repasse ainda não pago" — o que misturava semanas diferentes e não
  // representava o lucro real de forma nenhuma, confundindo o Alessandro.
  // Agora é o LUCRO REAL de TODAS as entregas já feitas, desde sempre — vai
  // subindo sozinho conforme os motoboys forem entregando, sem depender de
  // nenhuma marcação de pagamento.
  // CORRIGIDO em 01/09/2026 (segunda vez): o Alessandro quer que resete toda
  // semana (segunda a domingo), não que acumule pra sempre. Usa a mesma
  // lógica de "semana" (segundaFeiraDaSemana) já usada no Turno Fixo e no
  // Repasse, pra ficar 100% consistente com o resto do sistema.
  const segundaAtualDash = segundaFeiraDaSemana(new Date());
  const entregasDaSemanaDash = historico.filter(e=>e.status==="Entregue"&&e.semana===segundaAtualDash);
  const saldo = entregasDaSemanaDash.reduce((s,e)=>s+e.lucro,0).toFixed(2);
  const pagoMotoboysSemanaDash = entregasDaSemanaDash.reduce((s,e)=>s+e.taxaMotoboy,0).toFixed(2);
  // Contas de teste (07/12/2026) ficam fora dos números e das telas de cobrança/repasse.
  const motoboysReais = motoboys.filter(m=>!m.contaTeste);
  const empresariosReais = empresarios.filter(e=>!e.contaTeste);
  const bloqueados = empresariosReais.filter(e=>e.bloqueado).length;
  const banidos   = motoboysReais.filter(m=>m.banido).length;

  // 19/12/2026: contagem de pedidos de exclusão de conta pendentes (bolinha na aba Exclusões)
  const [exclusoesPendentes, setExclusoesPendentes] = useState(0);
  async function contarExclusoesPendentes() {
    try {
      const { count } = await supabase.from("solicitacoes_exclusao")
        .select("id", { count: "exact", head: true }).eq("status", "pendente");
      setExclusoesPendentes(count || 0);
    } catch (e) {}
  }
  useEffect(() => {
    contarExclusoesPendentes();
    const t = setInterval(contarExclusoesPendentes, 60000);
    return () => clearInterval(t);
  }, []);

  // 19/12/2026: contagem de pedidos de recarga de crédito pendentes (bolinha vermelha na aba Créditos)
  const [recargasPendentes, setRecargasPendentes] = useState(0);
  async function contarRecargasPendentes() {
    try {
      const { count } = await supabase.from("recargas_empresario")
        .select("id", { count: "exact", head: true }).eq("status", "pendente");
      setRecargasPendentes(count || 0);
    } catch (e) {}
  }
  useEffect(() => {
    contarRecargasPendentes();
    const t = setInterval(contarRecargasPendentes, 30000);
    return () => clearInterval(t);
  }, []);

  const ABAS = [
    {id:"dashboard",label:"📊 Dashboard"},
    {id:"corridas",label:"🛵 Corridas Ativas", badge: corridasAtivas.length},
    {id:"pendentes",label:"⏳ Pendentes", badge: pendentes.motoboys.length + pendentes.empresarios.length},
    {id:"repasse",label:"💰 Repasse"},
    {id:"motoboys",label:"🏍️ Motoboys"},
    {id:"turnoslivres",label:"🗓️ Turnos"},
    {id:"estabelecimentos",label:"🏪 Estabelecimentos"},
    {id:"clientes",label:"👤 Clientes"},
    {id:"historico",label:"📋 Histórico"},
    {id:"avaliacoes",label:"⭐ Avaliações"},
    {id:"exclusoes",label:"🗑️ Exclusões", badge: exclusoesPendentes},
    {id:"saldos",label:"💰 Créditos", badge: recargasPendentes},
  ];

  if (carregando) return (
    <div style={{minHeight:"100vh",background:"#0a0f1a",display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"Inter,sans-serif"}}>
      <div style={{textAlign:"center"}}>
        <div style={{fontSize:48,marginBottom:16}}>⚡</div>
        <div style={{color:"#34d399",fontWeight:700,fontSize:20}}>Carregando dados...</div>
        <div style={{color:"#6b7280",fontSize:13,marginTop:8}}>Buscando informações do banco de dados</div>
      </div>
    </div>
  );

  return (
    <div style={{minHeight:"100vh",background:"#0a0f1a",fontFamily:"'Inter','Segoe UI',sans-serif",color:"#f9fafb"}}>
      <div style={{background:"#111827",borderBottom:"1px solid #1f2937",padding:"0 20px",position:"sticky",top:0,zIndex:100}}>
        <div style={{maxWidth:1200,margin:"0 auto",display:"flex",alignItems:"center",flexWrap:"wrap"}}>
          <div style={{padding:"12px 20px 12px 0",borderRight:"1px solid #1f2937",marginRight:16,flexShrink:0}}>
            <div style={{color:"#34d399",fontWeight:900,fontSize:18,letterSpacing:-0.5}}>⚡ MotoFast</div>
            <div style={{color:"#4b5563",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1}}>Painel Admin</div>
          </div>
          <nav style={{display:"flex",flexWrap:"wrap",flex:1}}>
            {ABAS.map(a=>(
              <button key={a.id} onClick={()=>setAba(a.id)} style={{background:aba===a.id?"#0d3d2e":"transparent",color:aba===a.id?"#34d399":"#6b7280",border:"none",borderBottom:aba===a.id?"2px solid #34d399":"2px solid transparent",padding:"13px 12px",cursor:"pointer",fontSize:12,fontWeight:700,whiteSpace:"nowrap",position:"relative"}}>
                {a.label}
                {a.id==="pendentes" && totalPendentes>0 && (
                  <span style={{position:"absolute",top:6,right:2,background:"#ef4444",color:"#fff",borderRadius:"50%",width:16,height:16,fontSize:10,fontWeight:900,display:"flex",alignItems:"center",justifyContent:"center"}}>{totalPendentes}</span>
                )}
                {(a.id==="saldos" || a.id==="exclusoes") && a.badge>0 && (
                  <span style={{position:"absolute",top:6,right:2,background:"#ef4444",color:"#fff",borderRadius:"50%",minWidth:16,height:16,padding:"0 3px",boxSizing:"border-box",fontSize:10,fontWeight:900,display:"flex",alignItems:"center",justifyContent:"center"}}>{a.badge}</span>
                )}
              </button>
            ))}
          </nav>
          <div style={{display:"flex",gap:8,padding:"8px 0",flexShrink:0}}>
            {+saldo>0 && <button onClick={()=>setAba("repasse")} style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:20,padding:"5px 12px",fontSize:12,color:"#34d399",fontWeight:700,cursor:"pointer"}}>💰 Lucro da semana: R${saldo}</button>}
            {+pagoMotoboysSemanaDash>0 && <button onClick={()=>setAba("repasse")} style={{background:"#1e3a5f",border:"1px solid #60a5fa",borderRadius:20,padding:"5px 12px",fontSize:12,color:"#60a5fa",fontWeight:700,cursor:"pointer"}}>🏍️ Motoboys ganharam: R${pagoMotoboysSemanaDash}</button>}
            {bloqueados>0 && <button onClick={()=>{setAba("estabelecimentos");setFocoBloqueadosEstab(x=>x+1);}} style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:20,padding:"5px 12px",fontSize:12,color:"#f87171",fontWeight:700,cursor:"pointer"}}>⛔ {bloqueados} bloqueado(s)</button>}
            {banidos>0 && <button onClick={()=>{setAba("motoboys");setFocoBanidosMb(x=>x+1);}} style={{background:"#1f2937",border:"1px solid #6b7280",borderRadius:20,padding:"5px 12px",fontSize:12,color:"#9ca3af",fontWeight:700,cursor:"pointer"}}>⛔ {banidos} banido(s)</button>}
            <button onClick={async()=>{ await supabase.auth.signOut(); window.location.href = "/"; }}
              style={{background:"transparent",border:"1px solid #374151",color:"#9ca3af",padding:"6px 12px",borderRadius:8,cursor:"pointer",fontSize:12,fontWeight:700}}>
              🚪 Sair
            </button>
            <button onClick={carregarTudo} style={{background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",padding:"6px 12px",borderRadius:8,cursor:"pointer",fontSize:12,fontWeight:700}}>
              🔄
            </button>
          </div>
        </div>
      </div>
      <div style={{maxWidth:1200,margin:"0 auto",padding:"24px 20px"}}>
        {aba==="pendentes" && (
          <div>
            <div style={{marginBottom:20,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div>
                <div style={{color:"#f9fafb",fontWeight:800,fontSize:20}}>⏳ Cadastros Pendentes</div>
                <div style={{color:"#6b7280",fontSize:13,marginTop:2}}>Aprove ou rejeite cada cadastro antes de liberar o acesso</div>
              </div>
              <button onClick={carregarPendentes} style={{background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",padding:"8px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12}}>🔄 Atualizar</button>
            </div>

            {loadingPendentes && <div style={{textAlign:"center",color:"#6b7280",padding:40}}>Carregando...</div>}

            {!loadingPendentes && totalPendentes===0 && (
              <Card style={{textAlign:"center",padding:40}}>
                <div style={{fontSize:48,marginBottom:12}}>✅</div>
                <div style={{color:"#34d399",fontWeight:700,fontSize:18,marginBottom:6}}>Tudo em dia!</div>
                <div style={{color:"#6b7280",fontSize:14}}>Não há cadastros aguardando aprovação.</div>
              </Card>
            )}

            {pendentes.motoboys.length>0 && (
              <div style={{marginBottom:24}}>
                <div style={{color:"#fbbf24",fontWeight:700,fontSize:14,marginBottom:12}}>🏍️ Motoboys aguardando aprovação ({pendentes.motoboys.length})</div>
                {pendentes.motoboys.map(mb=>{
                  const nasc = lerNascimento(mb.nascimento);
                  const podeAprovar = nasc.valido && nasc.idade >= 18;
                  const menor = nasc.valido && nasc.idade < 18;
                  return (
                  <Card key={mb.id} style={{marginBottom:12,border:podeAprovar?"1px solid #fbbf2444":"2px solid #ef4444"}}>
                    {!podeAprovar && (
                      <div style={{background:"#7f1d1d",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px",marginBottom:12,color:"#fff",fontWeight:900,fontSize:14,lineHeight:1.4}}>
                        {menor
                          ? <>⛔ MENOR DE 18 ANOS ({nasc.idade} anos) — NÃO PODE ENTRAR NA PLATAFORMA. Só é possível rejeitar.</>
                          : nasc.vazio
                            ? <>⛔ DATA DE NASCIMENTO NÃO INFORMADA — não é possível aprovar. Só é possível rejeitar.</>
                            : <>⛔ DATA DE NASCIMENTO INVÁLIDA ({nasc.texto}) — não é possível aprovar. Só é possível rejeitar.</>}
                      </div>
                    )}
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",flexWrap:"wrap",gap:10}}>
                      <div style={{flex:1,minWidth:260}}>
                        <div style={{color:"#f9fafb",fontWeight:700,fontSize:16,marginBottom:10}}>{mb.nome_completo || <span style={{color:"#ef4444",fontWeight:800}}>NÃO INFORMADO</span>}</div>
                        <div style={{display:"flex",flexWrap:"wrap",gap:"10px 16px"}}>
                          <CampoCadastro rotulo="Nome completo" valor={mb.nome_completo}/>
                          <CampoCadastro rotulo="CPF" valor={mb.cpf}/>
                          <CampoCadastro rotulo="RG" valor={mb.rg}/>
                          <div style={{flex:"1 1 220px",minWidth:0}}>
                            <div style={{color:"#6b7280",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:0.5}}>Data de nascimento</div>
                            {nasc.vazio
                              ? <div style={{color:"#ef4444",fontSize:13,fontWeight:800}}>NÃO INFORMADO</div>
                              : nasc.valido
                                ? <div style={{color:nasc.idade<18?"#ef4444":"#e5e7eb",fontSize:13,fontWeight:nasc.idade<18?800:400}}>{nasc.texto} — {nasc.idade} {nasc.idade===1?"ano":"anos"}</div>
                                : <div style={{color:"#ef4444",fontSize:13,fontWeight:800}}>{nasc.texto} — INVÁLIDA</div>}
                          </div>
                          <CampoCadastro rotulo="Nome do pai" valor={mb.nome_pai}/>
                          <CampoCadastro rotulo="Nome da mãe" valor={mb.nome_mae}/>
                          <CampoCadastro rotulo="Endereço residencial completo" valor={mb.endereco} largura="100%"/>
                          <CampoCadastro rotulo="Bairro" valor={mb.bairro_base}/>
                          <CampoCadastro rotulo="Telefone" valor={mb.telefone}/>
                          <CampoCadastro rotulo="Celular" valor={mb.tipo_celular==="iphone"?"🍎 iPhone":mb.tipo_celular==="android"?"🤖 Android":"NÃO INFORMADO"}/>
                          <CampoCadastro rotulo="PIX" valor={mb.pix}/>
                          <CampoCadastro rotulo="E-mail da conta" valor={emailsPend[mb.user_id]}/>
                          <CampoCadastro rotulo="Cadastrado em" valor={mb.criado_em ? new Date(mb.criado_em).toLocaleString("pt-BR") : ""}/>
                        </div>
                      </div>
                      <div style={{display:"flex",flexDirection:"column",gap:8,minWidth:120}}>
                        <button onClick={()=>aprovar("motoboys",mb.id,mb.user_id)} disabled={!podeAprovar}
                          title={podeAprovar?"":"Bloqueado: data de nascimento ausente, inválida ou menor de 18 anos"}
                          style={{padding:"10px 16px",borderRadius:8,background:podeAprovar?"#10b981":"#374151",border:"none",color:podeAprovar?"#fff":"#6b7280",fontWeight:700,fontSize:13,cursor:podeAprovar?"pointer":"not-allowed",opacity:podeAprovar?1:0.6}}>
                          {podeAprovar?"✅ Aprovar":"🚫 Aprovar bloqueado"}
                        </button>
                        <button onClick={()=>{setModalRejeitar({tipo:"motoboys",id:mb.id,nome:mb.nome_completo});setMotivoRejeicao(menor?"Menor de 18 anos.":nasc.vazio?"Data de nascimento não informada.":"");}} style={{padding:"10px 16px",borderRadius:8,background:"#1f2937",border:"1px solid #ef4444",color:"#f87171",fontWeight:700,fontSize:13,cursor:"pointer"}}>❌ Rejeitar</button>
                      </div>
                    </div>
                  </Card>
                  );
                })}
              </div>
            )}

            {pendentes.empresarios.length>0 && (
              <div>
                <div style={{color:"#60a5fa",fontWeight:700,fontSize:14,marginBottom:12}}>🏪 Empresários aguardando aprovação ({pendentes.empresarios.length})</div>
                {pendentes.empresarios.map(emp=>(
                  <Card key={emp.id} style={{marginBottom:12,border:"1px solid #3b82f644"}}>
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",flexWrap:"wrap",gap:10}}>
                      <div style={{flex:1,minWidth:260}}>
                        <div style={{color:"#f9fafb",fontWeight:700,fontSize:16,marginBottom:10}}>{emp.nome || <span style={{color:"#ef4444",fontWeight:800}}>NÃO INFORMADO</span>}</div>
                        <div style={{display:"flex",flexWrap:"wrap",gap:"10px 16px"}}>
                          <CampoCadastro rotulo="Nome do estabelecimento" valor={emp.nome}/>
                          <CampoCadastro rotulo="CNPJ" valor={emp.cnpj}/>
                          <CampoCadastro rotulo="Endereço" valor={emp.endereco_estabelecimento} largura="100%"/>
                          <CampoCadastro rotulo="Ponto de referência (opcional)" valor={emp.ponto_referencia} largura="100%"/>
                          <CampoCadastro rotulo="Bairro" valor={emp.bairro}/>
                          <CampoCadastro rotulo="Telefone" valor={emp.telefone}/>
                          <CampoCadastro rotulo="Horário de funcionamento" valor={emp.horario_funcionamento}/>
                          <CampoCadastro rotulo="Nome do dono" valor={emp.nome_dono}/>
                          <CampoCadastro rotulo="Telefone do dono" valor={emp.tel_dono}/>
                          <CampoCadastro rotulo="Nome do sócio" valor={emp.nome_socio}/>
                          <CampoCadastro rotulo="Telefone do sócio" valor={emp.tel_socio}/>
                          <CampoCadastro rotulo="E-mail da conta" valor={emailsPend[emp.user_id]}/>
                          <CampoCadastro rotulo="Cadastrado em" valor={emp.criado_em ? new Date(emp.criado_em).toLocaleString("pt-BR") : ""}/>
                        </div>
                      </div>
                      <div style={{display:"flex",flexDirection:"column",gap:8,minWidth:120}}>
                        <button onClick={()=>aprovar("empresarios",emp.id,emp.user_id)} style={{padding:"10px 16px",borderRadius:8,background:"#10b981",border:"none",color:"#fff",fontWeight:700,fontSize:13,cursor:"pointer"}}>✅ Aprovar</button>
                        <button onClick={()=>{setModalRejeitar({tipo:"empresarios",id:emp.id,nome:emp.nome});setMotivoRejeicao("");}} style={{padding:"10px 16px",borderRadius:8,background:"#1f2937",border:"1px solid #ef4444",color:"#f87171",fontWeight:700,fontSize:13,cursor:"pointer"}}>❌ Rejeitar</button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}

            {modalRejeitar && (
              <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.85)",zIndex:400,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
                <div style={{background:"#111827",border:"2px solid #ef4444",borderRadius:16,width:"100%",maxWidth:420,padding:24}}>
                  <div style={{color:"#f87171",fontWeight:900,fontSize:18,marginBottom:6}}>❌ Rejeitar cadastro</div>
                  <div style={{color:"#9ca3af",fontSize:13,marginBottom:16}}>{modalRejeitar.nome}</div>
                  <textarea value={motivoRejeicao} onChange={e=>setMotivoRejeicao(e.target.value)}
                    placeholder="Ex: Documentos inválidos, CPF incorreto..."
                    rows={3} style={{background:"#0f172a",border:"1px solid #ef4444",borderRadius:8,color:"#f9fafb",padding:"10px 12px",width:"100%",fontSize:13,outline:"none",resize:"none",boxSizing:"border-box",marginBottom:14}}/>
                  <div style={{display:"flex",gap:8}}>
                    <button onClick={rejeitar} disabled={!motivoRejeicao.trim()}
                      style={{flex:2,padding:"12px",borderRadius:8,background:"#ef4444",border:"none",color:"#fff",fontWeight:700,fontSize:14,cursor:"pointer",opacity:motivoRejeicao.trim()?1:0.4}}>
                      Confirmar rejeição
                    </button>
                    <button onClick={()=>setModalRejeitar(null)}
                      style={{flex:1,padding:"12px",borderRadius:8,background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",fontWeight:700,fontSize:13,cursor:"pointer"}}>
                      Cancelar
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {aba==="dashboard" && <><ConfigTaxasCard/><Dashboard historico={historico} motoboys={motoboysReais} empresarios={empresariosReais}/></>}
        {aba==="corridas"         && <CorridasAtivas corridasAtivas={corridasAtivas} onRecarregar={carregarTudo} motoboys={motoboysReais}/>}
        {aba==="repasse"          && <Repasse historico={historico} setHistorico={setHistorico} motoboys={motoboysReais} empresarios={empresariosReais}/>}
        {aba==="motoboys"         && <Motoboys motoboys={motoboys} setMotoboys={setMotoboys} historico={historico} focoBanidos={focoBanidosMb}/>}
        {aba==="turnoslivres"     && <TurnosLivres motoboys={motoboysReais}/>}
        {aba==="estabelecimentos" && <Estabelecimentos empresarios={empresarios} setEmpresarios={setEmpresarios} historico={historico} motoboys={motoboysReais} onRecarregar={carregarTudo} focoBloqueados={focoBloqueadosEstab}/>}
        {aba==="clientes"         && <Clientes clientes={clientes} setClientes={setClientes} historico={historico} empresarios={empresariosReais}/>}
        {aba==="historico"        && <Historico historico={historico} motoboys={motoboysReais} empresarios={empresariosReais}/>}
        {aba==="avaliacoes"        && <Avaliacoes avaliacoes={avaliacoes} motoboys={motoboysReais}/>}
        {aba==="exclusoes"         && <Exclusoes motoboys={motoboysReais} empresarios={empresariosReais} onMudou={contarExclusoesPendentes}/>}
        {aba==="saldos"            && <SaldosRecargas empresarios={empresariosReais} onMudou={contarRecargasPendentes}/>}
      </div>
    </div>
  );
}
