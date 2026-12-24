import { useState, useEffect, useRef } from "react";
import { supabase } from "./supabaseClient.js";
import ExcluirConta from "./ExcluirConta.jsx";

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
// Máximo de entregas que UM motoboy leva ao mesmo tempo na mesma corrida.
// Mudado de 3 pra 4 em 28/09/2026 a pedido do Alessandro (correria de
// temporada) — quando chegar a temporada e quiser 5, é só trocar este número
// aqui: todos os textos e travas da tela se ajustam sozinhos.
const MAX_PEDIDOS_POR_CORRIDA = 4;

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

// Som de alerta pra cancelamento de motoboy — adicionado em 07/09/2026 a
// pedido do Alessandro. Estabelecimentos não ficam olhando a tela o tempo
// todo, então um aviso só visual passava despercebido: o motoboy cancelava
// no meio da corrida e ninguém percebia até o cliente reclamar do atraso.
// Som próprio (diferente de qualquer som do motoboy), grave e insistente,
// repete sozinho enquanto o aviso não for fechado.
let _audioCtxEmpresario = null;
function getAudioCtxEmpresario() {
  if (!_audioCtxEmpresario) {
    _audioCtxEmpresario = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (_audioCtxEmpresario.state === "suspended") _audioCtxEmpresario.resume();
  return _audioCtxEmpresario;
}
function tocarSomCancelamento() {
  try {
    const ctx = getAudioCtxEmpresario();
    // Aumentado a pedido do Alessandro em 07/09/2026 — dois osciladores
    // tocando juntos por toque (mais "cheio"/mais alto na prática, já que é
    // som sintetizado) e ganho no limite que o navegador aceita sem cortar o
    // áudio (acima de ~1.0 alguns navegadores distorcem).
    [0, 0.3, 0.6, 0.9].forEach(d => {
      [220, 440].forEach(freq => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.connect(g); g.connect(ctx.destination);
        o.frequency.value = freq; o.type = "sawtooth";
        g.gain.setValueAtTime(1.0, ctx.currentTime + d);
        g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + d + 0.25);
        o.start(ctx.currentTime + d); o.stop(ctx.currentTime + d + 0.25);
      });
    });
  } catch (e) { console.log("Som de cancelamento bloqueado:", e); }
}

// ─── DADOS DO ESTABELECIMENTO (viriam do login) ───────────────────────────────
const EMPRESA = {
  id: null,
  nome: "Açaí da Hora",
  bairro: "Perequê",
  tel: "(12) 3894-3344",
  planoPagamento: "diario",
  planoGratis: true,
  dataFimGratis: "2026-07-10",
  taxas: {
    "Perequê":     {e:7,  m:5  },
    "Vila":        {e:11, m:8  },
    "Barra Velha": {e:12, m:9  },
    "Itaquanduba": {e:9,  m:7  },
    "Água Branca": {e:8,  m:6  },
    "Zabumba":     {e:9,  m:6  },
    "Sul":         {e:16, m:12 },
    "Centro":      {e:10, m:7  },
    "Armação":     {e:14, m:10 },
    "Curral":      {e:10, m:7  },
  }
};

const BAIRROS = Object.keys(EMPRESA.taxas);

// Adicionado em 26/10/2026: PISOS. O motoboy nunca recebe menos que R$7,00 e o
// estabelecimento nunca paga menos que o motoboy recebe. Antes, quando o cálculo por
// km falhava (ou o pedido era publicado antes do cálculo terminar), caía na tabela
// antiga por bairro, que tem valores como R$5 para o motoboy.
const PISO_MOTOBOY_PUBLICAR = 7;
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

function pisosTaxa(e, m) {
  const mm = Math.max(PISO_MOTOBOY_PUBLICAR, Number(m) || 0);
  const ee = Math.max(Number(e) || 0, mm);
  return { taxa: +ee.toFixed(2), taxaMotoboy: +mm.toFixed(2) };
}

const PG = {
  pix:      { label:"Pix",      icon:"💠", cor:"#34d399" },
  dinheiro: { label:"Dinheiro", icon:"💵", cor:"#fbbf24" },
  cartao:   { label:"Cartão",   icon:"💳", cor:"#60a5fa" },
};

// ─── TAXA DE RETORNO E TAXA DE DESLOCAMENTO (04/11/2026) ──────────────────────
// Valores vêm da tabela config_taxas (o Alessandro edita no Admin; em dia de chuva
// liga "modo chuva" e o deslocamento sobe). Regras:
// • Retorno (R$5): só quando o pagamento é cartão ou dinheiro (o motoboy precisa
//   voltar pra devolver a maquininha/o dinheiro). Cobrado UMA vez por chamado.
// • Deslocamento (R$3, R$5 na chuva): o motoboy ganha por sair. UMA vez por chamado.
//   O Açaí da Hora não paga (empresarios.isento_deslocamento).
// Os dois entram 100% pro motoboy (sem desconto de 20%) e somam na taxa do
// estabelecimento, igual à taxa de chamado.
async function buscarCfgTaxas() {
  try {
    const { data } = await supabase.from("config_taxas").select("*").eq("id", 1).maybeSingle();
    if (!data) return null;
    return {
      retorno: Number(data.taxa_retorno) || 0,
      deslocamento: Number(data.taxa_deslocamento) || 0,
      deslocamentoChuva: Number(data.taxa_deslocamento_chuva) || 0,
      modoChuva: !!data.modo_chuva,
    };
  } catch (e) { return null; }
}
function valorDeslocamento(cfg, empresa) {
  if (!cfg || empresa?.isentoDeslocamento) return 0;
  return cfg.modoChuva ? cfg.deslocamentoChuva : cfg.deslocamento;
}
function valorRetorno(cfg, pagamento) {
  if (!cfg) return 0;
  return (pagamento === "cartao" || pagamento === "dinheiro") ? cfg.retorno : 0;
}
function abrirTaxa(p) {
  const r = Number(p?.taxaRetorno) || 0, d = Number(p?.taxaDeslocamento) || 0, c = Number(p?.taxaChamado) || 0;
  if (!(r > 0 || d > 0)) return null;
  const base = (Number(p.taxa) || 0) - r - d;
  return `${fmtR(base)} entrega${d>0?" + "+fmtR(d)+" deslocamento":""}${r>0?" + "+fmtR(r)+" retorno":""}`;
}
// ─── TAXA DE CANCELAMENTO (04/11/2026) ─────────────────────────────────────────
// Só vale quando o ESTABELECIMENTO cancela depois que um motoboy aceitou:
// • Motoboy já pegou o pedido, ou chegou na loja DENTRO do prazo → paga a taxa
//   INTEIRA (como se tivesse entregue): motoboy recebe o que receberia, MotoFast o resto.
// • Motoboy ainda não chegou e o prazo de chegada não acabou → paga 50% da taxa
//   (25% motoboy, 25% MotoFast).
// • Prazo acabou sem o motoboy chegar (ou ele chegou atrasado) → não paga nada.
// A taxa nunca é cobrada se o motoboy cancelar, nem se ninguém tinha aceitado ainda.
function calcularCancelamento(p, aceitoEmMs, prazoMin) {
  const T = Number(p?.taxa) || 0;
  const M = Number(p?.taxaMotoboy) || 0;
  const r2 = (v) => Math.round(v * 100) / 100;
  if (!aceitoEmMs || !(T > 0)) return { tipo: "nenhuma", taxaCancelamento: 0, ganhoMotoboy: 0 };
  if (p.saiuEstabelecimentoEm) return { tipo: "total", taxaCancelamento: r2(T), ganhoMotoboy: r2(M) };
  if (p.chegouLojaEm) {
    const min = (new Date(p.chegouLojaEm).getTime() - aceitoEmMs) / 60000;
    return min <= prazoMin
      ? { tipo: "total", taxaCancelamento: r2(T), ganhoMotoboy: r2(M) }
      : { tipo: "nenhuma", taxaCancelamento: 0, ganhoMotoboy: 0 };
  }
  const minDesdeAceite = Math.max(0, (Date.now() - aceitoEmMs) / 60000);
  return minDesdeAceite < prazoMin
    ? { tipo: "parcial", taxaCancelamento: r2(T * 0.5), ganhoMotoboy: r2(T * 0.25) }
    : { tipo: "nenhuma", taxaCancelamento: 0, ganhoMotoboy: 0 };
}
function camposCancelamento(c, p) {
  // Quando há cobrança, o pedido passa a "valer" só a taxa de cancelamento: taxa,
  // taxa_motoboy e taxa_empresario recebem os valores cobrados (assim todas as
  // somas existentes já funcionam) e o valor original fica em taxa_original.
  if (c.tipo === "nenhuma") return {};
  return {
    cancelamento_cobrado: true,
    cancelamento_tipo: c.tipo,
    taxa_cancelamento: c.taxaCancelamento,
    ganho_cancelamento_motoboy: c.ganhoMotoboy,
    taxa_original: Number(p?.taxa) || 0,
    taxa: c.taxaCancelamento,
    taxa_empresario: c.taxaCancelamento,
    taxa_motoboy: c.ganhoMotoboy,
    taxa_chamado: 0, taxa_retorno: 0, taxa_deslocamento: 0,
  };
}
// Cliente de iFood/app: sem WhatsApp, o cadastro guarda a palavra "iFood" no telefone.
const ehIfoodTel = (t) => String(t||"").trim().toLowerCase() === "ifood";
const temWhats = (t) => !ehIfoodTel(t) && String(t||"").replace(/\D/g,"").length >= 8;
const fmtR = (v) => "R$" + Number(v || 0).toFixed(2).replace(".", ",");
// 20/12/2026: entrega paga com crédito NÃO entra na conta do que a loja deve (cobrável = 0)
const cobravel = (e) => (e && e.pagoComSaldo) ? 0 : (Number(e && e.taxa) || 0);

// Bairros com preço FIXO especial, independente da distância calculada por km —
// usado quando um bairro específico precisa de valor diferente do que a fórmula
// por km daria (ex: bairro muito longe, comparação sempre sem acento/maiúscula
// via normalizarTexto, então funciona não importa como foi digitado o bairro).
// Pedido em 14/08/2026: Pacuíba estava saindo R$23 pela fórmula, mas o mínimo
// real pra esse bairro é R$30 (motoboy R$25, lucro R$5).
// Pedido em 25/08/2026: Siriúba é muito longe (9km) — pela fórmula normal saía
// R$23/R$18,40 e nenhum motoboy aceitava. Valor fixo: R$25 cliente / R$20
// motoboy (margem R$5).
const BAIRROS_TAXA_FIXA_KM = {
  "pacuiba": {e: 30, m: 25},
  "siriuba": {e: 25, m: 20},
};


const SUPORTE_TEL = "5512991213656";

// Contas de monitoramento do Alessandro (mesmas do Motoboy.jsx) — usadas
// aqui só pra receberem uma notificação informativa de todo pedido novo,
// mesmo quando não são a prioridade da vez. Não dá acesso pra aceitar antes
// da hora — isso continua controlado só pelo Motoboy.jsx.
const CONTAS_MONITORAMENTO_IDS = [
  "c98107a7-1fd1-4429-9502-d8496501347d",
  "a8cc6740-ca4d-4bb1-9292-0b81ce8f18be",
];
const SUPORTE_HORARIO = "Seg-Sex 9h-22h • Sáb 9h-19h • Dom/feriados: fechado";

// Limite mensal de entregas grátis pra quem ainda não está em nenhum plano pago.
// Zera sozinho todo mês, porque a contagem sempre filtra pelo mês calendário atual.
const LIMITE_ENTREGAS_MES = 40;
const PIX_MOTOFAST = {
  chave: "bcdccace-30bb-43db-813a-881bc3977131",
  nome: "Alessandro da Hora",
  banco: "C6 Bank",
};

// Retorna a data no formato AAAA-MM-DD usando o horário LOCAL (Brasil), nunca UTC.
// IMPORTANTE: nunca usar date.toISOString().split("T")[0] pra pegar "a data de hoje"
// ou "a data de um pedido" — toISOString() converte pra UTC e desloca a data em
// horários próximos da meia-noite (ex: pedido às 21h no Brasil vira dia seguinte em UTC).
function dataLocalISO(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth()+1).padStart(2,"0");
  const d = String(date.getDate()).padStart(2,"0");
  return `${y}-${m}-${d}`;
}

// Adicionada em 30/08/2026, pro sistema de "Turno Fixo" com prioridade.
// Retorna 'dia' (09h-16h59), 'noite' (17h-23h59), ou null (00h-08h59, sem
// turno fixo cobrindo esse horário) — sempre no horário de Brasília, não do
// fuso do navegador, pra funcionar igual não importa onde o empresário esteja.
function turnoAtual() {
  const horaBrasilia = Number(new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false,
  }).format(new Date()));
  if (horaBrasilia >= 9 && horaBrasilia < 17) return 'dia';
  if (horaBrasilia >= 17 && horaBrasilia <= 23) return 'noite';
  return null;
}

// Adicionada em 06/09/2026 — prioridade de 20s pra um motoboy ESPECÍFICO num
// horário fixo do dia, todo dia, sem entrar na conta do piso semanal de
// ninguém (isso é separado do Turno Fixo). Se tiver uma janela cadastrada
// aqui ativa agora, ela manda mais que o Turno Fixo normal, que só entra
// como resposta padrão fora dessas janelas.
async function calcularPrioridade() {
  const horaAtual = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date());

  const { data: janelas } = await supabase
    .from("prioridade_por_horario")
    .select("motoboy_id, hora_inicio, hora_fim")
    .eq("ativo", true);
  const janelaAtiva = (janelas || []).find(j => {
    const ini = j.hora_inicio.slice(0, 5), fim = j.hora_fim.slice(0, 5);
    return ini <= fim ? (horaAtual >= ini && horaAtual < fim) : (horaAtual >= ini || horaAtual < fim);
  });

  if (janelaAtiva) {
    // 06/12/2026: a tabela motoboys deixou de ser legível por qualquer conta logada (guarda CPF,
    // RG, PIX). Esta checagem ("está online e liberado?") passou pela função segura do banco
    // motoboys_elegiveis, que devolve só os ids elegíveis.
    const { data: idsElegPrio } = await supabase.rpc("motoboys_elegiveis", { p_ids: [janelaAtiva.motoboy_id] });
    const mb = (idsElegPrio && idsElegPrio.length > 0) ? { id: (typeof idsElegPrio[0] === "string" ? idsElegPrio[0] : idsElegPrio[0]?.motoboys_elegiveis || idsElegPrio[0]?.id) } : null;
    if (mb) {
      const { data: ocupado } = await supabase.from("pedidos").select("id")
        .eq("motoboy_id", mb.id).in("status", ["aceito", "saiu_estabelecimento"]).limit(1);
      if (!ocupado || ocupado.length === 0) {
        return {
          prioridadeAte: new Date(Date.now() + 20000).toISOString(),
          turnoPrioridade: null,
          motoboyIdPrioridade: mb.id,
          idsParaNotificar: [mb.id],
        };
      }
    }
  }

  // Sem janela por horário ativa agora — cai pra prioridade dos Turnos livres
  // (substituiu o Turno Fixo em 04/11/2026): quem tem reserva ativa no turno que
  // está rodando agora, está online e livre (sem corrida) tem 20s de prioridade.
  // Se ninguém do turno estiver livre, o pedido vai direto pra rede.
  let idsTurno = [];
  let chaveTurno = null;
  try {
    const { data: prioDB } = await supabase.rpc("turnos_livres_prioridade");
    idsTurno = (prioDB || []).map(r => r.motoboy_id);
    chaveTurno = (prioDB && prioDB[0]) ? prioDB[0].chave : null;
  } catch (e) { console.error("Erro ao consultar prioridade dos turnos:", e); }
  const temPrioridade = idsTurno.length > 0 && !!chaveTurno;
  return {
    prioridadeAte: temPrioridade ? new Date(Date.now() + 20000).toISOString() : null,
    turnoPrioridade: temPrioridade ? chaveTurno : null,
    motoboyIdPrioridade: null,
    idsParaNotificar: temPrioridade ? idsTurno : [],
  };
}

// Adicionado em 02/10/2026: as contas de monitoramento do Alessandro recebem
// aviso de toda corrida nova, mas precisam passar pelo mesmo filtro de
// elegibilidade que qualquer motoboy (online, ativo, não banido, não
// bloqueado) — antes não checava isso, e uma conta bloqueada continuava
// recebendo aviso normalmente.
async function idsMonitoramentoElegiveis() {
  // 06/12/2026: mesma troca da checagem de prioridade — usa a função segura motoboys_elegiveis
  // (devolve só os ids online, ativos, não banidos e não bloqueados) em vez de ler a tabela motoboys.
  const { data } = await supabase.rpc("motoboys_elegiveis", { p_ids: CONTAS_MONITORAMENTO_IDS });
  return (data || []).map(x => (typeof x === "string" ? x : (x?.motoboys_elegiveis || x?.id))).filter(Boolean);
}

// Retorna a data (AAAA-MM-DD) da segunda-feira que inicia a semana REAL (segunda a
// domingo) que contém a data informada. Usado pra somar a taxa da semana inteira de
// uma vez, pro empresário que paga toda segunda-feira não precisar somar dia por dia.
function segundaFeiraDaSemana(date) {
  const d = new Date(date);
  const diaSemana = d.getDay(); // 0=domingo, 1=segunda, ..., 6=sábado
  const diff = diaSemana === 0 ? -6 : 1 - diaSemana;
  const segunda = new Date(d);
  segunda.setDate(d.getDate() + diff);
  return dataLocalISO(segunda);
}

// Normaliza texto pra comparação: remove acentos e deixa minúsculo. Usado na busca de
// clientes salvos — sem isso, digitar "Fabio" (sem acento, o mais comum na pressa) não
// encontrava um cliente salvo como "Fábio", fazendo o sistema tratar como cliente novo
// e pedir todos os dados de novo, mesmo já estando tudo salvo.
function normalizarTexto(str) {
  return (str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

// ─── ATOMS ────────────────────────────────────────────────────────────────────
function Card({ children, style={} }) {
  return <div style={{background:"#111827",border:"1px solid #1f2937",borderRadius:12,padding:"18px 22px",...style}}>{children}</div>;
}
function Btn({ children, onClick, cor="verde", small, full, disabled }) {
  const cores = {verde:{bg:"#10b981",c:"#fff"},perigo:{bg:"#ef4444",c:"#fff"},cinza:{bg:"#1f2937",c:"#d1d5db"},amarelo:{bg:"#f59e0b",c:"#000"},azul:{bg:"#3b82f6",c:"#fff"}};
  const c = cores[cor]||cores.verde;
  return (
    <button onClick={onClick} disabled={disabled}
      style={{background:c.bg,color:c.c,border:"none",borderRadius:8,padding:small?"5px 12px":"10px 18px",fontSize:small?12:14,fontWeight:700,cursor:disabled?"not-allowed":"pointer",opacity:disabled?0.4:1,width:full?"100%":"auto"}}>
      {children}
    </button>
  );
}
function Inp({ label, value, onChange, placeholder="", hint }) {
  return (
    <div style={{marginBottom:10}}>
      {label && <div style={{color:"#9ca3af",fontSize:12,marginBottom:4,fontWeight:600}}>{label}</div>}
      <input value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder}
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
function Tag({ label, cor="#34d399" }) {
  return <span style={{background:cor+"22",color:cor,padding:"2px 9px",borderRadius:12,fontSize:11,fontWeight:700,border:`1px solid ${cor}44`}}>{label}</span>;
}
function Overlay({ children, onClose, maxW=500, borderColor="#1f2937" }) {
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
function STitle({ children }) { return <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>{children}</div>; }

// ─── SOLICITAR ENTREGA ────────────────────────────────────────────────────────
function SolicitarEntrega({ clientes, setClientes, onPublicar, empresa, onRecarregarCredito }) {
  const [buscaCliente, setBuscaCliente] = useState("");
  const [clienteSel, setClienteSel] = useState(null);
  const [modoEndereco, setModoEndereco] = useState("salvo");
  const [novoEndereco, setNovoEndereco] = useState({rua:"",num:"",bairro:"",ref:""});
  const [clienteNome, setClienteNome] = useState("");
  const [clienteTel, setClienteTel] = useState("");
  const [pagamento, setPagamento] = useState("pix");
  const [obs, setObs] = useState("");
  const [semCodigo, setSemCodigo] = useState(false);
  const [erro, setErro] = useState("");
  const [valorPedido, setValorPedido] = useState("");
  const [valorReceber, setValorReceber] = useState("");

  // Busca cliente
  const resultados = buscaCliente.length>=2
    ? clientes.filter(c=>normalizarTexto(c.nome).includes(normalizarTexto(buscaCliente))||c.tel.includes(buscaCliente))
    : [];

  // Endereço e bairro efetivos
  const taxasEmpresa = (empresa && empresa.taxas && Object.keys(empresa.taxas).length>0) ? empresa.taxas : EMPRESA.taxas;
  const bairrosDisponiveis = Object.keys(taxasEmpresa);
  const endEfetivo = (clienteSel && modoEndereco==="salvo") ? {rua:clienteSel.rua,num:clienteSel.num,bairro:clienteSel.bairro,ref:clienteSel.ref} : novoEndereco;
  const coordSalva = (clienteSel && modoEndereco==="salvo" && clienteSel.lat != null && clienteSel.lng != null) ? { lat: Number(clienteSel.lat), lng: Number(clienteSel.lng) } : null;
  // 14/11/2026: NÃO escolhe mais bairro automático (antes caía no primeiro da lista, Perequê).
  const bairroFinal = (endEfetivo.bairro || "").trim();
  const taxaKey = Object.keys(taxasEmpresa).find(k => normalizarTexto(k) === normalizarTexto(bairroFinal)) || bairroFinal;
  const taxa = taxasEmpresa[taxaKey] || {e:0,m:0};

  // ─── TAXA POR KM ──────────────────────────────────────────────────────────────
  const [distanciaKm, setDistanciaKm] = useState(null);
  const [calcKm, setCalcKm] = useState(false);
  const [taxaKm, setTaxaKm] = useState({e:0, m:0});
  const [erroCalculo, setErroCalculo] = useState(false);
  // Adicionado em 27/09/2026: avisa quando o Google não teve certeza do
  // endereço digitado (achou por aproximação, nome parecido) — sem travar
  // a entrega, só alertando pra conferir antes de confirmar.
  const [avisoEnderecoImpreciso, setAvisoEnderecoImpreciso] = useState(null);
  // Guarda qual caminho o cálculo usou (endereço completo, bairro oficial, etc) —
  // salvo junto com o pedido, pra dar pra investigar depois se algum valor parecer
  // estranho, sem precisar pedir print de mapa pro empresário de novo.
  const [metodoCalculoKm, setMetodoCalculoKm] = useState(null);

  // Fórmula final aprovada — TESTE iniciado em 13/08/2026: mudou de "valor fixo por
  // faixa de km" pra "porcentagem sobre o valor cobrado do cliente". Alessandro fica
  // com 20% de cada entrega; o motoboy recebe os outros 80%, NUNCA menos que o piso
  // de R$7,00 (esse piso é o que garante que entregas curtas continuem pagando pelo
  // menos o mesmo mínimo que o iFood paga por rota).
  //
  // O valor que o CLIENTE paga (e) continua vindo da mesma tabela de faixas por
  // distância de antes — só mudou como o motoboy (m) é calculado em cima desse "e".
  //
  // PARA REVERTER pro modelo de valor fixo por faixa (o que estava rodando até
  // 12/08/2026), troca a linha "const m = ..." por estes valores fixos, por faixa,
  // no lugar de calcular a porcentagem:
  //   até 1,5km: m=6.50 · 1,51-2,5km: m=8.20 · 2,51-3,5km: m=11.00 · 3,51-4,5km: m=12.80
  //   4,51-5,5km: m=14.60 · 5,51-6,5km: m=17.70 · 6,51-7,5km: m=17.00 · 7,51-8,5km: m=21.50
  //   8,51-9,5km: m=20.00 · 9,51-10km: m=25.30 · acima de 10km: m = 6.30 + 1.90*kmArred
  // Precificação PROGRESSIVA por distância — reformulada em 15/09/2026.
  // Antes era uma tabela de faixas fixas (irregular, chegava a ficar mais
  // barato em faixa mais longe que uma mais curta — bug real encontrado:
  // 8,5km custava R$24 e 9,5km custava só R$23). Agora é uma FÓRMULA de
  // verdade, calibrada com dado real da plataforma (Casa Cardoso, 7,2km =
  // R$20 pro cliente, confirmado com o Alessandro):
  //   - Até 1km: R$8,00 fixo
  //   - De 1km a 12km: +R$1,00 a cada meio km (R$2,00/km cheio)
  //   - De 12km a 20km: +R$2,00 a cada meio km (R$4,00/km cheio)
  //   - Acima de 20km: +R$4,00 a cada meio km (R$8,00/km cheio), sem teto —
  //     funciona pra qualquer distância, em qualquer cidade que a
  //     plataforma expandir (pensado já pra São Sebastião/Caraguatatuba).
  // Motoboy sempre recebe 80% (Alessandro fica com 20%), nunca menos que o
  // piso de R$7,00. Removida de propósito a exceção fixa por bairro
  // (Siriúba/Pacuiba) — a distância real sempre manda, sem exceção, pra
  // funcionar igual em qualquer lugar futuro sem precisar recadastrar nada.
  function calcularTaxaPorKm(km) {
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
    const rua = endEfetivo.rua;
    const num = endEfetivo.num;
    const bairro = endEfetivo.bairro;
    // Se esse estabelecimento estiver configurado pra cobrar por BAIRRO (tabela fixa,
    // escolhido lá no Admin), nem tenta calcular distância nenhuma — usa direto a
    // tabela de bairro dele (a variável "taxa" já calcula isso mais abaixo). Só quando
    // o modelo é "km" (padrão) que entra nessa lógica de calcular a rota real.
    if (empresa.modeloPrecificacao === "bairro") {
      setDistanciaKm(null);
      setTaxaKm({e:0, m:0});
      setErroCalculo(false);
      setCalcKm(false);
      return;
    }
    // Só precisa do endereço do CLIENTE pra começar a calcular. O endereço do
    // ESTABELECIMENTO é só um "extra" pra ter mais precisão — se não tiver cadastrado
    // (empresa.endereco vazio), cai automaticamente pro bairro do estabelecimento.
    // ANTES essa trava exigia `empresa.endereco` pra sequer começar o cálculo, e por
    // isso a taxa nunca calculava pra estabelecimentos sem esse campo preenchido —
    // mesmo já existindo o fallback por bairro no código, ele nunca era alcançado.
    if (!rua || !bairro) {
      setDistanciaKm(null);
      setTaxaKm({e:0, m:0});
      setErroCalculo(false);
      return;
    }
    let cancelado = false;
    setCalcKm(true);
    setErroCalculo(false);
    setAvisoEnderecoImpreciso(null);
    (async()=>{
      try {
        // CORRIGIDO em 27/09/2026: antes incluía o bairro digitado junto com a
        // rua nessa mesma string. Descoberta uma brecha real: quando o
        // bairro NÃO bate com onde a rua realmente fica (por engano ou de
        // propósito, pra pagar menos), o Google às vezes priorizava o
        // bairro na hora de achar o lugar, devolvendo a distância do bairro
        // errado — mais barata, sem avisar nada. Agora manda só rua +
        // número + cidade, sem bairro — a rua real decide o cálculo.
        const enderecoDestino = `${rua}, ${num||""}, Ilhabela, SP, Brasil`;
        // Origem do cálculo de km: o endereço "de taxas" (se o estabelecimento tiver
        // um separado do de retirada) ou, se não tiver, o endereço normal.
        const enderecoBaseTaxas = empresa.enderecoTaxas || empresa.endereco;
        const enderecoOrigem = enderecoBaseTaxas
          ? `${enderecoBaseTaxas}, Ilhabela, SP, Brasil`
          : `${empresa.bairro||""}, Ilhabela, SP, Brasil`;

        // Calcula pelo Google Maps (via nossa função no servidor, que protege a
        // chave). O Google já lida muito bem com endereço incompleto ou digitado
        // torto — não precisa mais daquela cadeia de tentativas manuais que o mapa
        // gratuito exigia antes.
        if (coordSalva) {
          const rc = await fetch("/api/calcular-distancia", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ origem: enderecoOrigem, destinoLatLng: coordSalva }),
          });
          const dc = await rc.json();
          if (!cancelado && dc.ok) {
            setDistanciaKm(dc.km.toFixed(1));
            setTaxaKm(calcularTaxaPorKm(dc.km));
            setMetodoCalculoKm("Google Maps — localização exata do cliente (mapa)");
            setAvisoEnderecoImpreciso(null);
            return;
          }
        }
        const resp = await fetch("/api/calcular-distancia", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ origem: enderecoOrigem, destino: enderecoDestino, destinoAlt: bairro ? `${rua}, ${num||""}, ${bairro}, Ilhabela, SP, Brasil` : undefined, bairro }),
        });
        const data = await resp.json();

        if (!cancelado && data.ok) {
          setDistanciaKm(data.km.toFixed(1));
          setTaxaKm(calcularTaxaPorKm(data.km));
          if (data.enderecoImpreciso) {
            // O Google não achou o endereço exato — "chutou" por nome
            // parecido. Não trava a entrega, só avisa pra conferir.
            setMetodoCalculoKm("Google Maps — ⚠️ endereço não bateu exatamente");
            setAvisoEnderecoImpreciso(data.enderecoEncontrado || null);
          } else {
            setMetodoCalculoKm(data.usouBairro ? "Google Maps — endereço com bairro (rua repetida em outro bairro)" : "Google Maps — endereço completo");
            setAvisoEnderecoImpreciso(null);
          }
          return;
        }

        // Se o endereço específico não foi encontrado, tenta só com o bairro do
        // cliente — último recurso antes de cair na reserva por bairro fixa.
        if (!cancelado) {
          const enderecoDestinoBairro = `${bairro}, Ilhabela, SP, Brasil`;
          const resp2 = await fetch("/api/calcular-distancia", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ origem: enderecoOrigem, destino: enderecoDestinoBairro }),
          });
          const data2 = await resp2.json();
          if (!cancelado && data2.ok) {
            setDistanciaKm(data2.km.toFixed(1));
            setTaxaKm(calcularTaxaPorKm(data2.km));
            setMetodoCalculoKm("Google Maps — bairro (endereço específico não encontrado)");
          } else if (!cancelado) {
            setDistanciaKm(null);
            setErroCalculo(true);
            setMetodoCalculoKm(null);
          }
        }
      } catch(e) {
        console.log("Erro ao calcular distância via Google Maps:", e);
        if (!cancelado) { setDistanciaKm(null); setErroCalculo(true); setMetodoCalculoKm(null); }
      } finally {
        if (!cancelado) setCalcKm(false);
      }
    })();
    return () => { cancelado = true; };
  }, [endEfetivo.rua, endEfetivo.num, endEfetivo.bairro, coordSalva?.lat, coordSalva?.lng, empresa.endereco, empresa.bairro, empresa.modeloPrecificacao]);

  const nomeEfetivo = clienteSel ? clienteSel.nome : clienteNome;
  const telEfetivo  = clienteSel ? clienteSel.tel  : clienteTel;
  // Telefone é ESSENCIAL pro motoboy conseguir falar com o cliente na entrega —
  // nunca deixa publicar sem um telefone válido preenchido, seja de cliente salvo ou novo.
  const telValido = ehIfoodTel(telEfetivo) || !!(telEfetivo && telEfetivo.trim() && telEfetivo.trim().toLowerCase()!=="não informado" && telEfetivo.replace(/\D/g,"").length>=8);
  // Só bloqueia publicar quando NÃO há preço nenhum disponível — nem pela distância
  // (km falhou) nem pela reserva por bairro (também não cadastrada). Nesse caso
  // publicar deixaria o pedido com taxa R$0, o que nunca pode acontecer.
  const semPrecoDisponivel = empresa.modeloPrecificacao === "bairro"
    ? !(taxa && taxa.e>0)
    : erroCalculo && (!taxa || !(taxa.e>0));

  function detectarBairro(rua) {
    const l = rua.toLowerCase();
    for (const b of bairrosDisponiveis) if (l.includes(b.toLowerCase())) return b;
    return null;
  }

  function handleRua(v) {
    setNovoEndereco(prev=>({...prev, rua:v}));
  }

  async function publicar() {
    if (!empresa?.id) {
      setErro("Ainda carregando seus dados — aguarde alguns segundos e tente novamente.");
      return;
    }
    if (calcKm) { setErro("Aguarde o cálculo da distância terminar antes de publicar."); return; }
    if (!clienteSel) {
      setErro("Selecione um cliente da lista de busca. Se ele ainda não está cadastrado, cadastre primeiro na aba \"Clientes\".");
      return;
    }
    if (!nomeEfetivo || !endEfetivo.rua || !endEfetivo.num) {
      setErro("Preencha o nome do cliente e o endereço completo."); return;
    }
    if (!bairroFinal) {
      setErro("Falta o bairro do cliente. O bairro é obrigatório porque é ele que mostra ao motoboy onde fica a rua. Edite o cliente na aba \"Clientes\" ou escolha \"endereço diferente\" e preencha o bairro.");
      return;
    }
    if (!telValido) {
      setErro("Preencha o telefone/WhatsApp do cliente — é essencial pro motoboy conseguir falar com ele na entrega.");
      return;
    }
    if (semPrecoDisponivel) {
      setErro("Não foi possível calcular nenhuma taxa pra esse endereço (nem por distância, nem por bairro). Corrija o endereço ou fale com o suporte antes de publicar.");
      return;
    }
    // Se o telefone foi corrigido/adicionado aqui (cliente salvo sem telefone), ou o
    // endereço foi trocado pra "diferente do cadastrado", atualiza o cadastro salvo.
    if (telEfetivo && telEfetivo!==clienteSel.tel) {
      await supabase.from("clientes").update({ telefone: telEfetivo }).eq("id", clienteSel.id);
      setClientes(p=>p.map(c=>c.id===clienteSel.id?{...c,tel:telEfetivo}:c));
    }
    if (modoEndereco==="novo") {
      await supabase.from("clientes").update({
        rua: novoEndereco.rua, numero: novoEndereco.num, bairro: novoEndereco.bairro, referencia: novoEndereco.ref,
      }).eq("id", clienteSel.id);
      setClientes(p=>p.map(c=>c.id===clienteSel.id?{...c,rua:novoEndereco.rua,num:novoEndereco.num,bairro:novoEndereco.bairro,ref:novoEndereco.ref}:c));
    }
    onPublicar({
      id:Date.now(),
      clienteNome:nomeEfetivo, clienteTel:telEfetivo,
      rua:endEfetivo.rua, num:endEfetivo.num,
      bairro:bairroFinal, ref:endEfetivo.ref,
      pagamento, ...pisosTaxa(taxaKm?.e||taxa?.e||0, taxaKm?.m||taxa?.m||0), obs, semCodigo: semCodigo || ehIfoodTel(telEfetivo),
      distanciaKm: distanciaKm ? parseFloat(distanciaKm) : null,
      metodoCalculoKm: metodoCalculoKm,
      valorPedido: valorPedido ? parseFloat(valorPedido) : null,
      valorReceber: valorReceber ? parseFloat(valorReceber) : null,
      troco: (valorPedido && valorReceber && parseFloat(valorReceber)>parseFloat(valorPedido))
        ? parseFloat(valorReceber)-parseFloat(valorPedido) : null,
      status:"aguardando", criadoEm:Date.now(),
      motoboyNome:null, motoboyTel:null, corridaId:null,
    });
    // Reset
    setBuscaCliente(""); setClienteSel(null); setModoEndereco("salvo");
    setNovoEndereco({rua:"",num:"",bairro:"",ref:""});
    setClienteNome(""); setClienteTel(""); setPagamento("pix"); setObs(""); setSemCodigo(false);
    setValorPedido(""); setValorReceber(""); setErro("");
  }

  return (
    <div>
      <div style={{marginBottom:16}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>📦 Nova Entrega</div>
        <div style={{color:"#6b7280",fontSize:13}}>Busque o cliente ou cadastre um novo</div>
      </div>

      {!empresa?.id && (
        <div style={{background:"#1a1000",border:"1px solid #f59e0b",borderRadius:8,padding:"10px 14px",marginBottom:12,color:"#fbbf24",fontSize:13}}>
          ⏳ Carregando seus dados... aguarde alguns segundos antes de publicar um pedido.
        </div>
      )}

      {erro && <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px",marginBottom:12,color:"#f87171",fontSize:13}}>{erro}</div>}

      {/* Busca de cliente */}
      <Card style={{marginBottom:14}}>
        <STitle>👤 Cliente</STitle>
        <div style={{position:"relative"}}>
          <input value={buscaCliente}
            onChange={e=>{setBuscaCliente(e.target.value);setClienteSel(null);}}
            placeholder="Buscar por nome ou telefone..."
            style={{background:"#0f172a",border:`1px solid ${clienteSel?"#34d399":"#374151"}`,borderRadius:8,color:"#f9fafb",padding:"9px 12px",width:"100%",fontSize:14,outline:"none",boxSizing:"border-box"}}/>
        </div>

        {/* Resultados */}
        {resultados.length>0 && !clienteSel && (
          <div style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,marginTop:6,overflow:"hidden",maxHeight:200,overflowY:"auto"}}>
            {resultados.map(c=>(
              <div key={c.id} onClick={()=>{setClienteSel(c);setBuscaCliente(c.nome);setModoEndereco("salvo");}}
                style={{padding:"10px 14px",cursor:"pointer",borderBottom:"1px solid #1f2937"}}
                onMouseOver={e=>e.currentTarget.style.background="#1f2937"}
                onMouseOut={e=>e.currentTarget.style.background="transparent"}>
                <div style={{color:"#f9fafb",fontWeight:600,fontSize:13}}>{c.nome}</div>
                <div style={{color:"#6b7280",fontSize:11}}>{ehIfoodTel(c.tel)?"📦 iFood":"📞 "+c.tel} · 📍 {c.rua}, {c.num} — {c.bairro}</div>
              </div>
            ))}
          </div>
        )}

        {buscaCliente.length>=2 && resultados.length===0 && !clienteSel && (
          <div style={{background:"#1a2035",borderRadius:8,padding:"9px 14px",marginTop:6}}>
            <div style={{color:"#9ca3af",fontSize:12}}>Cliente não encontrado. Cadastre ele primeiro na aba "👤 Clientes", depois volte aqui pra buscar de novo.</div>
          </div>
        )}

        {/* Cliente selecionado */}
        {clienteSel && (
          <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:10,padding:"12px 16px",marginTop:10}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
              <div>
                <div style={{color:"#34d399",fontWeight:700,fontSize:14}}>✅ {clienteSel.nome}</div>
                <div style={{color:"#6b7280",fontSize:12,marginTop:1}}>📞 {clienteSel.tel}</div>
              </div>
              <button onClick={()=>{setClienteSel(null);setBuscaCliente("");}}
                style={{background:"none",border:"none",color:"#6b7280",cursor:"pointer",fontSize:20,lineHeight:1}}>×</button>
            </div>
            {/* Aviso se o cliente salvo não tem telefone válido cadastrado */}
            {!telValido && (
              <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"9px 12px",marginTop:10}}>
                <div style={{color:"#f87171",fontSize:12,fontWeight:700,marginBottom:6}}>⚠️ Este cliente não tem telefone cadastrado — o motoboy precisa disso pra entregar</div>
                <input value={clienteTel} onChange={e=>setClienteTel(e.target.value)} placeholder="(12) 99999-0000"
                  style={{background:"#0f172a",border:"1px solid #ef4444",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
              </div>
            )}
            {/* Endereço salvo */}
            <div style={{background:"#111827",borderRadius:8,padding:"9px 12px",marginTop:10}}>
              <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,marginBottom:4}}>📍 Endereço cadastrado:</div>
              <div style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{clienteSel.rua}, {clienteSel.num} — {clienteSel.bairro}</div>
              {clienteSel.ref && <div style={{color:"#fbbf24",fontSize:11,marginTop:2}}>📌 {clienteSel.ref}</div>}
            </div>
            {/* Mesmo ou novo endereço */}
            <div style={{display:"flex",gap:8,marginTop:10}}>
              <button onClick={()=>setModoEndereco("salvo")} style={{flex:1,padding:"9px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,background:modoEndereco==="salvo"?"#0d3d2e":"#0f172a",border:modoEndereco==="salvo"?"2px solid #34d399":"2px solid #1f2937",color:modoEndereco==="salvo"?"#34d399":"#6b7280"}}>
                ✅ Mesmo endereço
              </button>
              <button onClick={()=>setModoEndereco("novo")} style={{flex:1,padding:"9px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,background:modoEndereco==="novo"?"#1a2f4a":"#0f172a",border:modoEndereco==="novo"?"2px solid #60a5fa":"2px solid #1f2937",color:modoEndereco==="novo"?"#60a5fa":"#6b7280"}}>
                📍 Endereço diferente
              </button>
            </div>
          </div>
        )}
      </Card>

      {/* Endereço de entrega — só aparece se o cliente JÁ selecionado escolher "endereço
          diferente" do cadastrado. Não existe mais cadastro de cliente novo aqui dentro
          — isso agora é feito só na aba "Clientes", pra manter essa tela sempre limpa,
          só com busca e seleção, sem formulário nenhum pra preencher na correria. */}
      {clienteSel && modoEndereco==="novo" && buscaCliente.length>=2 && (
        <Card style={{marginBottom:14}}>
          <STitle>📍 Endereço de Entrega</STitle>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:3}}>
              <Inp label="Rua / Avenida *" value={novoEndereco.rua} onChange={handleRua} placeholder="Ex: Rua das Flores"/>
            </div>
            <div style={{flex:1}}>
              <Inp label="Número *" value={novoEndereco.num} onChange={v=>setNovoEndereco(p=>({...p,num:v}))} placeholder="123"/>
            </div>
          </div>
          {empresa.modeloPrecificacao === "bairro" ? (
            <SelInput label="Bairro *" value={novoEndereco.bairro} onChange={v=>setNovoEndereco(p=>({...p,bairro:v}))}>
              <option value="">Escolha o bairro...</option>
              {bairrosDisponiveis.map(b=><option key={b} value={b}>{b}</option>)}
            </SelInput>
          ) : (
            <Inp label="Bairro *" value={novoEndereco.bairro} onChange={v=>setNovoEndereco(p=>({...p,bairro:v}))} placeholder="Ex: Engenho d'Água, Perequê, Vila..." hint="Obrigatório — é o bairro que o motoboy vai ver"/>
          )}
          {/* Preview + taxa */}
          {novoEndereco.rua && novoEndereco.num && (
            <div style={{background:"#0f172a",borderRadius:8,padding:"10px 14px",marginTop:4}}>
              <div style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{novoEndereco.rua}, {novoEndereco.num} — {bairroFinal}</div>
              {novoEndereco.ref && <div style={{color:"#fbbf24",fontSize:11,marginTop:2}}>📌 {novoEndereco.ref}</div>}
            </div>
          )}
        </Card>
      )}

      {/* Taxa de chamado: aviso pra quem tem esse valor definido */}
      {empresa?.taxaChamado > 0 && (
        <div style={{background:"#3d2a00",border:"1px solid #f59e0b",borderRadius:10,padding:"10px 14px",marginBottom:14}}>
          <div style={{color:"#fbbf24",fontSize:12,fontWeight:800}}>🏍️ + R${Number(empresa.taxaChamado).toFixed(2).replace(".", ",")} de taxa de chamado</div>
          <div style={{color:"#d1d5db",fontSize:12,marginTop:3,lineHeight:1.5}}>Soma 1 vez por chamada de motoboy (somada na taxa deste pedido). Se você adicionar mais pedidos nessa mesma corrida, não soma de novo.</div>
        </div>
      )}
      {/* Retorno e deslocamento (valores do Admin) */}
      {(()=>{
        // Só aparece depois que o cliente foi escolhido e a distância calculada:
        // antes disso não existe pedido, e mostrar valor confundia o empresário.
        if (!clienteSel || calcKm || !((taxaKm?.e || taxa?.e || 0) > 0)) return null;
        const r = valorRetorno(empresa?.cfgTaxas, pagamento);
        const d = valorDeslocamento(empresa?.cfgTaxas, empresa);
        if (!(r > 0 || d > 0)) return null;
        return (
          <div style={{background:"#1a2f4a",border:"1px solid #60a5fa",borderRadius:10,padding:"10px 14px",marginBottom:14}}>
            {d > 0 && <div style={{color:"#93c5fd",fontSize:12,fontWeight:800}}>🏍️ + {fmtR(d)} de taxa de deslocamento{empresa?.cfgTaxas?.modoChuva ? " (dia de chuva)" : ""}</div>}
            {r > 0 && <div style={{color:"#93c5fd",fontSize:12,fontWeight:800,marginTop:d>0?4:0}}>↩️ + {fmtR(r)} de taxa de retorno ({PG[pagamento]?.label})</div>}
            <div style={{color:"#d1d5db",fontSize:12,marginTop:3,lineHeight:1.5}}>Soma 1 vez por chamada de motoboy (somada na taxa deste pedido). Se você adicionar mais pedidos nessa mesma corrida, não soma de novo.</div>
            {(()=>{
              if (calcKm) return null;
              const base = pisosTaxa(taxaKm?.e||taxa?.e||0, taxaKm?.m||taxa?.m||0).taxa;
              if (!(base > 0)) return null;
              const ch = Number(empresa?.taxaChamado) || 0;
              const total = base + d + r + ch;
              return (
                <div style={{marginTop:8,paddingTop:8,borderTop:"1px solid #2b4a73",color:"#f9fafb",fontSize:13,fontWeight:800}}>
                  Total deste pedido: {fmtR(base)} da entrega{d>0?" + "+fmtR(d)+" deslocamento":""}{r>0?" + "+fmtR(r)+" retorno":""}{ch>0?" + "+fmtR(ch)+" chamado":""} = {fmtR(total)}
                </div>
              );
            })()}
          </div>
        );
      })()}
      {/* Taxa automática */}
      {taxa && (clienteSel) && (
        <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:10,padding:"14px 18px",marginBottom:14}}>
          {empresa.modeloPrecificacao === "bairro" ? (
            <div>
              <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>
                💰 Taxa de entrega — {bairroFinal}
              </div>
              {taxa.e>0 ? (
                <div style={{color:"#34d399",fontWeight:900,fontSize:28}}>R${taxa.e}</div>
              ) : (
                <div style={{color:"#f87171",fontSize:13}}>⚠️ Esse bairro não tem taxa cadastrada. Fale com o suporte MotoFast antes de publicar.</div>
              )}
            </div>
          ) : (
          <div>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>
            💰 Taxa de entrega{distanciaKm ? ` — ${distanciaKm}km` : ""}
          </div>
          {calcKm && (
            <div style={{color:"#fbbf24",fontSize:13}}>⏳ Calculando distância...</div>
          )}
          {!calcKm && distanciaKm && taxaKm.e > 0 && (
            <div style={{display:"flex",alignItems:"center",gap:20}}>
              <div>
                <div style={{color:"#6b7280",fontSize:11}}>Seu cliente paga</div>
                <div style={{color:"#34d399",fontWeight:900,fontSize:28}}>R${taxaKm.e.toFixed(2)}</div>
              </div>
              <div style={{color:"#1f2937",fontSize:24}}>→</div>
              <div style={{color:"#9ca3af",fontSize:12}}>
                Calculado automaticamente pela distância real ({distanciaKm}km).
              </div>
            </div>
          )}
          {!calcKm && avisoEnderecoImpreciso && (
            <div style={{background:"#3d2a00",border:"1px solid #f59e0b",borderRadius:8,padding:"10px 14px",marginTop:10}}>
              <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>⚠️ Confere o endereço do cliente</div>
              <div style={{color:"#d1d5db",fontSize:12,marginTop:3}}>
                O Google não achou esse endereço com certeza — ele calculou usando "<strong>{avisoEnderecoImpreciso}</strong>", que pode não ser exatamente o lugar certo. Se não bater, corrija a rua/bairro antes de confirmar.
              </div>
            </div>
          )}
          {!calcKm && !distanciaKm && erroCalculo && (
            <div>
              <div style={{color:"#f87171",fontSize:13,marginBottom:10}}>
                ⚠️ Não conseguimos calcular a distância automaticamente pra esse endereço. Confira se a rua e o bairro estão certos, ou fale com o suporte MotoFast.
              </div>
              {taxa && taxa.e>0 ? (
                <div style={{background:"#3d2a00",border:"1px solid #fbbf24",borderRadius:8,padding:"10px 14px"}}>
                  <div style={{color:"#fbbf24",fontSize:12,fontWeight:700,marginBottom:4}}>💡 Se você publicar assim mesmo, vamos usar o valor antigo (por bairro) como reserva:</div>
                  <div style={{color:"#fbbf24",fontWeight:900,fontSize:22}}>R${taxa.e}</div>
                  <div style={{color:"#9ca3af",fontSize:11,marginTop:4}}>Esse valor pode não refletir a distância real — corrija o endereço se puder, ou publique assim mesmo se preferir.</div>
                </div>
              ) : (
                <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px"}}>
                  <div style={{color:"#f87171",fontSize:12,fontWeight:700}}>❌ Esse bairro também não tem taxa de reserva cadastrada. Corrija o endereço antes de publicar, ou fale com o suporte.</div>
                </div>
              )}
            </div>
          )}
          {!calcKm && !distanciaKm && !erroCalculo && (
            <div style={{color:"#9ca3af",fontSize:13}}>
              Digite o endereço do cliente para calcular a taxa automaticamente.
            </div>
          )}
          </div>
          )}
        </div>
      )}

      {/* Pagamento */}
      {clienteSel && (
        <Card style={{marginBottom:14}}>
          <STitle>💳 Forma de Pagamento do Cliente</STitle>
          <div style={{display:"flex",gap:8,marginBottom:10}}>
            {Object.entries(PG).map(([k,p])=>(
              <button key={k} onClick={()=>{setPagamento(k);setValorPedido("");setValorReceber("");}} style={{flex:1,padding:"12px 6px",borderRadius:10,cursor:"pointer",fontWeight:700,fontSize:13,background:pagamento===k?"#1e293b":"#0f172a",border:pagamento===k?`2px solid ${p.cor}`:"2px solid #1f2937",color:pagamento===k?p.cor:"#6b7280"}}>
                {p.icon}<br/>{p.label}
              </button>
            ))}
          </div>

          {/* Campos de valor conforme forma de pagamento */}
          {pagamento==="dinheiro" && (
            <div style={{background:"#3d2a00",border:"1px solid #fbbf24",borderRadius:8,padding:"12px 14px",marginBottom:8}}>
              <div style={{color:"#fbbf24",fontWeight:700,fontSize:13,marginBottom:10}}>💵 Motoboy cobrará na entrega e retornará com o dinheiro</div>
              <div style={{display:"flex",gap:8}}>
                <div style={{flex:1}}>
                  <div style={{color:"#fbbf24",fontSize:11,fontWeight:700,marginBottom:4}}>Valor do pedido (R$)</div>
                  <input type="number" value={valorPedido} onChange={e=>setValorPedido(e.target.value)} placeholder="Ex: 15,00"
                    style={{background:"#0f172a",border:"1px solid #fbbf24",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
                </div>
                <div style={{flex:1}}>
                  <div style={{color:"#fbbf24",fontSize:11,fontWeight:700,marginBottom:4}}>Cliente vai pagar com (R$)</div>
                  <input type="number" value={valorReceber} onChange={e=>setValorReceber(e.target.value)} placeholder="Ex: 20,00 (se tiver troco)"
                    style={{background:"#0f172a",border:"1px solid #fbbf24",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
                </div>
              </div>
              {valorPedido && valorReceber && parseFloat(valorReceber)>parseFloat(valorPedido) && (
                <div style={{marginTop:8,background:"#4a2800",borderRadius:6,padding:"6px 10px"}}>
                  <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>
                    🪙 Troco: R${(parseFloat(valorReceber)-parseFloat(valorPedido)).toFixed(2)} — motoboy deve ter esse troco
                  </div>
                </div>
              )}
              {valorPedido && (!valorReceber || parseFloat(valorReceber)===parseFloat(valorPedido)) && (
                <div style={{marginTop:8,background:"#4a2800",borderRadius:6,padding:"6px 10px"}}>
                  <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>💵 Sem troco — cliente paga exato R${parseFloat(valorPedido).toFixed(2)}</div>
                </div>
              )}
            </div>
          )}

          {pagamento==="cartao" && (
            <div style={{background:"#1a2f4a",border:"1px solid #60a5fa",borderRadius:8,padding:"12px 14px",marginBottom:8}}>
              <div style={{color:"#60a5fa",fontWeight:700,fontSize:13,marginBottom:10}}>💳 Disponibilize a maquininha para o motoboy levar</div>
              <div>
                <div style={{color:"#60a5fa",fontSize:11,fontWeight:700,marginBottom:4}}>Valor do pedido (R$)</div>
                <input type="number" value={valorPedido} onChange={e=>setValorPedido(e.target.value)} placeholder="Ex: 15,00"
                  style={{background:"#0f172a",border:"1px solid #60a5fa",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
              </div>
            </div>
          )}

          {pagamento==="pix" && (
            <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:8,padding:"10px 14px",marginBottom:8}}>
              <div style={{color:"#34d399",fontWeight:700,fontSize:13}}>💠 Pix já foi pago — motoboy só entrega, sem cobrar nada</div>
            </div>
          )}
        </Card>
      )}

      {/* Obs */}
      {clienteSel && (<>
        <Inp label="Observações (opcional)" value={obs} onChange={setObs} placeholder="Ex: deixar na portaria, ligar ao chegar..."/>
        {/* Código de confirmação (04/11/2026): o motoboy pede ao cliente os 4 últimos dígitos do WhatsApp dele. Pedido de iFood/app não tem o número real do cliente, então marca aqui e sai sem código. */}
        <label style={{display:"flex",alignItems:"flex-start",gap:8,background:"#0f172a",border:"1px solid #1f2937",borderRadius:8,padding:"9px 12px",marginTop:8,cursor:"pointer"}}>
          <input type="checkbox" checked={semCodigo || ehIfoodTel(telEfetivo)} disabled={ehIfoodTel(telEfetivo)} onChange={e=>setSemCodigo(e.target.checked)} style={{marginTop:2}}/>
          <span style={{color:"#d1d5db",fontSize:12,lineHeight:1.4}}>
            <b>Pedido de iFood / app (cliente sem WhatsApp)</b><br/>
            <span style={{color:"#9ca3af"}}>Marque só se o número acima NÃO é o do cliente. Se for o WhatsApp real, deixe desmarcado: o motoboy vai pedir ao cliente os 4 últimos dígitos dele como código de entrega.</span>
          </span>
        </label>
      </>)}

      {/* Botão publicar */}
      {clienteSel && (
        <div style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,padding:"12px 16px",marginBottom:14}}>
          <div style={{color:"#9ca3af",fontSize:12}}>
            🔔 O pedido será enviado para <strong style={{color:"#f9fafb"}}>todos os motoboys online</strong>. O primeiro que aceitar faz a entrega.
          </div>
        </div>
      )}

      {clienteSel && !semPrecoDisponivel && (
        <AvisoCredito empresa={empresa} taxaBase={pisosTaxa(taxaKm?.e||taxa?.e||0, taxaKm?.m||taxa?.m||0).taxa}
          pagamento={pagamento} onRecarregar={onRecarregarCredito}/>
      )}

      <Btn onClick={publicar} full disabled={!clienteSel || !empresa?.id || !telValido || semPrecoDisponivel || calcKm}>
        🚀 Publicar Pedido
      </Btn>
    </div>
  );
}

// ─── ADICIONAR PEDIDO À CORRIDA (mesmo motoboy, sem escolher) ────────────────
function ModalAddPedidoCorrida({ clientes, setClientes, motoboyId, motoboyNome, motoboyTel, vagaNum, onSalvar, onFechar, empresa }) {
  // Adicionado em 31/10/2026: trava contra toque duplo. No celular (iPhone e Android)
  // o botão podia ser tocado duas vezes antes da tela fechar, e cada toque criava um
  // pedido — o endereço ia duplicado na corrida. O ref bloqueia na hora (antes mesmo
  // da tela redesenhar) e só libera se der erro, pra poder tentar de novo.
  const enviandoRef = useRef(false);
  const [enviando, setEnviando] = useState(false);
  const [buscaCliente, setBuscaCliente] = useState("");
  const [clienteSel, setClienteSel] = useState(null);
  const [modoEndereco, setModoEndereco] = useState("salvo");
  const taxasEmpresa2 = (empresa && empresa.taxas && Object.keys(empresa.taxas).length>0) ? empresa.taxas : EMPRESA.taxas;
  const bairrosDisponiveis2 = Object.keys(taxasEmpresa2);
  const [novoEndereco, setNovoEndereco] = useState({rua:"",num:"",bairro:"",ref:""});
  const [clienteNome, setClienteNome] = useState("");
  const [clienteTel, setClienteTel] = useState("");
  const [pagamento, setPagamento] = useState("pix");
  const [obs, setObs] = useState("");
  const [semCodigo, setSemCodigo] = useState(false);
  const [erro, setErro] = useState("");
  const [valorPedido, setValorPedido] = useState("");
  const [valorReceber, setValorReceber] = useState("");

  const resultados = buscaCliente.length>=2
    ? clientes.filter(c=>normalizarTexto(c.nome).includes(normalizarTexto(buscaCliente))||c.tel.includes(buscaCliente))
    : [];

  const endEfetivo = (clienteSel && modoEndereco==="salvo") ? {rua:clienteSel.rua,num:clienteSel.num,bairro:clienteSel.bairro,ref:clienteSel.ref} : novoEndereco;
  const coordSalva = (clienteSel && modoEndereco==="salvo" && clienteSel.lat != null && clienteSel.lng != null) ? { lat: Number(clienteSel.lat), lng: Number(clienteSel.lng) } : null;
  const bairroFinal = (endEfetivo.bairro || "").trim();
  const taxaKey2 = Object.keys(taxasEmpresa2).find(k => normalizarTexto(k) === normalizarTexto(bairroFinal)) || bairroFinal;
  const taxa = taxasEmpresa2[taxaKey2] || {e:0,m:0};
  const nomeEfetivo = clienteSel ? clienteSel.nome : clienteNome;
  const telEfetivo  = clienteSel ? clienteSel.tel  : clienteTel;
  // Telefone é ESSENCIAL pro motoboy conseguir falar com o cliente na entrega —
  // nunca deixa adicionar pedido à corrida sem um telefone válido preenchido.
  const telValido = ehIfoodTel(telEfetivo) || !!(telEfetivo && telEfetivo.trim() && telEfetivo.trim().toLowerCase()!=="não informado" && telEfetivo.replace(/\D/g,"").length>=8);

  // ─── TAXA POR KM ──────────────────────────────────────────────────────────────
  // MESMA lógica do "Nova Entrega" — a taxa NUNCA é digitada manualmente, sempre
  // calculada pela distância real.
  const [distanciaKm, setDistanciaKm] = useState(null);
  const [calcKm, setCalcKm] = useState(false);
  const [taxaKm, setTaxaKm] = useState({e:0, m:0});
  const [erroCalculo, setErroCalculo] = useState(false);
  // Adicionado em 27/09/2026: avisa quando o Google não teve certeza do
  // endereço digitado (achou por aproximação, nome parecido) — sem travar
  // a entrega, só alertando pra conferir antes de confirmar.
  const [avisoEnderecoImpreciso, setAvisoEnderecoImpreciso] = useState(null);
  // Guarda qual caminho o cálculo usou (endereço completo, bairro oficial, etc) —
  // salvo junto com o pedido, pra dar pra investigar depois se algum valor parecer
  // estranho, sem precisar pedir print de mapa pro empresário de novo.
  const [metodoCalculoKm, setMetodoCalculoKm] = useState(null);

  // Mesma fórmula progressiva da tela de Nova Entrega (ver comentário
  // completo lá) — reformulada em 15/09/2026: fórmula sem teto, calibrada
  // no dado real (7,2km = R$20), sem mais exceção fixa por bairro.
  function calcularTaxaPorKm(km) {
    const PISO_MOTOBOY = 7.00;
    const MARGEM_ADMIN_PCT = 0.20;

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
    const rua = endEfetivo.rua;
    const num = endEfetivo.num;
    const bairro = endEfetivo.bairro;
    // Mesmo desvio da tela de Nova Entrega: se o estabelecimento usa o modelo por
    // BAIRRO, nem tenta calcular km — usa a tabela fixa (variável "taxa" abaixo).
    if (empresa.modeloPrecificacao === "bairro") {
      setDistanciaKm(null);
      setTaxaKm({e:0, m:0});
      setErroCalculo(false);
      setCalcKm(false);
      return;
    }
    if (!rua || !bairro) {
      setDistanciaKm(null);
      setTaxaKm({e:0, m:0});
      setErroCalculo(false);
      return;
    }
    let cancelado = false;
    setCalcKm(true);
    setErroCalculo(false);
    setAvisoEnderecoImpreciso(null);
    (async()=>{
      try {
        // CORRIGIDO em 27/09/2026: antes incluía o bairro digitado junto com a
        // rua nessa mesma string. Descoberta uma brecha real: quando o
        // bairro NÃO bate com onde a rua realmente fica (por engano ou de
        // propósito, pra pagar menos), o Google às vezes priorizava o
        // bairro na hora de achar o lugar, devolvendo a distância do bairro
        // errado — mais barata, sem avisar nada. Agora manda só rua +
        // número + cidade, sem bairro — a rua real decide o cálculo.
        const enderecoDestino = `${rua}, ${num||""}, Ilhabela, SP, Brasil`;
        // Origem do cálculo de km: o endereço "de taxas" (se o estabelecimento tiver
        // um separado do de retirada) ou, se não tiver, o endereço normal.
        const enderecoBaseTaxas = empresa.enderecoTaxas || empresa.endereco;
        const enderecoOrigem = enderecoBaseTaxas
          ? `${enderecoBaseTaxas}, Ilhabela, SP, Brasil`
          : `${empresa.bairro||""}, Ilhabela, SP, Brasil`;

        if (coordSalva) {
          const rc = await fetch("/api/calcular-distancia", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ origem: enderecoOrigem, destinoLatLng: coordSalva }),
          });
          const dc = await rc.json();
          if (!cancelado && dc.ok) {
            setDistanciaKm(dc.km.toFixed(1));
            setTaxaKm(calcularTaxaPorKm(dc.km));
            setMetodoCalculoKm("Google Maps — localização exata do cliente (mapa)");
            setAvisoEnderecoImpreciso(null);
            return;
          }
        }
        const resp = await fetch("/api/calcular-distancia", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ origem: enderecoOrigem, destino: enderecoDestino, destinoAlt: bairro ? `${rua}, ${num||""}, ${bairro}, Ilhabela, SP, Brasil` : undefined, bairro }),
        });
        const data = await resp.json();

        if (!cancelado && data.ok) {
          setDistanciaKm(data.km.toFixed(1));
          setTaxaKm(calcularTaxaPorKm(data.km));
          if (data.enderecoImpreciso) {
            // O Google não achou o endereço exato — "chutou" por nome
            // parecido. Não trava a entrega, só avisa pra conferir.
            setMetodoCalculoKm("Google Maps — ⚠️ endereço não bateu exatamente");
            setAvisoEnderecoImpreciso(data.enderecoEncontrado || null);
          } else {
            setMetodoCalculoKm(data.usouBairro ? "Google Maps — endereço com bairro (rua repetida em outro bairro)" : "Google Maps — endereço completo");
            setAvisoEnderecoImpreciso(null);
          }
          return;
        }

        if (!cancelado) {
          const enderecoDestinoBairro = `${bairro}, Ilhabela, SP, Brasil`;
          const resp2 = await fetch("/api/calcular-distancia", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ origem: enderecoOrigem, destino: enderecoDestinoBairro }),
          });
          const data2 = await resp2.json();
          if (!cancelado && data2.ok) {
            setDistanciaKm(data2.km.toFixed(1));
            setTaxaKm(calcularTaxaPorKm(data2.km));
            setMetodoCalculoKm("Google Maps — bairro (endereço específico não encontrado)");
          } else if (!cancelado) {
            setDistanciaKm(null);
            setErroCalculo(true);
            setMetodoCalculoKm(null);
          }
        }
      } catch(e) {
        console.log("Erro ao calcular distância via Google Maps:", e);
        if (!cancelado) { setDistanciaKm(null); setErroCalculo(true); setMetodoCalculoKm(null); }
      } finally {
        if (!cancelado) setCalcKm(false);
      }
    })();
    return () => { cancelado = true; };
  }, [endEfetivo.rua, endEfetivo.num, endEfetivo.bairro, coordSalva?.lat, coordSalva?.lng, empresa.endereco, empresa.bairro, empresa.modeloPrecificacao]);

  // Só bloqueia adicionar quando NÃO há preço nenhum disponível (nem por km, nem
  // pela reserva por bairro) — nunca adiciona um pedido com taxa R$0.
  const semPrecoDisponivel = empresa.modeloPrecificacao === "bairro"
    ? !(taxa && taxa.e>0)
    : erroCalculo && (!taxa || !(taxa.e>0));

  function detectarBairro(rua) {
    const l = rua.toLowerCase();
    for (const b of bairrosDisponiveis2) if (l.includes(b.toLowerCase())) return b;
    return null;
  }
  function handleRua(v) {
    setNovoEndereco(prev=>({...prev, rua:v}));
  }

  async function salvar() {
    if (enviandoRef.current) return;
    enviandoRef.current = true;
    setEnviando(true);
    try { await salvarInterno(); }
    finally { enviandoRef.current = false; setEnviando(false); }
  }

  async function salvarInterno() {
    if (!empresa?.id) {
      setErro("Ainda carregando seus dados — aguarde alguns segundos e tente novamente.");
      return;
    }
    if (calcKm) { setErro("Aguarde o cálculo da distância terminar antes de publicar."); return; }
    if (!clienteSel) {
      setErro("Selecione um cliente da lista de busca. Se ele ainda não está cadastrado, cadastre primeiro na aba \"Clientes\".");
      return;
    }
    if (!nomeEfetivo || !endEfetivo.rua || !endEfetivo.num) {
      setErro("Preencha o nome do cliente e o endereço completo."); return;
    }
    if (!bairroFinal) {
      setErro("Falta o bairro do cliente. O bairro é obrigatório porque é ele que mostra ao motoboy onde fica a rua. Edite o cliente na aba \"Clientes\" ou escolha \"endereço diferente\" e preencha o bairro.");
      return;
    }
    if (!telValido) {
      setErro("Preencha o telefone/WhatsApp do cliente — é essencial pro motoboy conseguir falar com ele na entrega.");
      return;
    }
    if (semPrecoDisponivel) {
      setErro("Não foi possível calcular nenhuma taxa pra esse endereço (nem por distância, nem por bairro). Corrija o endereço ou fale com o suporte antes de adicionar.");
      return;
    }
    if (telEfetivo && telEfetivo!==clienteSel.tel) {
      await supabase.from("clientes").update({ telefone: telEfetivo }).eq("id", clienteSel.id);
      setClientes(p=>p.map(c=>c.id===clienteSel.id?{...c,tel:telEfetivo}:c));
    }
    if (modoEndereco==="novo") {
      await supabase.from("clientes").update({
        rua: novoEndereco.rua, numero: novoEndereco.num, bairro: novoEndereco.bairro, referencia: novoEndereco.ref,
      }).eq("id", clienteSel.id);
      setClientes(p=>p.map(c=>c.id===clienteSel.id?{...c,rua:novoEndereco.rua,num:novoEndereco.num,bairro:novoEndereco.bairro,ref:novoEndereco.ref}:c));
    }
    await onSalvar({
      id:Date.now(),
      clienteNome:nomeEfetivo, clienteTel:telEfetivo,
      rua:endEfetivo.rua, num:endEfetivo.num,
      bairro:bairroFinal, ref:endEfetivo.ref,
      // A taxa é SEMPRE calculada pela distância real — nunca digitada na mão.
      // Se o cálculo por km falhar (endereço não localizado), cai pra reserva
      // por bairro como plano B, igual acontece na tela de Nova Entrega.
      pagamento, ...pisosTaxa(taxaKm?.e||taxa?.e||0, taxaKm?.m||taxa?.m||0), obs, semCodigo: semCodigo || ehIfoodTel(telEfetivo),
      distanciaKm: distanciaKm ? parseFloat(distanciaKm) : null,
      metodoCalculoKm: metodoCalculoKm,
      valorPedido: valorPedido ? parseFloat(valorPedido) : null,
      valorReceber: valorReceber ? parseFloat(valorReceber) : null,
      troco: (valorPedido && valorReceber && parseFloat(valorReceber)>parseFloat(valorPedido))
        ? parseFloat(valorReceber)-parseFloat(valorPedido) : null,
      status:"em_rota", criadoEm:Date.now(),
      motoboyId, motoboyNome, motoboyTel,
    });
  }

  return (
    <Overlay onClose={onFechar} maxW={520} borderColor="#3b82f6">
      <OvHeader titulo="➕ Adicionar Pedido à Corrida" sub={`${vagaNum}º pedido · Mesmo motoboy: ${motoboyNome}`} onClose={onFechar}/>

      {erro && <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px",marginBottom:12,color:"#f87171",fontSize:13}}>{erro}</div>}

      <div style={{background:"#1a2f4a",border:"1px solid #3b82f6",borderRadius:8,padding:"10px 14px",marginBottom:14}}>
        <div style={{color:"#60a5fa",fontSize:12,fontWeight:700}}>🏍️ Esse pedido vai com {motoboyNome} — sem precisar chamar outro motoboy.</div>
      </div>

      {/* Cliente */}
      <Card style={{marginBottom:14}}>
        <STitle>👤 Cliente</STitle>
        <input value={buscaCliente}
          onChange={e=>{setBuscaCliente(e.target.value);setClienteSel(null);}}
          placeholder="Buscar por nome ou telefone..."
          style={{background:"#0f172a",border:`1px solid ${clienteSel?"#34d399":"#374151"}`,borderRadius:8,color:"#f9fafb",padding:"9px 12px",width:"100%",fontSize:14,outline:"none",boxSizing:"border-box"}}/>

        {resultados.length>0 && !clienteSel && (
          <div style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,marginTop:6,overflow:"hidden",maxHeight:180,overflowY:"auto"}}>
            {resultados.map(c=>(
              <div key={c.id} onClick={()=>{setClienteSel(c);setBuscaCliente(c.nome);setModoEndereco("salvo");}}
                style={{padding:"10px 14px",cursor:"pointer",borderBottom:"1px solid #1f2937"}}
                onMouseOver={e=>e.currentTarget.style.background="#1f2937"}
                onMouseOut={e=>e.currentTarget.style.background="transparent"}>
                <div style={{color:"#f9fafb",fontWeight:600,fontSize:13}}>{c.nome}</div>
                <div style={{color:"#6b7280",fontSize:11}}>{ehIfoodTel(c.tel)?"📦 iFood":"📞 "+c.tel} · 📍 {c.rua}, {c.num} — {c.bairro}</div>
              </div>
            ))}
          </div>
        )}

        {buscaCliente.length>=2 && resultados.length===0 && !clienteSel && (
          <div style={{background:"#1a2035",borderRadius:8,padding:"9px 14px",marginTop:6}}>
            <div style={{color:"#9ca3af",fontSize:12}}>Cliente não encontrado. Cadastre ele primeiro na aba "👤 Clientes", depois volte aqui pra buscar de novo.</div>
          </div>
        )}

        {clienteSel && (
          <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:10,padding:"12px 16px",marginTop:10}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
              <div>
                <div style={{color:"#34d399",fontWeight:700,fontSize:14}}>✅ {clienteSel.nome}</div>
                <div style={{color:"#6b7280",fontSize:12,marginTop:1}}>📞 {clienteSel.tel}</div>
              </div>
              <button onClick={()=>{setClienteSel(null);setBuscaCliente("");}}
                style={{background:"none",border:"none",color:"#6b7280",cursor:"pointer",fontSize:20,lineHeight:1}}>×</button>
            </div>
            {/* Aviso se o cliente salvo não tem telefone válido cadastrado */}
            {!telValido && (
              <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"9px 12px",marginTop:10}}>
                <div style={{color:"#f87171",fontSize:12,fontWeight:700,marginBottom:6}}>⚠️ Este cliente não tem telefone cadastrado — o motoboy precisa disso pra entregar</div>
                <input value={clienteTel} onChange={e=>setClienteTel(e.target.value)} placeholder="(12) 99999-0000"
                  style={{background:"#0f172a",border:"1px solid #ef4444",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
              </div>
            )}
            <div style={{background:"#111827",borderRadius:8,padding:"9px 12px",marginTop:10}}>
              <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,marginBottom:4}}>📍 Endereço cadastrado:</div>
              <div style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{clienteSel.rua}, {clienteSel.num} — {clienteSel.bairro}</div>
              {clienteSel.ref && <div style={{color:"#fbbf24",fontSize:11,marginTop:2}}>📌 {clienteSel.ref}</div>}
            </div>
            <div style={{display:"flex",gap:8,marginTop:10}}>
              <button onClick={()=>setModoEndereco("salvo")} style={{flex:1,padding:"9px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,background:modoEndereco==="salvo"?"#0d3d2e":"#0f172a",border:modoEndereco==="salvo"?"2px solid #34d399":"2px solid #1f2937",color:modoEndereco==="salvo"?"#34d399":"#6b7280"}}>
                ✅ Mesmo endereço
              </button>
              <button onClick={()=>setModoEndereco("novo")} style={{flex:1,padding:"9px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,background:modoEndereco==="novo"?"#1a2f4a":"#0f172a",border:modoEndereco==="novo"?"2px solid #60a5fa":"2px solid #1f2937",color:modoEndereco==="novo"?"#60a5fa":"#6b7280"}}>
                📍 Endereço diferente
              </button>
            </div>
          </div>
        )}
      </Card>

      {/* Endereço — só aparece se o cliente selecionado escolher "endereço diferente".
          Sem cadastro de cliente novo aqui — isso agora é só na aba Clientes. */}
      {clienteSel && modoEndereco==="novo" && buscaCliente.length>=2 && (
        <Card style={{marginBottom:14}}>
          <STitle>📍 Endereço de Entrega</STitle>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:3}}><Inp label="Rua / Avenida *" value={novoEndereco.rua} onChange={handleRua} placeholder="Ex: Rua das Flores"/></div>
            <div style={{flex:1}}><Inp label="Número *" value={novoEndereco.num} onChange={v=>setNovoEndereco(p=>({...p,num:v}))} placeholder="123"/></div>
          </div>
          {empresa.modeloPrecificacao === "bairro" ? (
            <SelInput label="Bairro *" value={novoEndereco.bairro} onChange={v=>setNovoEndereco(p=>({...p,bairro:v}))}>
              <option value="">Escolha o bairro...</option>
              {bairrosDisponiveis2.map(b=><option key={b} value={b}>{b}</option>)}
            </SelInput>
          ) : (
            <Inp label="Bairro *" value={novoEndereco.bairro} onChange={v=>setNovoEndereco(p=>({...p,bairro:v}))} placeholder="Ex: Engenho d'Água, Perequê, Vila..." hint="Obrigatório — é o bairro que o motoboy vai ver"/>
          )}
          {novoEndereco.rua && novoEndereco.num && (
            <div style={{background:"#0f172a",borderRadius:8,padding:"10px 14px",marginTop:4}}>
              <div style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{novoEndereco.rua}, {novoEndereco.num} — {bairroFinal}</div>
              {novoEndereco.ref && <div style={{color:"#fbbf24",fontSize:11,marginTop:2}}>📌 {novoEndereco.ref}</div>}
            </div>
          )}
        </Card>
      )}

      {/* Taxa — por km (padrão) ou por bairro, dependendo da configuração do estabelecimento */}
      {taxa && clienteSel && (
        <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:10,padding:"14px 18px",marginBottom:14}}>
          {empresa.modeloPrecificacao === "bairro" ? (
            <div>
              <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>💰 Taxa de entrega — {bairroFinal}</div>
              {taxa.e>0 ? (
                <div style={{color:"#34d399",fontWeight:900,fontSize:28}}>R${taxa.e}</div>
              ) : (
                <div style={{color:"#f87171",fontSize:13}}>⚠️ Esse bairro não tem taxa cadastrada. Fale com o suporte antes de adicionar.</div>
              )}
            </div>
          ) : (
          <div>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>
            💰 Taxa de entrega{distanciaKm ? ` — ${distanciaKm}km` : ""}
          </div>
          {calcKm && (
            <div style={{color:"#fbbf24",fontSize:13}}>⏳ Calculando distância...</div>
          )}
          {!calcKm && distanciaKm && taxaKm.e > 0 && (
            <div style={{color:"#34d399",fontWeight:900,fontSize:28}}>R${taxaKm.e.toFixed(2)}</div>
          )}
          {!calcKm && avisoEnderecoImpreciso && (
            <div style={{background:"#3d2a00",border:"1px solid #f59e0b",borderRadius:8,padding:"10px 14px",marginTop:10}}>
              <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>⚠️ Confere o endereço do cliente</div>
              <div style={{color:"#d1d5db",fontSize:12,marginTop:3}}>
                O Google não achou esse endereço com certeza — ele calculou usando "<strong>{avisoEnderecoImpreciso}</strong>", que pode não ser exatamente o lugar certo. Se não bater, corrija a rua/bairro antes de confirmar.
              </div>
            </div>
          )}
          {!calcKm && !distanciaKm && erroCalculo && (
            <div>
              <div style={{color:"#f87171",fontSize:13,marginBottom:10}}>
                ⚠️ Não conseguimos calcular a distância automaticamente pra esse endereço. Confira se a rua e o bairro estão certos.
              </div>
              {taxa && taxa.e>0 ? (
                <div style={{background:"#3d2a00",border:"1px solid #fbbf24",borderRadius:8,padding:"10px 14px"}}>
                  <div style={{color:"#fbbf24",fontSize:12,fontWeight:700,marginBottom:4}}>💡 Se adicionar assim mesmo, vamos usar o valor de reserva (por bairro):</div>
                  <div style={{color:"#fbbf24",fontWeight:900,fontSize:22}}>R${taxa.e}</div>
                </div>
              ) : (
                <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px"}}>
                  <div style={{color:"#f87171",fontSize:12,fontWeight:700}}>❌ Esse bairro também não tem taxa de reserva. Corrija o endereço antes de adicionar.</div>
                </div>
              )}
            </div>
          )}
          {!calcKm && !distanciaKm && !erroCalculo && (
            <div style={{color:"#9ca3af",fontSize:13}}>Preencha o endereço do cliente para calcular a taxa automaticamente.</div>
          )}
          </div>
          )}
        </div>
      )}

      {/* Pagamento */}
      {clienteSel && (
        <Card style={{marginBottom:14}}>
          <STitle>💳 Forma de Pagamento</STitle>
          <div style={{display:"flex",gap:8,marginBottom:10}}>
            {Object.entries(PG).map(([k,p])=>(
              <button key={k} onClick={()=>{setPagamento(k);setValorPedido("");setValorReceber("");}} style={{flex:1,padding:"12px 6px",borderRadius:10,cursor:"pointer",fontWeight:700,fontSize:13,background:pagamento===k?"#1e293b":"#0f172a",border:pagamento===k?`2px solid ${p.cor}`:"2px solid #1f2937",color:pagamento===k?p.cor:"#6b7280"}}>
                {p.icon}<br/>{p.label}
              </button>
            ))}
          </div>

          {pagamento==="dinheiro" && (
            <div style={{background:"#3d2a00",border:"1px solid #fbbf24",borderRadius:8,padding:"12px 14px",marginBottom:8}}>
              <div style={{color:"#fbbf24",fontWeight:700,fontSize:13,marginBottom:10}}>💵 Motoboy cobrará na entrega e retornará com o dinheiro</div>
              <div style={{display:"flex",gap:8}}>
                <div style={{flex:1}}>
                  <div style={{color:"#fbbf24",fontSize:11,fontWeight:700,marginBottom:4}}>Valor do pedido (R$)</div>
                  <input type="number" value={valorPedido} onChange={e=>setValorPedido(e.target.value)} placeholder="Ex: 15,00"
                    style={{background:"#0f172a",border:"1px solid #fbbf24",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
                </div>
                <div style={{flex:1}}>
                  <div style={{color:"#fbbf24",fontSize:11,fontWeight:700,marginBottom:4}}>Cliente vai pagar com (R$)</div>
                  <input type="number" value={valorReceber} onChange={e=>setValorReceber(e.target.value)} placeholder="Ex: 20,00 (se tiver troco)"
                    style={{background:"#0f172a",border:"1px solid #fbbf24",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
                </div>
              </div>
              {valorPedido && valorReceber && parseFloat(valorReceber)>parseFloat(valorPedido) && (
                <div style={{marginTop:8,background:"#4a2800",borderRadius:6,padding:"6px 10px"}}>
                  <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>
                    🪙 Troco: R${(parseFloat(valorReceber)-parseFloat(valorPedido)).toFixed(2)} — motoboy deve ter esse troco
                  </div>
                </div>
              )}
              {valorPedido && (!valorReceber || parseFloat(valorReceber)===parseFloat(valorPedido)) && (
                <div style={{marginTop:8,background:"#4a2800",borderRadius:6,padding:"6px 10px"}}>
                  <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>💵 Sem troco — cliente paga exato R${parseFloat(valorPedido).toFixed(2)}</div>
                </div>
              )}
            </div>
          )}

          {pagamento==="cartao" && (
            <div style={{background:"#1a2f4a",border:"1px solid #60a5fa",borderRadius:8,padding:"12px 14px",marginBottom:8}}>
              <div style={{color:"#60a5fa",fontWeight:700,fontSize:13,marginBottom:10}}>💳 Disponibilize a maquininha para o motoboy</div>
              <div>
                <div style={{color:"#60a5fa",fontSize:11,fontWeight:700,marginBottom:4}}>Valor do pedido (R$)</div>
                <input type="number" value={valorPedido} onChange={e=>setValorPedido(e.target.value)} placeholder="Ex: 15,00"
                  style={{background:"#0f172a",border:"1px solid #60a5fa",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
              </div>
            </div>
          )}

          {pagamento==="pix" && (
            <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:8,padding:"10px 14px",marginBottom:8}}>
              <div style={{color:"#34d399",fontWeight:700,fontSize:13}}>💠 Pix já foi pago — motoboy só entrega, sem cobrar nada</div>
            </div>
          )}
        </Card>
      )}

      {clienteSel && (<>
        <Inp label="Observações (opcional)" value={obs} onChange={setObs} placeholder="Ex: deixar na portaria, ligar ao chegar..."/>
        {/* Código de confirmação (04/11/2026): o motoboy pede ao cliente os 4 últimos dígitos do WhatsApp dele. Pedido de iFood/app não tem o número real do cliente, então marca aqui e sai sem código. */}
        <label style={{display:"flex",alignItems:"flex-start",gap:8,background:"#0f172a",border:"1px solid #1f2937",borderRadius:8,padding:"9px 12px",marginTop:8,cursor:"pointer"}}>
          <input type="checkbox" checked={semCodigo || ehIfoodTel(telEfetivo)} disabled={ehIfoodTel(telEfetivo)} onChange={e=>setSemCodigo(e.target.checked)} style={{marginTop:2}}/>
          <span style={{color:"#d1d5db",fontSize:12,lineHeight:1.4}}>
            <b>Pedido de iFood / app (cliente sem WhatsApp)</b><br/>
            <span style={{color:"#9ca3af"}}>Marque só se o número acima NÃO é o do cliente. Se for o WhatsApp real, deixe desmarcado: o motoboy vai pedir ao cliente os 4 últimos dígitos dele como código de entrega.</span>
          </span>
        </label>
      </>)}

      <Btn onClick={salvar} full disabled={enviando || !clienteSel || !empresa?.id || !telValido || semPrecoDisponivel || calcKm}>
        {enviando ? "Adicionando..." : "➕ Adicionar à Corrida"}
      </Btn>
    </Overlay>
  );
}

// ─── PEDIDOS EM ANDAMENTO ─────────────────────────────────────────────────────
function PedidosAtivos({ pedidos, setPedidos, clientes, setClientes, empresa, onRecarregar, limiteAtingido, onRepublicar }) {
  const [tick, setTick] = useState(0);
  const [modalMapa, setModalMapa] = useState(null);
  const adicionandoRef = useRef(false);
  const [modalAddCorrida, setModalAddCorrida] = useState(null); // {corridaId, motoboyNome, motoboyTel, vagaNum}
  const [modalEditar, setModalEditar] = useState(null); // pedido sendo editado
  const coresMotoboyRef = useRef({}); // motoboyId -> índice da cor na paleta

  // Link de rastreio público + mensagem pronta pro empresário enviar ao cliente
  function linkRastreio(p) {
    const params = new URLSearchParams({
      pedido: p.id || "",
      cliente: p.clienteNome || "",
      empresa: (empresa && empresa.nome) || EMPRESA.nome || "",
      empresaTel: (empresa && empresa.tel) || EMPRESA.tel || "",
      motoboy: p.motoboyNome || "",
      bairro: p.bairro || "",
      rua: p.rua || "",
      num: p.num || "",
      ref: p.ref || "",
    });
    return `${window.location.origin}/rastreio?${params.toString()}`;
  }
  function abrirWhatsCliente(p) {
    const link = linkRastreio(p);
    const nomeEmp = (empresa && empresa.nome) || EMPRESA.nome;
    const msg = `${p.clienteNome}, seu pedido está a caminho! 🛵\n\nSeu pedido — *${nomeEmp}* — já saiu para entrega!\n\n📍 Acompanhe em tempo real:\n${link}`;
    const tel = (p.clienteTel || "").replace(/\D/g,"");
    window.open(`https://wa.me/55${tel}?text=${encodeURIComponent(msg)}`, "_blank");
  }

  useEffect(()=>{
    const t = setInterval(()=>setTick(x=>x+1), 1000);
    return ()=>clearInterval(t);
  },[]);

  async function cancelar(id) {
    await supabase.from("pedidos").update({
      status: "cancelado",
      motivo_cancelamento: "Cancelado pelo empresário",
      cancelado_em: new Date().toISOString(),
    }).eq("id", id);
    await onRecarregar();
  }

  // Salva edições feitas num pedido já publicado (mesmo depois do motoboy aceitar).
  // Permite corrigir dados errados sem precisar cancelar e recriar o pedido do zero.
  async function salvarEdicaoPedido(pedidoId, dados) {
    // A taxa da entrega em si (cliente e motoboy) NUNCA é tocada aqui de propósito — o empresário não
    // pode editar nem ver o valor do motoboy depois que o pedido já foi publicado.
    // Única exceção (04/11/2026): a taxa de RETORNO (R$5) acompanha a forma de pagamento.
    // Trocou de cartão/dinheiro pra Pix: tira o retorno. Trocou de Pix pra cartão/dinheiro:
    // põe o retorno (uma vez só por corrida). Vai 100% pro motoboy, igual na criação.
    let ajusteRetorno = {};
    try {
      const { data: row } = await supabase.from("pedidos")
        .select("forma_pagamento, taxa, taxa_motoboy, taxa_empresario, taxa_retorno, corrida_id, cancelamento_cobrado")
        .eq("id", pedidoId).maybeSingle();
      if (row && !row.cancelamento_cobrado && row.forma_pagamento !== dados.pagamento) {
        const rAtual = Number(row.taxa_retorno) || 0;
        const novoTem = dados.pagamento === "cartao" || dados.pagamento === "dinheiro";
        const baseEmp = Number(row.taxa_empresario) || Number(row.taxa) || 0;
        if (rAtual > 0 && !novoTem) {
          ajusteRetorno = {
            taxa: Math.max(0, (Number(row.taxa)||0) - rAtual),
            taxa_empresario: Math.max(0, baseEmp - rAtual),
            taxa_motoboy: Math.max(0, (Number(row.taxa_motoboy)||0) - rAtual),
            taxa_retorno: 0,
          };
        } else if (rAtual === 0 && novoTem) {
          let jaCobrado = false;
          if (row.corrida_id) {
            const { data: irmaos } = await supabase.from("pedidos")
              .select("id, taxa_retorno, status").eq("corrida_id", row.corrida_id).neq("id", pedidoId);
            jaCobrado = (irmaos || []).some(x => x.status !== "cancelado" && Number(x.taxa_retorno) > 0);
          }
          if (!jaCobrado) {
            const cfgAgora = await buscarCfgTaxas();
            const v = valorRetorno(cfgAgora, dados.pagamento);
            if (v > 0) {
              ajusteRetorno = {
                taxa: (Number(row.taxa)||0) + v,
                taxa_empresario: baseEmp + v,
                taxa_motoboy: (Number(row.taxa_motoboy)||0) + v,
                taxa_retorno: v,
              };
            }
          }
        }
      }
    } catch (e) { console.error("Erro ao ajustar taxa de retorno na edição (segue sem ajustar):", e); }
    // Prova de cobrança (04/11/2026): guarda cada alteração de valor/forma de pagamento
    let edicoesNovas = null;
    try {
      const { data: antes } = await supabase.from("pedidos")
        .select("valor_pedido, valor_receber, forma_pagamento, edicoes")
        .eq("id", pedidoId).maybeSingle();
      if (antes && ((Number(antes.valor_pedido)||0) !== (Number(dados.valorPedido)||0)
        || antes.forma_pagamento !== dados.pagamento)) {
        edicoesNovas = [...(Array.isArray(antes.edicoes) ? antes.edicoes : []), {
          em: new Date().toISOString(),
          de: { valor_pedido: antes.valor_pedido, valor_receber: antes.valor_receber, forma_pagamento: antes.forma_pagamento },
          para: { valor_pedido: dados.valorPedido, valor_receber: dados.valorReceber, forma_pagamento: dados.pagamento },
        }];
      }
    } catch (e) { console.error("Erro ao registrar edição (segue sem registrar):", e); }
    const { error } = await supabase.from("pedidos").update({
      ...ajusteRetorno,
      ...(edicoesNovas ? { edicoes: edicoesNovas } : {}),
      cliente_telefone: dados.clienteTel,
      rua: dados.rua,
      numero: dados.num,
      bairro: dados.bairro,
      referencia: dados.ref,
      observacao: dados.obs,
      forma_pagamento: dados.pagamento,
      valor_pedido: dados.valorPedido,
      valor_receber: dados.valorReceber,
      valor_troco: dados.troco,
    }).eq("id", pedidoId);
    if (error) {
      alert("❌ Erro ao salvar edição: " + error.message);
      return false;
    }
    await onRecarregar();
    setModalEditar(null);
    return true;
  }

  async function adicionarPedidoCorrida(novoPedido) {
    // Segunda trava (31/10/2026): mesmo que a janela chame duas vezes, só uma passa.
    if (adicionandoRef.current) return;
    adicionandoRef.current = true;
    try {
      await adicionarPedidoCorridaInterno(novoPedido);
    } finally {
      adicionandoRef.current = false;
    }
  }

  async function adicionarPedidoCorridaInterno(novoPedido) {
    // Trava de segurança extra — igual a do publicarPedido — pra nunca deixar
    // passar um pedido a mais depois que o limite mensal já bateu, mesmo que o
    // modal tenha ficado aberto de antes do bloqueio aparecer.
    if (limiteAtingido) {
      alert(`🔒 Limite de ${LIMITE_ENTREGAS_MES} entregas do mês atingido. Vá na aba "Nova Entrega" pra ver como regularizar antes de adicionar mais pedidos.`);
      setModalAddCorrida(null);
      return;
    }
    // Adicionado em 27/09/2026: o pedido adicionado entra direto como
    // "aceito", mas antes não gravava o horário do aceite — sem ele, o
    // cronômetro do prazo de chegada não aparecia nesse pedido (só no que o
    // motoboy tinha aceitado). Como o motoboy já está a caminho do
    // estabelecimento desde que aceitou a corrida, o prazo de chegada dele
    // conta a partir desse aceite ORIGINAL — herda o horário do pedido mais
    // antigo da mesma corrida em vez de zerar o relógio agora.
    // Proteção adicionada em 14/10/2026: se o pedido em andamento ficou SEM
    // corrida registrada no banco (corrida_id vazio), a tela usava o id do
    // próprio pedido como se fosse a corrida, e o banco recusava o novo pedido
    // (erro "pedidos_corrida_id_fkey"). Agora confere se a corrida existe de
    // verdade; se não existir, cria uma e liga os pedidos em andamento desse
    // motoboy a ela antes de adicionar.
    let corridaIdReal = novoPedido.corridaId;
    const { data: corridaExiste } = await supabase
      .from("corridas")
      .select("id")
      .eq("id", corridaIdReal)
      .maybeSingle();
    if (!corridaExiste) {
      const { data: corridaNova, error: erroCorridaNova } = await supabase
        .from("corridas")
        .insert({ motoboy_id: novoPedido.motoboyId, status: "ativa" })
        .select()
        .single();
      if (erroCorridaNova || !corridaNova) {
        console.error("Erro ao criar a corrida que faltava:", erroCorridaNova);
        alert("❌ Não foi possível adicionar o pedido a esta corrida." + (erroCorridaNova?.message ? "\n\n" + erroCorridaNova.message : " Tente de novo."));
        return;
      }
      corridaIdReal = corridaNova.id;
      await supabase
        .from("pedidos")
        .update({ corrida_id: corridaIdReal })
        .eq("empresario_id", empresa.id)
        .eq("motoboy_id", novoPedido.motoboyId)
        .in("status", ["aceito", "saiu_estabelecimento"])
        .is("corrida_id", null);
    }

    let aceitoEmDaCorrida = new Date().toISOString();
    const { data: pedidoAnteriorDaCorrida } = await supabase
      .from("pedidos")
      .select("aceito_em")
      .eq("corrida_id", corridaIdReal)
      .not("aceito_em", "is", null)
      .order("aceito_em", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (pedidoAnteriorDaCorrida?.aceito_em) aceitoEmDaCorrida = pedidoAnteriorDaCorrida.aceito_em;
    // Se o motoboy já avisou que chegou nesta loja ("Cheguei na loja"), o pedido
    // adicionado herda esse horário — ele já está lá, não precisa clicar de novo.
    const { data: pedidoJaChegou } = await supabase
      .from("pedidos")
      .select("chegou_loja_em, chegou_loja_lat, chegou_loja_lng")
      .eq("corrida_id", corridaIdReal)
      .eq("empresario_id", empresa.id)
      .not("chegou_loja_em", "is", null)
      .order("chegou_loja_em", { ascending: true })
      .limit(1)
      .maybeSingle();

    // Retorno (04/11/2026): se este pedido é cartão/dinheiro e a corrida ainda não
    // pagou o retorno (porque o pedido que abriu a chamada era Pix, por exemplo),
    // cobra agora, uma vez só. Deslocamento nunca soma aqui: já foi cobrado na abertura.
    let retornoAdicional = 0;
    {
      const cfgAgora = await buscarCfgTaxas();
      const tRetorno = valorRetorno(cfgAgora, novoPedido.pagamento);
      if (tRetorno > 0) {
        const { data: jaCobrou } = await supabase
          .from("pedidos").select("id")
          .eq("corrida_id", corridaIdReal).gt("taxa_retorno", 0).limit(1);
        if (!jaCobrou || jaCobrou.length === 0) retornoAdicional = tRetorno;
      }
    }

    const { data: pedidoDB, error: erroAdicionar } = await supabase.from("pedidos").insert({
      empresario_id: empresa.id,
      motoboy_id: novoPedido.motoboyId,
      corrida_id: corridaIdReal,
      cliente_nome: novoPedido.clienteNome,
      cliente_telefone: novoPedido.clienteTel,
      sem_codigo_entrega: !!novoPedido.semCodigo,
      rua: novoPedido.rua,
      numero: novoPedido.num,
      bairro: novoPedido.bairro,
      referencia: novoPedido.ref,
      observacao: novoPedido.obs,
      forma_pagamento: novoPedido.pagamento,
      taxa: (Number(novoPedido.taxa) || 0) + retornoAdicional,
      taxa_motoboy: (Number(novoPedido.taxaMotoboy) || 0) + retornoAdicional,
      taxa_empresario: (Number(novoPedido.taxa) || 0) + retornoAdicional,
      ...(retornoAdicional > 0 ? { taxa_retorno: retornoAdicional } : {}),
      valor_pedido: novoPedido.valorPedido,
      valor_receber: novoPedido.valorReceber,
      valor_troco: novoPedido.troco,
      distancia_km: novoPedido.distanciaKm,
      metodo_calculo_km: novoPedido.metodoCalculoKm,
      status: "aceito", // já entra direto na corrida do motoboy, sem precisar aceitar de novo
      aceito_em: aceitoEmDaCorrida,
      ...(pedidoJaChegou?.chegou_loja_em ? {
        chegou_loja_em: pedidoJaChegou.chegou_loja_em,
        chegou_loja_lat: pedidoJaChegou.chegou_loja_lat,
        chegou_loja_lng: pedidoJaChegou.chegou_loja_lng,
      } : {}),
    }).select().single();

    // Antes, se o banco recusasse o pedido (qualquer motivo), a tela fechava
    // como se tivesse dado certo e o pedido simplesmente não existia. Agora
    // avisa e mantém a janela aberta pra tentar de novo.
    if (erroAdicionar || !pedidoDB) {
      console.error("Erro ao adicionar pedido à corrida:", erroAdicionar);
      if (erroPlataformaFechada(erroAdicionar)) {
        alert("⏸️ " + erroPlataformaFechada(erroAdicionar));
        return;
      }
      if (erroCreditoInsuficiente(erroAdicionar)) {
        alert(MSG_CREDITO_INSUFICIENTE);
        return;
      }
      if (erroAdicionar?.code === "23505") {
        alert("⚠️ Esse pedido já foi publicado e está em andamento.\n\nÉ o mesmo cliente, endereço, forma de pagamento e valor de um pedido que ainda não foi entregue. Confira em Pedidos Ativos.");
        return;
      }
      alert("❌ Não foi possível adicionar o pedido a esta corrida." + (erroAdicionar?.message ? "\n\n" + erroAdicionar.message : " Tente de novo."));
      return;
    }

    await onRecarregar();
    setModalAddCorrida(null);
  }

  const ativos = pedidos.filter(p=>p.status==="aguardando"||p.status==="em_rota");
  const recentes = pedidos.filter(p=>p.status==="entregue"||p.status==="cancelado").slice(0,3);

  const aguardando = ativos.filter(p=>p.status==="aguardando");
  const emRotaPedidos = ativos.filter(p=>p.status==="em_rota");

  // Agrupa pedidos em rota pela corrida (mesmo motoboy/mesma saída).
  // Ajustado em 20/09/2026: inclui também os já "entregue" que pertencem à
  // MESMA corrida de um pedido ainda ativo — assim o card da corrida
  // continua na tela até todos terminarem, mas já mostra "Finalizado" nos
  // que a pessoa concluiu, dando pro estabelecimento confiança de mandar
  // mais uma entrega pro mesmo motoboy antes dele voltar pra base.
  const corridaIdsComAtivo = new Set(emRotaPedidos.map(p=>p.corridaId).filter(Boolean));
  const entreguesDaMesmaCorrida = pedidos.filter(p=>p.status==="entregue" && p.corridaId && corridaIdsComAtivo.has(p.corridaId));
  const corridasMap = {};
  [...emRotaPedidos, ...entreguesDaMesmaCorrida].forEach(p=>{
    const cid = p.corridaId || p.id;
    if (!corridasMap[cid]) corridasMap[cid] = [];
    corridasMap[cid].push(p);
  });
  const corridas = Object.entries(corridasMap).map(([corridaId, lista])=>({
    corridaId,
    pedidos: lista.slice().sort((a,b)=>a.criadoEm-b.criadoEm),
  }));

  // Adicionado em 28/09/2026 a pedido do Alessandro: cada motoboy em rota ganha
  // uma cor própria, a MESMA em toda a tela, pro empresário bater o olho e saber
  // de qual motoboy é cada entrega (no dia de correria, com vários motoboys e
  // várias entregas, ele se perdia procurando o cliente). A cor fica guardada
  // enquanto o motoboy tem corrida ativa — não troca no meio do turno quando
  // outra corrida termina — e dois motoboys ao mesmo tempo nunca dividem a
  // mesma cor enquanto houver cor livre.
  const PALETA_MOTOBOYS = [
    { cor:"#34d399", fundo:"#0d3d2e" }, // verde
    { cor:"#60a5fa", fundo:"#12305a" }, // azul
    { cor:"#fb923c", fundo:"#4a2410" }, // laranja
    { cor:"#c084fc", fundo:"#3a1f5c" }, // roxo
    { cor:"#f472b6", fundo:"#521a3a" }, // rosa
    { cor:"#facc15", fundo:"#463a08" }, // amarelo
  ];
  const idsMotoboysEmRota = [...new Set(corridas.map(cr => cr.pedidos[0]?.motoboyId).filter(Boolean))];
  Object.keys(coresMotoboyRef.current).forEach(id => {
    if (!idsMotoboysEmRota.includes(id)) delete coresMotoboyRef.current[id];
  });
  idsMotoboysEmRota.forEach(id => {
    if (coresMotoboyRef.current[id] === undefined) {
      const usadas = Object.values(coresMotoboyRef.current);
      let idx = PALETA_MOTOBOYS.findIndex((_, k) => !usadas.includes(k));
      if (idx === -1) idx = idsMotoboysEmRota.indexOf(id) % PALETA_MOTOBOYS.length;
      coresMotoboyRef.current[id] = idx;
    }
  });
  const estiloMotoboy = (motoboyId) => PALETA_MOTOBOYS[coresMotoboyRef.current[motoboyId] ?? 0];
  // Nome curto do motoboy pra destacar na tela: só o primeiro nome — mas se dois
  // motoboys em rota tiverem o mesmo primeiro nome (ex: dois "Rafael"), acrescenta
  // a inicial do sobrenome nos dois ("RAFAEL S." e "RAFAEL G.") pra não confundir.
  const nomeCurtoDe = (nomeCompleto) => {
    const partes = (nomeCompleto || "Motoboy").trim().split(/\s+/);
    const primeiroNome = partes[0];
    const repetido = corridas.some(cr => {
      const outro = cr.pedidos[0]?.motoboyNome;
      return outro && outro !== nomeCompleto && outro.trim().split(/\s+/)[0].toLowerCase() === primeiroNome.toLowerCase();
    });
    return repetido && partes[1] ? `${primeiroNome} ${partes[1][0].toUpperCase()}.` : primeiroNome;
  };

  function formatTempo(ms) {
    const s = Math.floor(ms/1000);
    const m = Math.floor(s/60), r = s%60;
    return m>0?`${m}m ${r}s`:`${r}s`;
  }

  if (ativos.length===0) {
    return (
      <Card style={{textAlign:"center",padding:40}}>
        <div style={{fontSize:48,marginBottom:12}}>🏍️</div>
        <div style={{color:"#6b7280",fontSize:15}}>Nenhum pedido ativo no momento</div>
        <div style={{color:"#4b5563",fontSize:13,marginTop:6}}>Vá em "Nova Entrega" para solicitar um motoboy</div>
      </Card>
    );
  }

  return (
    <div>
      <div style={{color:"#34d399",fontWeight:800,fontSize:20,marginBottom:14}}>🚦 Pedidos em Andamento</div>

      {/* Pedidos aguardando motoboy aceitar */}
      {aguardando.map(p=>{
        const decorrido = Date.now()-p.criadoEm;
        const pg = PG[p.pagamento]||{icon:"•",cor:"#9ca3af",label:p.pagamento};

        return (
          <Card key={p.id} style={{marginBottom:14,border:"1px solid #fbbf24"}}>
            {/* Status */}
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:12,flexWrap:"wrap",gap:8}}>
              <div>
                <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
                  <span style={{background:"#3d2a00",color:"#fbbf24",padding:"3px 12px",borderRadius:20,fontSize:13,fontWeight:700}}>⏳ Aguardando motoboy...</span>
                </div>
                <div style={{color:"#f9fafb",fontWeight:700,fontSize:16}}>{p.clienteNome}</div>
                <div style={{color:"#6b7280",fontSize:12}}>📞 {p.clienteTel||"—"} · {formatTempo(decorrido)} atrás</div>
              </div>
              <div style={{textAlign:"right"}}>
                <div style={{color:"#6b7280",fontSize:11}}>Taxa de entrega</div>
                <div style={{color:"#34d399",fontWeight:900,fontSize:24}}>R${p.taxa}</div>
                {abrirTaxa(p) && <div style={{color:"#93c5fd",fontSize:11,marginTop:2}}>{abrirTaxa(p)}</div>}
                <div style={{marginTop:4}}><Tag label={`${pg.icon} ${pg.label}`} cor={pg.cor}/></div>
              </div>
            </div>

            {/* 12/11/2026: motoboy saiu da corrida e o pedido voltou pra fila */}
            {p.ultimoCancelamentoMotoboy && p.ultimoCancelamentoEm && (
              <div style={{background:"#3b1d1d",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px",marginBottom:12}}>
                <div style={{color:"#fca5a5",fontSize:13,fontWeight:800}}>
                  ⚠️ {p.ultimoCancelamentoMotoboy} saiu da sua corrida às {new Date(p.ultimoCancelamentoEm).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}
                </div>
                <div style={{color:"#d1d5db",fontSize:12,marginTop:3}}>
                  Motivo: {p.ultimoCancelamentoMotivo || "não informado"}. Já estamos chamando outros motoboys para o seu pedido. O valor da entrega continua o mesmo.
                </div>
              </div>
            )}

            {/* Endereço */}
            <div style={{background:"#0f172a",borderRadius:8,padding:"10px 14px",marginBottom:12}}>
              <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,marginBottom:4}}>📍 ENDEREÇO DE ENTREGA</div>
              <div style={{color:"#f9fafb",fontSize:14,fontWeight:600}}>{p.rua}, {p.num} — {p.bairro}</div>
              {p.ref && <div style={{color:"#fbbf24",fontSize:12,marginTop:3}}>📌 Ref: {p.ref}</div>}
              {p.obs && <div style={{color:"#9ca3af",fontSize:12,marginTop:3}}>💬 Obs: {p.obs}</div>}
            </div>

            {/* Instrução pagamento */}
            {p.pagamento==="dinheiro" && <div style={{background:"#3d2a00",borderRadius:8,padding:"8px 14px",marginBottom:12}}>
              <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>💵 Disponibilize o troco. Motoboy retorna com o dinheiro.</div>
            </div>}
            {p.pagamento==="cartao" && <div style={{background:"#1a2f4a",borderRadius:8,padding:"8px 14px",marginBottom:12}}>
              <div style={{color:"#60a5fa",fontSize:12,fontWeight:700}}>💳 Entregue a maquininha ao motoboy antes de ele sair.</div>
            </div>}

            <div style={{display:"flex",gap:8}}>
              <Btn small cor="cinza" onClick={()=>setModalEditar(p)}>✏️ Editar</Btn>
              <Btn small cor="perigo" onClick={()=>cancelar(p.id)}>❌ Cancelar pedido</Btn>
            </div>
          </Card>
        );
      })}

      {/* Resumo rápido — com 2+ motoboys em rota, mostra numa olhada só de quem é
          cada entrega (cada motoboy com a sua cor). Adicionado em 28/09/2026. */}
      {corridas.length >= 2 && (
        <div style={{background:"#0b1220",border:"1px solid #1f2937",borderRadius:12,padding:"14px 16px",marginBottom:14}}>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:800,letterSpacing:1,textTransform:"uppercase",marginBottom:10}}>
            🏍️ Resumo — {corridas.length} motoboys em rota · {corridas.reduce((s,cr)=>s+cr.pedidos.filter(p=>p.status!=="entregue").length,0)} entregas pendentes
          </div>
          {corridas.map(corrida=>{
            const cm = estiloMotoboy(corrida.pedidos[0].motoboyId);
            const nomeCurto = nomeCurtoDe(corrida.pedidos[0].motoboyNome);
            return (
              <div key={corrida.corridaId} style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",padding:"8px 10px",borderRadius:8,background:cm.fundo,borderLeft:`5px solid ${cm.cor}`,marginBottom:6}}>
                <span style={{color:cm.cor,fontWeight:900,fontSize:14,minWidth:96}}>🏍️ {nomeCurto.toUpperCase()}</span>
                {corrida.pedidos.map(p=>(
                  <span key={p.id} style={{background:"#0f172a",color:p.status==="entregue"?"#6b7280":"#f9fafb",fontSize:13,fontWeight:700,padding:"3px 10px",borderRadius:20,border:`1px solid ${cm.cor}66`,textDecoration:p.status==="entregue"?"line-through":"none"}}>
                    {p.status==="entregue"?"✅ ":""}{p.clienteNome}
                  </span>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* Corridas em rota — uma caixa por motoboy, cada uma na cor dele */}
      {corridas.map(corrida=>{
        const primeiro = corrida.pedidos[0];
        const totalCorrida = corrida.pedidos.reduce((s,p)=>s+(p.taxa||0),0);
        const cm = estiloMotoboy(primeiro.motoboyId);
        const nomeCurto = nomeCurtoDe(primeiro.motoboyNome);
        const pendentes = corrida.pedidos.filter(p=>p.status!=="entregue").length;

        return (
          <div key={corrida.corridaId} style={{marginBottom:18,border:`2px solid ${cm.cor}`,borderRadius:14,overflow:"hidden",background:"#111827"}}>
            {/* Cabeçalho: nome do motoboy grande, na cor dele */}
            <div style={{background:cm.fundo,padding:"12px 16px",borderBottom:`2px solid ${cm.cor}`}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,flexWrap:"wrap"}}>
                <div>
                  <div style={{color:cm.cor,fontWeight:900,fontSize:22,letterSpacing:0.5,lineHeight:1.1}}>🏍️ {nomeCurto.toUpperCase()}</div>
                  <div style={{color:"#d1d5db",fontSize:12,marginTop:3}}>
                    {primeiro.motoboyNome || "Motoboy"} · {pendentes} de {MAX_PEDIDOS_POR_CORRIDA} entregas com ele agora
                  </div>
                </div>
                <div style={{textAlign:"right"}}>
                  <div style={{color:"#9ca3af",fontSize:11}}>Total da corrida</div>
                  <div style={{color:cm.cor,fontWeight:900,fontSize:22}}>R${totalCorrida}</div>
                </div>
              </div>
              {primeiro.motoboyNome && (
                <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:10}}>
                  <a href={`https://wa.me/55${primeiro.motoboyTel?.replace(/\D/g,"")}`} target="_blank" rel="noreferrer"
                    style={{background:"#111827",color:"#34d399",padding:"5px 12px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none"}}>
                    💬 WhatsApp
                  </a>
                  <a href={`tel:${primeiro.motoboyTel?.replace(/\D/g,"")}`}
                    style={{background:"#111827",color:"#60a5fa",padding:"5px 12px",borderRadius:6,fontSize:12,fontWeight:700,textDecoration:"none"}}>
                    📱 Ligar
                  </a>
                  <button onClick={()=>setModalMapa(primeiro)}
                    style={{background:"#1a3a5c",color:"#60a5fa",border:"1px solid #3b82f6",padding:"5px 12px",borderRadius:6,fontSize:12,fontWeight:700,cursor:"pointer"}}>
                    🗺️ Ver no Mapa
                  </button>
                </div>
              )}
            </div>
            <div style={{padding:"12px 14px"}}>

            {/* Pedidos desta corrida */}
            {corrida.pedidos.map((p,i)=>{
              const pg = PG[p.pagamento]||{icon:"•",cor:"#9ca3af",label:p.pagamento};
              const finalizado = p.status==="entregue";
              // Adicionado em 24/09/2026 a pedido do Alessandro: cronômetro
              // do prazo de chegada no estabelecimento (15 minutos a partir
              // do ACEITE, não da criação do pedido — isso corrige o
              // cronômetro antigo, que contava tempo errado). Só faz sentido
              // enquanto o motoboy ainda não retirou o pedido — depois que
              // ele clica "saí do estabelecimento", o prazo de chegada já
              // foi cumprido, então o cronômetro para de aparecer.
              const PRAZO_CHEGADA_MIN = prazoChegadaMotoboyMin();
              // Se o pedido não tem o próprio horário de aceite (ex: adicionado
              // por uma página ainda na versão antiga), usa o horário do aceite
              // mais antigo da MESMA corrida.
              const temposAceite = corrida.pedidos.map(x => x.aceitoEm).filter(Boolean).map(x => new Date(x).getTime());
              const aceitoEmEfetivo = p.aceitoEm
                ? new Date(p.aceitoEm).getTime()
                : (temposAceite.length ? Math.min(...temposAceite) : null);
              const aindaNoEstabelecimento = !finalizado && !p.saiuEstabelecimentoEm && aceitoEmEfetivo;
              const minutosDesdeAceite = aindaNoEstabelecimento ? Math.max(0, (Date.now() - aceitoEmEfetivo) / 60000) : 0;
              const dentroDoPrazo = minutosDesdeAceite < PRAZO_CHEGADA_MIN;
              const minutosRestantes = Math.max(0, Math.ceil(PRAZO_CHEGADA_MIN - minutosDesdeAceite));
              return (
                <div key={p.id} style={{background:"#0f172a",borderRadius:10,padding:"10px 12px",marginBottom:10,borderLeft:`6px solid ${cm.cor}`,opacity:finalizado?0.6:1}}>
                  <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,flexWrap:"wrap"}}>
                    <div style={{minWidth:0,flex:1}}>
                      {/* Nome do cliente grande + de qual motoboy é (na cor dele) */}
                      <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                        <span style={{background:cm.cor,color:"#0a0f1a",fontWeight:900,fontSize:12,borderRadius:20,padding:"2px 9px"}}>#{i+1}</span>
                        <span style={{color:"#ffffff",fontWeight:900,fontSize:19,lineHeight:1.2}}>{p.clienteNome}</span>
                      </div>
                      <div style={{color:cm.cor,fontSize:11,fontWeight:800,marginTop:3,letterSpacing:0.5}}>🏍️ {nomeCurto.toUpperCase()}</div>
                      <div style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{p.rua}, {p.num} — {p.bairro}</div>
                      {p.ref && <div style={{color:"#fbbf24",fontSize:11,marginTop:2}}>📌 Ref: {p.ref}</div>}
                      {p.obs && <div style={{color:"#9ca3af",fontSize:11,marginTop:2}}>💬 Obs: {p.obs}</div>}
                      {p.pagamento==="dinheiro" && <div style={{color:"#fbbf24",fontSize:11,marginTop:3,fontWeight:700}}>💵 Troco — motoboy retorna com o dinheiro</div>}
                      {p.pagamento==="cartao" && <div style={{color:"#60a5fa",fontSize:11,marginTop:3,fontWeight:700}}>💳 Maquininha já entregue ao motoboy</div>}
                      {/* Adicionado em 18/10/2026: depois que o motoboy clica "Cheguei na loja"
                          o cronômetro de chegada para (fica o resultado) e começa o relógio de
                          espera do pedido, que vale até ele clicar "Saí do estabelecimento". */}
                      {!finalizado && p.chegouLojaEm && (()=>{
                        const chegouMs = new Date(p.chegouLojaEm).getTime();
                        const minAteChegar = aceitoEmEfetivo ? (chegouMs - aceitoEmEfetivo) / 60000 : null;
                        const noPrazo = minAteChegar != null && minAteChegar <= PRAZO_CHEGADA_MIN;
                        const hChegou = new Date(p.chegouLojaEm).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"});
                        const fimEspera = p.saiuEstabelecimentoEm ? new Date(p.saiuEstabelecimentoEm).getTime() : Date.now();
                        return (
                          <>
                            <div style={{marginTop:6,display:"inline-block",padding:"3px 10px",borderRadius:20,fontSize:11,fontWeight:800,
                              background:noPrazo?"#0d3d2e":"#3d1010",color:noPrazo?"#34d399":"#f87171"}}>
                              {`✅ Motoboy chegou na loja às ${hChegou}`}{minAteChegar != null && (noPrazo ? ` — no prazo (${formatarAtraso(minAteChegar)})` : ` — com ${formatarAtraso(minAteChegar - PRAZO_CHEGADA_MIN)} de atraso`)}
                            </div>
                            <div style={{marginTop:4,display:"inline-block",marginLeft:6,padding:"3px 10px",borderRadius:20,fontSize:11,fontWeight:800,background:"#3d2a00",color:"#fbbf24"}}>
                              {p.saiuEstabelecimentoEm
                                ? `⏳ Esperou o pedido ${formatTempo(fimEspera - chegouMs)}`
                                : `⏳ Aguardando o pedido há ${formatTempo(fimEspera - chegouMs)}`}
                            </div>
                          </>
                        );
                      })()}
                      {aindaNoEstabelecimento && !p.chegouLojaEm && (
                        <div style={{marginTop:6,display:"inline-block",padding:"3px 10px",borderRadius:20,fontSize:11,fontWeight:800,
                          background:dentroDoPrazo?"#0d3d2e":"#3d1010",color:dentroDoPrazo?"#34d399":"#f87171"}}>
                          {dentroDoPrazo
                            ? `⏱️ Motoboy no prazo — chega em até ${minutosRestantes} min`
                            : `⏱️ Motoboy está ${formatarAtraso(minutosDesdeAceite - PRAZO_CHEGADA_MIN)} atrasado`}
                        </div>
                      )}
                      {/* Adicionado em 30/09/2026 a pedido do Alessandro: o
                          Admin já mostrava "saiu do estabelecimento há Xm Ys"
                          nessa fase — faltava a mesma informação aqui pro
                          estabelecimento. Só aparece depois que o motoboy sai
                          (é uma contagem diferente do cronômetro de prazo
                          acima, que já sumiu nessa hora). */}
                      {!finalizado && p.saiuEstabelecimentoEm && (
                        <div style={{marginTop:6,display:"inline-block",padding:"3px 10px",borderRadius:20,fontSize:11,fontWeight:800,background:"#12305a",color:"#60a5fa"}}>
                          🚀 A caminho do cliente há {formatTempo(Date.now() - new Date(p.saiuEstabelecimentoEm).getTime())}
                        </div>
                      )}
                    </div>
                    <div style={{textAlign:"right",flexShrink:0}}>
                      <div style={{color:"#34d399",fontWeight:800,fontSize:18}}>R${p.taxa}</div>
                      {abrirTaxa(p) && <div style={{color:"#93c5fd",fontSize:10,marginTop:2,maxWidth:150,lineHeight:1.3}}>{abrirTaxa(p)}</div>}
                      {finalizado
                        ? <Tag label="✅ Finalizado" cor="#34d399"/>
                        : <Tag label={`${pg.icon} ${pg.label}`} cor={pg.cor}/>}
                    </div>
                  </div>
                  {!finalizado && (<div style={{display:"flex",gap:6,flexWrap:"wrap",marginTop:10}}>
                  {temWhats(p.clienteTel) && (
                    <button onClick={()=>abrirWhatsCliente(p)} style={{flex:"1 1 auto",padding:"7px 10px",borderRadius:8,background:"#0d3d2e",border:"1px solid #34d399",color:"#34d399",fontWeight:700,fontSize:12,cursor:"pointer"}}>
                      📲 Avisar cliente
                    </button>
                  )}
                  <button onClick={()=>setModalEditar(p)} style={{flex:"1 1 auto",padding:"7px 10px",borderRadius:8,background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",fontWeight:700,fontSize:12,cursor:"pointer"}}>
                    ✏️ Editar
                  </button>
                  <button onClick={async()=>{
                    // CORRIGIDO em 24/09/2026 a pedido do Alessandro: agora
                    // SEMPRE pede motivo, antes ou depois do prazo — a
                    // diferença é só na frase. Antes do prazo, avisa que o
                    // motoboy ainda está no tempo dele. Depois do prazo, só
                    // pergunta o motivo, sem falar nada sobre atraso (porque
                    // aí já é óbvio que ele está atrasado de verdade).
                    let pergunta;
                    if (aindaNoEstabelecimento && dentroDoPrazo) {
                      pergunta = `O motoboy ainda está no tempo dele pra chegar (faltam ${minutosRestantes} min). Por que você quer cancelar a entrega de ${p.clienteNome} mesmo assim?`;
                    } else {
                      pergunta = `Por que você está cancelando a entrega de ${p.clienteNome}?`;
                    }
                    // Taxa de cancelamento (04/11/2026): calcula quanto custa cancelar AGORA
                    // e avisa antes de confirmar.
                    const cobranca = calcularCancelamento({ ...p, taxaMotoboy: p.taxaMotoboy }, aceitoEmEfetivo, PRAZO_CHEGADA_MIN);
                    if (cobranca.tipo === "parcial") {
                      pergunta += `\n\n⚠️ O motoboy ainda está dentro do prazo (${PRAZO_CHEGADA_MIN} min). Cancelar agora custa ${fmtR(cobranca.taxaCancelamento)} (50% da taxa).`;
                    } else if (cobranca.tipo === "total") {
                      pergunta += `\n\n⚠️ O motoboy ${p.saiuEstabelecimentoEm ? "já retirou o pedido" : "já chegou na loja dentro do prazo"}. Cancelar agora custa a taxa inteira: ${fmtR(cobranca.taxaCancelamento)}.`;
                    } else if (aceitoEmEfetivo) {
                      pergunta += "\n\nO prazo de chegada do motoboy acabou: cancelar não custa nada.";
                    }
                    let motivo = window.prompt(pergunta, "");
                    if (motivo === null || !motivo.trim()) { if (motivo !== null) alert("Precisa informar o motivo pra cancelar."); return; }
                    motivo = (aindaNoEstabelecimento && dentroDoPrazo)
                      ? `[Cancelado antes do prazo de chegada — faltavam ${minutosRestantes} min] ${motivo.trim()}`
                      : motivo.trim();
                    if (cobranca.tipo !== "nenhuma" && !window.confirm(`Confirmar o cancelamento? Será cobrado ${fmtR(cobranca.taxaCancelamento)} deste pedido.`)) return;
                    const { error: erroCancel } = await supabase.from("pedidos").update({
                      status: "cancelado",
                      motivo_cancelamento: motivo,
                      cancelado_em: new Date().toISOString(),
                      cancelado_por: "estabelecimento",
                      ...camposCancelamento(cobranca, p),
                    }).eq("id", p.id);
                    if (erroCancel) { alert("❌ Não foi possível cancelar: " + erroCancel.message); return; }
                    await onRecarregar();
                    if (onRepublicar && window.confirm("Pedido cancelado. Quer chamar outro motoboy com os mesmos dados do cliente?")) {
                      await onRepublicar(p);
                    }
                  }} style={{flex:"1 1 auto",padding:"7px 10px",borderRadius:8,background:"#3d1010",border:"1px solid #ef444466",color:"#f87171",fontWeight:700,fontSize:12,cursor:"pointer"}}>
                    ❌ Cancelar
                  </button>
                  </div>)}
                </div>
              );
            })}

            {/* Botão cancelar TODOS os pedidos da corrida de uma vez — diferente do
                cancelar individual acima, que cancela só um cliente por vez. */}
            <div style={{marginTop:6,marginBottom:10,textAlign:"right"}}>
              <button onClick={async()=>{
                // Taxa de cancelamento (04/11/2026): soma o que custa cancelar cada pedido agora.
                const PRAZO_TODOS = prazoChegadaMotoboyMin();
                const temposAceiteTodos = corrida.pedidos.map(x => x.aceitoEm).filter(Boolean).map(x => new Date(x).getTime());
                const cobrancas = corrida.pedidos.filter(x => x.status!=="entregue").map(x => {
                  const aceitoMs = x.aceitoEm ? new Date(x.aceitoEm).getTime() : (temposAceiteTodos.length ? Math.min(...temposAceiteTodos) : null);
                  return { p: x, c: calcularCancelamento(x, aceitoMs, PRAZO_TODOS) };
                });
                const totalCobrado = cobrancas.reduce((t, x) => t + x.c.taxaCancelamento, 0);
                let aviso = "Por que está cancelando TODOS os pedidos ainda não entregues desta corrida? (o motoboy vai ver esse motivo)";
                if (totalCobrado > 0) {
                  const tipos = cobrancas.map(x => x.c.tipo).filter(t => t !== "nenhuma");
                  const temTotal = tipos.includes("total"), temParcial = tipos.includes("parcial");
                  let motivoTaxa;
                  if (temTotal && temParcial) motivoTaxa = "Alguns motoboys ainda estão dentro dos 15 minutos (cobra 50% da taxa) e outros já chegaram na loja ou já retiraram o pedido (cobra a taxa inteira).";
                  else if (temTotal) motivoTaxa = "O motoboy já chegou na loja ou já retirou o pedido, então cobra a taxa inteira.";
                  else motivoTaxa = `O motoboy ainda está dentro dos ${PRAZO_TODOS} minutos para chegar, então cobra 50% da taxa.`;
                  aviso += `\n\n⚠️ Cancelar agora custa ${fmtR(totalCobrado)} no total. ${motivoTaxa}`;
                }
                const motivo = window.prompt(aviso, "");
                if (motivo === null) return;
                if (totalCobrado > 0 && !window.confirm(`Confirmar o cancelamento de todos? Será cobrado ${fmtR(totalCobrado)}.`)) return;
                for (const { p, c } of cobrancas) {
                  await supabase.from("pedidos").update({
                    status: "cancelado",
                    motivo_cancelamento: motivo.trim() || "Cancelado pelo estabelecimento",
                    cancelado_em: new Date().toISOString(),
                    cancelado_por: "estabelecimento",
                    ...camposCancelamento(c, p),
                  }).eq("id", p.id);
                }
                await onRecarregar();
                if (onRepublicar && window.confirm(cobrancas.length > 1
                  ? "Pedidos cancelados. Quer chamar outro motoboy com os mesmos dados dos clientes?"
                  : "Pedido cancelado. Quer chamar outro motoboy com os mesmos dados do cliente?")) {
                  for (const { p } of cobrancas) await onRepublicar(p);
                }
              }} style={{padding:"7px 12px",borderRadius:8,background:"transparent",border:"1px solid #ef444466",color:"#f87171",fontWeight:700,fontSize:12,cursor:"pointer"}}>
                ❌ Cancelar todos desta corrida
              </button>
            </div>

            {/* Adicionar pedido extra à mesma corrida (máx MAX_PEDIDOS_POR_CORRIDA, contando
                só as entregas que o motoboy ainda está levando — as já entregues
                liberam vaga) ou aviso de limite —
                também travado quando o estabelecimento já bateu o limite mensal de
                entregas, exatamente como a aba "Nova Entrega". Sem essa checagem
                aqui, dava pra "furar" o bloqueio adicionando pedidos numa corrida
                já em andamento, sem precisar publicar um pedido novo do zero. */}
            {limiteAtingido ? (
              <div style={{background:"#1a1000",border:"1px solid #f59e0b",borderRadius:8,padding:"10px 14px"}}>
                <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>🔒 Limite de {LIMITE_ENTREGAS_MES} entregas do mês atingido. Vá na aba "Nova Entrega" pra ver como regularizar.</div>
              </div>
            ) : pendentes<MAX_PEDIDOS_POR_CORRIDA ? (
              <Btn small cor="azul" full onClick={()=>setModalAddCorrida({
                corridaId: corrida.corridaId,
                motoboyId: primeiro.motoboyId,
                motoboyNome: primeiro.motoboyNome,
                motoboyTel: primeiro.motoboyTel,
                vagaNum: pendentes+1,
              })}>
                ➕ Adicionar pedido a esta corrida (vaga {pendentes+1}/{MAX_PEDIDOS_POR_CORRIDA})
              </Btn>
            ) : (
              <div style={{background:"#1a1000",border:"1px solid #f59e0b",borderRadius:8,padding:"10px 14px"}}>
                <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>⚠️ Esse motoboy já está com {MAX_PEDIDOS_POR_CORRIDA} entregas ao mesmo tempo (o máximo). Quando ele entregar alguma, libera vaga — ou use "Nova Entrega" pra chamar outro motoboy.</div>
              </div>
            )}
            </div>
          </div>
        );
      })}

      {/* Modal mapa */}
      {modalMapa && (
        <Overlay onClose={()=>setModalMapa(null)} maxW={620}>
          <OvHeader titulo="🗺️ Localização do Motoboy" sub={`Entregando para ${modalMapa.clienteNome}`} onClose={()=>setModalMapa(null)}/>
          <div style={{background:"#0f172a",borderRadius:10,overflow:"hidden",marginBottom:12}}>
            <div style={{padding:"10px 14px",borderBottom:"1px solid #1f2937",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <span style={{color:"#9ca3af",fontSize:12}}>📍 Destino: {modalMapa.rua}, {modalMapa.num} — {modalMapa.bairro}</span>
              <a href={`https://www.google.com/maps/search/${encodeURIComponent(`${modalMapa.rua}, ${modalMapa.num}, ${modalMapa.bairro}, Ilhabela, SP`)}`}
                target="_blank" rel="noreferrer"
                style={{color:"#60a5fa",fontSize:12,fontWeight:700,textDecoration:"none"}}>Abrir no Maps ↗</a>
            </div>
            <iframe
              src={`https://maps.google.com/maps?q=${encodeURIComponent(`${modalMapa.rua}, ${modalMapa.num}, ${modalMapa.bairro}, Ilhabela, SP`)}&output=embed&hl=pt-BR`}
              width="100%" height="300" style={{border:"none",display:"block"}} title="mapa" loading="lazy"/>
          </div>
          <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:8,padding:"10px 14px"}}>
            <div style={{color:"#34d399",fontWeight:700,fontSize:13}}>🏍️ {modalMapa.motoboyNome} está a caminho</div>
            <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>📞 {modalMapa.motoboyTel}</div>
          </div>
        </Overlay>
      )}

      {/* Modal adicionar pedido à corrida (mesmo motoboy, sem escolher outro) */}
      {modalAddCorrida && (
        <ModalAddPedidoCorrida
          clientes={clientes}
          setClientes={setClientes}
          motoboyId={modalAddCorrida.motoboyId}
          motoboyNome={modalAddCorrida.motoboyNome}
          motoboyTel={modalAddCorrida.motoboyTel}
          vagaNum={modalAddCorrida.vagaNum}
          onSalvar={(novoPedido)=>adicionarPedidoCorrida({...novoPedido, corridaId:modalAddCorrida.corridaId})}
          onFechar={()=>setModalAddCorrida(null)}
          empresa={empresa}
        />
      )}

      {/* Modal editar pedido já publicado (mesmo depois do motoboy aceitar) */}
      {modalEditar && (
        <ModalEditarPedido
          pedido={modalEditar}
          onSalvar={(dados)=>salvarEdicaoPedido(modalEditar.id, dados)}
          onFechar={()=>setModalEditar(null)}
        />
      )}
    </div>
  );
}

// ─── EDITAR PEDIDO JÁ PUBLICADO ───────────────────────────────────────────────
function ModalEditarPedido({ pedido, onSalvar, onFechar }) {
  const [clienteTel, setClienteTel] = useState(pedido.clienteTel || "");
  const [rua, setRua] = useState(pedido.rua || "");
  const [num, setNum] = useState(pedido.num || "");
  const [bairro, setBairro] = useState(pedido.bairro || "");
  const [ref, setRef] = useState(pedido.ref || "");
  const [obs, setObs] = useState(pedido.obs || "");
  const [pagamento, setPagamento] = useState(pedido.pagamento || "pix");
  const [valorPedido, setValorPedido] = useState(pedido.valorPedido!=null ? String(pedido.valorPedido) : "");
  const [valorReceber, setValorReceber] = useState(pedido.valorReceber!=null ? String(pedido.valorReceber) : "");
  const [salvando, setSalvando] = useState(false);

  // Já tem motoboy vinculado nesse pedido (aceito ou a caminho) — se mudar o endereço
  // ou a forma de pagamento, avise ele direto, porque ele já saiu com base nas
  // informações originais.
  const jaTemMotoboy = !!pedido.motoboyId;

  async function salvar() {
    setSalvando(true);
    const troco = (valorPedido && valorReceber && parseFloat(valorReceber)>parseFloat(valorPedido))
      ? parseFloat(valorReceber)-parseFloat(valorPedido) : null;
    // A TAXA (nem a do cliente, nem a do motoboy) nunca é enviada aqui — o empresário
    // não tem como editar nem ver o valor do motoboy nessa tela. A taxa já foi
    // calculada e mostrada uma única vez, no momento de publicar o pedido — depois
    // disso é fixa, ponto final.
    const ok = await onSalvar({
      clienteTel, rua, num, bairro, ref, obs, pagamento,
      valorPedido: valorPedido ? parseFloat(valorPedido) : null,
      valorReceber: valorReceber ? parseFloat(valorReceber) : null,
      troco,
    });
    setSalvando(false);
    if (!ok) return;
  }

  return (
    <Overlay onClose={onFechar} maxW={520} borderColor="#60a5fa">
      <OvHeader titulo="✏️ Editar Pedido" sub={pedido.clienteNome} onClose={onFechar}/>

      {jaTemMotoboy && (
        <div style={{background:"#1a1000",border:"1px solid #f59e0b",borderRadius:8,padding:"10px 14px",marginBottom:14}}>
          <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>⚠️ Esse pedido já foi aceito por um motoboy. Se você alterar o endereço ou a forma de pagamento, avise ele direto pelo WhatsApp — ele já saiu com base nas informações originais.</div>
        </div>
      )}

      <STitle>📍 Endereço</STitle>
      <div style={{display:"flex",gap:10}}>
        <div style={{flex:3}}><Inp label="Rua / Avenida" value={rua} onChange={setRua}/></div>
        <div style={{flex:1}}><Inp label="Número" value={num} onChange={setNum}/></div>
      </div>
      <Inp label="Bairro" value={bairro} onChange={setBairro}/>
      <Inp label="Referência" value={ref} onChange={setRef} placeholder="Casa de cor, portão..."/>
      <Inp label="Telefone / WhatsApp do cliente" value={clienteTel} onChange={setClienteTel} placeholder="(12) 99999-0000"/>

      <Divider/>
      <STitle>💳 Forma de Pagamento</STitle>
      <div style={{display:"flex",gap:8,marginBottom:10}}>
        {Object.entries(PG).map(([k,p])=>(
          <button key={k} onClick={()=>setPagamento(k)} style={{flex:1,padding:"10px 6px",borderRadius:10,cursor:"pointer",fontWeight:700,fontSize:13,background:pagamento===k?"#1e293b":"#0f172a",border:pagamento===k?`2px solid ${p.cor}`:"2px solid #1f2937",color:pagamento===k?p.cor:"#6b7280"}}>
            {p.icon}<br/>{p.label}
          </button>
        ))}
      </div>
      {pagamento==="dinheiro" && (
        <div style={{marginBottom:10}}>
          <div style={{display:"flex",gap:8}}>
            <div style={{flex:1}}>
              <div style={{color:"#fbbf24",fontSize:11,fontWeight:700,marginBottom:4}}>Valor do pedido (R$)</div>
              <input type="number" value={valorPedido} onChange={e=>setValorPedido(e.target.value)} placeholder="Ex: 15,00"
                style={{background:"#0f172a",border:"1px solid #fbbf24",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
            </div>
            <div style={{flex:1}}>
              <div style={{color:"#fbbf24",fontSize:11,fontWeight:700,marginBottom:4}}>Cliente paga com (R$)</div>
              <input type="number" value={valorReceber} onChange={e=>setValorReceber(e.target.value)} placeholder="Ex: 20,00"
                style={{background:"#0f172a",border:"1px solid #fbbf24",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
            </div>
          </div>
          {/* Troco calculado automaticamente — some tinha ficado de fora quando a
              seção de taxa foi removida, mas esse cálculo não tem nada a ver com
              taxa, é só o troco que o motoboy precisa levar pro cliente. */}
          {valorPedido && valorReceber && parseFloat(valorReceber)>parseFloat(valorPedido) && (
            <div style={{marginTop:8,background:"#4a2800",borderRadius:6,padding:"6px 10px"}}>
              <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>
                🪙 Troco: R${(parseFloat(valorReceber)-parseFloat(valorPedido)).toFixed(2)} — motoboy deve ter esse troco
              </div>
            </div>
          )}
          {valorPedido && (!valorReceber || parseFloat(valorReceber)===parseFloat(valorPedido)) && (
            <div style={{marginTop:8,background:"#4a2800",borderRadius:6,padding:"6px 10px"}}>
              <div style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>💵 Sem troco — cliente paga exato R${parseFloat(valorPedido).toFixed(2)}</div>
            </div>
          )}
        </div>
      )}
      {pagamento==="cartao" && (
        <div style={{marginBottom:10}}>
          <div style={{color:"#60a5fa",fontSize:11,fontWeight:700,marginBottom:4}}>Valor do pedido (R$)</div>
          <input type="number" value={valorPedido} onChange={e=>setValorPedido(e.target.value)} placeholder="Ex: 15,00"
            style={{background:"#0f172a",border:"1px solid #60a5fa",borderRadius:6,color:"#f9fafb",padding:"8px 10px",width:"100%",fontSize:13,outline:"none",boxSizing:"border-box"}}/>
        </div>
      )}

      <Inp label="Observações" value={obs} onChange={setObs} placeholder="Ex: deixar na portaria, ligar ao chegar..."/>

      <div style={{display:"flex",gap:8,marginTop:8}}>
        <Btn onClick={salvar} full disabled={salvando}>{salvando?"Salvando...":"💾 Salvar Alterações"}</Btn>
        <Btn cor="cinza" onClick={onFechar}>Cancelar</Btn>
      </div>
    </Overlay>
  );
}
// Adicionado em 12/10/2026 — separa, no histórico, o tempo que o pedido ficou
// esperando um motoboy aceitar (não é culpa do motoboy) do tempo que o motoboy
// levou DEPOIS de aceitar até entregar (esse sim conta pra cobrar do motoboy).
// Formata uma duração em minutos: abaixo de 1h fica "45 min"; de 1h pra cima
// vira horas e minutos ("1h 05min", "2h 06min", "3h") — pra bater o olho e
// entender sem fazer conta.
function formatarDuracaoHist(min) {
  if (min == null || isNaN(min)) return "";
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const resto = m % 60;
  return resto === 0 ? `${h}h` : `${h}h ${String(resto).padStart(2, "0")}min`;
}

function minutosEntreHist(inicio, fim) {
  if (!inicio || !fim) return null;
  const diff = (new Date(fim).getTime() - new Date(inicio).getTime()) / 60000;
  return isNaN(diff) ? null : Math.max(0, Math.round(diff));
}
function horaCurtaHist(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d) ? null : d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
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
          .or("status.eq.entregue,cancelamento_cobrado.eq.true")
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

function HistoricoEmp({ historico, carregando, mesSelecionado, setMesSelecionado, mesesDisponiveis, empresa }) {
  const [filtro, setFiltro] = useState("Todos");
  const [dataSelecionada, setDataSelecionada] = useState(dataLocalISO());
  const [semanaEntregasRaw, setSemanaEntregasRaw] = useState([]);
  const [carregandoSemana, setCarregandoSemana] = useState(false);

  // Status de pagamento por dia — pro plano "diário", espelha o campo que o Admin
  // marca como pago na aba Pagamentos dele. Pro plano "semanal", agrupa pela
  // semana (segunda a domingo) usando os últimos ~120 dias já carregados
  // (semanaEntregasRaw) e compara o total dessa semana com o que já foi
  // registrado como pago em pagamentosSemanais — mesma lógica que o Admin já usa
  // na aba "Por Dia" de cada estabelecimento. Antes disso, essa função sempre
  // retornava null pra quem paga semanal, e a lista de "Dias anteriores" ficava
  // sem nenhuma tag de Pago/Pendente, deixando difícil saber o que já foi pago.
  const planoDiario = empresa?.planoPagamentoMotoboy === "diario";
  function statusDoDia(dataISO) {
    if (planoDiario) {
      if (empresa?.pagamentosDiarios?.[dataISO]) return "pago";
      // dia em que TODAS as entregas foram pagas com crédito: está pago
      const doDia = semanaEntregasRaw.filter(e=>e.dataISO===dataISO);
      if (doDia.length > 0 && doDia.every(e=>e.pagoComSaldo)) return "pago";
      return "pendente";
    }
    const semanaDoDia = segundaFeiraDaSemana(new Date(dataISO+"T12:00:00"));
    const totalSemanaDoDia = semanaEntregasRaw
      .filter(e=>segundaFeiraDaSemana(new Date(e.dataISO+"T12:00:00"))===semanaDoDia)
      .reduce((s,e)=>s+e.taxa,0);
    if (totalSemanaDoDia === 0) return null; // ainda não carregou dados dessa semana
    const pagoSemanaDoDia = empresa?.pagamentosSemanais?.[semanaDoDia] || 0;
    return (totalSemanaDoDia - pagoSemanaDoDia <= 0.001) ? "pago" : "pendente";
  }

  // historico ja vem com status normalizado (Entregue / Cancelada) do App principal
  const todos = historico;
  const lista = filtro==="Todos" ? todos : todos.filter(e=>e.status===filtro);
  const totalTaxas = todos.filter(e=>e.status==="Entregue").reduce((s,e)=>s+cobravel(e),0);

  // Entregas do dia selecionado — o mesmo valor "taxa" que o cliente pagou é o
  // valor que você repassa pra plataforma (a MotoFast fica com a margem dela e
  // paga o motoboy a partir desse valor) — não são dois números diferentes.
  const entregasDia = todos.filter(e=>e.status==="Entregue" && e.dataISO===dataSelecionada);
  const totalDia = entregasDia.reduce((s,e)=>s+cobravel(e),0);
  const dataFmt = new Date(dataSelecionada+"T12:00:00").toLocaleDateString("pt-BR");
  const hojeISO = dataLocalISO();
  const ontemISO = (()=>{ const d=new Date(); d.setDate(d.getDate()-1); return dataLocalISO(d); })();
  const statusDataSelecionada = statusDoDia(dataSelecionada);

  // Total da SEMANA (segunda a domingo) que contém a data selecionada. IMPORTANTE:
  // esse total busca direto do banco, independente do filtro de mês escolhido lá em
  // cima — assim ele NUNCA vem incompleto, mesmo quando a semana atravessa a virada
  // de um mês pro outro (ex: 27/07 a 02/08). O empresário não precisa lembrar de
  // trocar filtro nenhum — o valor já chega certo, pronto pra pagar.
  const semanaChaveSelecionada = segundaFeiraDaSemana(new Date(dataSelecionada+"T12:00:00"));
  function fmtDiaMesCurto(iso) {
    const d = new Date(iso+"T12:00:00");
    return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}`;
  }
  const fimSemanaSelecionada = (()=>{ const d=new Date(semanaChaveSelecionada+"T12:00:00"); d.setDate(d.getDate()+6); return dataLocalISO(d); })();

  useEffect(()=>{
    if (!empresa?.id) return;
    let cancelado = false;
    setCarregandoSemana(true);
    (async()=>{
      // Busca os últimos ~120 dias (não só a semana selecionada) — assim, se ficou
      // alguma semana antiga sem pagar, ela continua contando na soma de pendências,
      // em vez de "sumir" quando a semana virar. 120 dias é de sobra pra pegar
      // qualquer esquecimento realista, sem pesar a busca.
      const inicioObj = new Date();
      inicioObj.setDate(inicioObj.getDate()-120);
      const inicio = inicioObj.toISOString();
      const { data, error } = await buscarTodasPaginado(() => supabase
        .from("pedidos")
        .select("taxa, criado_em, pago_com_saldo")
        .eq("empresario_id", empresa.id)
        .or("status.eq.entregue,cancelamento_cobrado.eq.true")
        .gte("criado_em", inicio)
        .order("criado_em", { ascending: true })
        .order("id", { ascending: true }));
      if (cancelado) return;
      if (error) { console.error("Erro ao carregar total pendente:", error); setCarregandoSemana(false); return; }
      setSemanaEntregasRaw((data||[]).map(p=>({
        // pago com crédito: cobrável zero (não entra em nenhuma soma de pendência)
        taxa: p.pago_com_saldo ? 0 : p.taxa,
        pagoComSaldo: !!p.pago_com_saldo,
        dataISO: dataLocalISO(new Date(p.criado_em)),
      })));
      setCarregandoSemana(false);
    })();
    return ()=>{ cancelado = true; };
  }, [empresa?.id]);

  const todasEntregasCarregadas = semanaEntregasRaw;
  const planoSemanalEmp = empresa?.planoPagamentoMotoboy === "semanal";
  let entregasSemana, todasEntregasSemana, totalSemana;
  // Semana REAL de hoje (segunda a domingo) — usada pra separar o que já é uma
  // semana FECHADA (cobrável agora) do que ainda está em andamento (acumulando,
  // só fecha e vira cobrança na próxima segunda-feira).
  const segundaAtualEmpFixa = segundaFeiraDaSemana(new Date());
  let porSemanaMapEmp = {};
  let totalSemanasAnteriores = 0, semanasAnterioresPendentes = [];
  let totalSemanaAtualBruto = 0, totalSemanaAtualPendente = 0;
  if (planoSemanalEmp) {
    // Plano SEMANAL: cada semana guarda o VALOR JÁ PAGO (não só sim/não) — soma só o
    // que ainda falta de cada semana, cobrindo TODAS as semanas já registradas, não
    // só a selecionada. Isso também cobre adiantamento parcial (ex: empresário pagou
    // só parte do valor no meio da semana).
    todasEntregasSemana = todasEntregasCarregadas;
    todasEntregasCarregadas.forEach(e=>{
      const semanaDaEntrega = segundaFeiraDaSemana(new Date(e.dataISO+"T12:00:00"));
      if (!porSemanaMapEmp[semanaDaEntrega]) porSemanaMapEmp[semanaDaEntrega] = 0;
      porSemanaMapEmp[semanaDaEntrega] += e.taxa;
    });
    entregasSemana = Object.entries(porSemanaMapEmp).filter(([semana,total])=>{
      const pago = empresa?.pagamentosSemanais?.[semana] || 0;
      return total-pago > 0;
    });
    totalSemana = Object.entries(porSemanaMapEmp).reduce((s,[semana,total])=>{
      const pago = empresa?.pagamentosSemanais?.[semana] || 0;
      return s + Math.max(0, total-pago);
    }, 0);
    // Separa: semanas ANTERIORES já fechadas (cobrável agora de verdade) vs a
    // semana ATUAL em andamento (só acumulando, não vence ainda — vence só na
    // próxima segunda, quando ela mesma virar "anterior").
    semanasAnterioresPendentes = entregasSemana.filter(([semana])=>semana < segundaAtualEmpFixa);
    totalSemanasAnteriores = semanasAnterioresPendentes.reduce((s,[semana,total])=>{
      const pago = empresa?.pagamentosSemanais?.[semana] || 0;
      return s + Math.max(0, total-pago);
    }, 0);
    totalSemanaAtualBruto = porSemanaMapEmp[segundaAtualEmpFixa] || 0;
    const pagoSemanaAtualEmp = empresa?.pagamentosSemanais?.[segundaAtualEmpFixa] || 0;
    totalSemanaAtualPendente = Math.max(0, totalSemanaAtualBruto - pagoSemanaAtualEmp);
  } else {
    // Plano DIÁRIO: cada dia é marcado como pago individualmente — soma TUDO que
    // ainda está pendente, de qualquer semana dentro dos últimos 120 dias, não só a
    // que está selecionada no momento.
    todasEntregasSemana = todasEntregasCarregadas;
    entregasSemana = todasEntregasCarregadas.filter(e=>!e.pagoComSaldo && (!statusDoDia(e.dataISO) || statusDoDia(e.dataISO)==="pendente"));
    totalSemana = entregasSemana.reduce((s,e)=>s+e.taxa,0);
  }

  // Resumo agrupado por dia — todos os dias que tiveram entrega, mais recente primeiro
  const porDia = {};
  todos.filter(e=>e.status==="Entregue").forEach(e=>{
    if (!e.dataISO) return;
    if (!porDia[e.dataISO]) porDia[e.dataISO] = {qtd:0, total:0};
    porDia[e.dataISO].qtd++;
    porDia[e.dataISO].total += cobravel(e);
  });
  const diasOrdenados = Object.entries(porDia).sort((a,b)=>b[0].localeCompare(a[0]));

  return (
    <div>
      <div style={{marginBottom:14}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>📋 Histórico de Entregas</div>
        <div style={{color:"#6b7280",fontSize:13}}>{lista.length} registros no período selecionado</div>
      </div>

      {/* Taxa de chamado: só aparece pra quem tem esse valor definido */}
      {empresa?.taxaChamado > 0 && <ChamadasMotoboyCard empresaId={empresa.id} valor={empresa.taxaChamado}/>}

      {/* Seletor de mês — busca só o período escolhido, pra tela nunca ficar pesada */}
      <Card style={{marginBottom:14}}>
        <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>📅 Período</div>
        <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
          <select value={mesSelecionado} onChange={e=>setMesSelecionado(e.target.value)}
            style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",fontSize:14,outline:"none"}}>
            {mesesDisponiveis.map(m=><option key={m.chave} value={m.chave}>{m.label}</option>)}
          </select>
          <button onClick={()=>setMesSelecionado("todos")} style={{padding:"9px 16px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,background:mesSelecionado==="todos"?"#0d3d2e":"#1f2937",border:mesSelecionado==="todos"?"1px solid #34d399":"1px solid #374151",color:mesSelecionado==="todos"?"#34d399":"#9ca3af"}}>
            🔍 Buscar tudo
          </button>
          {carregando && <span style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>⏳ Carregando...</span>}
        </div>
        {mesSelecionado==="todos" && (
          <div style={{color:"#6b7280",fontSize:11,marginTop:8}}>Mostrando as 500 entregas mais recentes de todos os períodos. Pra ver um mês específico bem antigo, escolha ele na lista acima.</div>
        )}
      </Card>

      {/* Seletor de data — mostra quanto tem que repassar pra plataforma em qualquer dia, hoje ou anterior */}
      <Card style={{marginBottom:14,background:"#0d3d2e",border:"1px solid #34d399"}}>
        <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>💰 Taxas por dia — quanto repassar pra plataforma</div>
        <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginBottom:14}}>
          <input type="date" value={dataSelecionada} onChange={e=>setDataSelecionada(e.target.value)}
            style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"9px 12px",fontSize:14,outline:"none"}}/>
          <button onClick={()=>setDataSelecionada(hojeISO)} style={{padding:"8px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12,background:dataSelecionada===hojeISO?"#0d3d2e":"#1f2937",border:dataSelecionada===hojeISO?"1px solid #34d399":"1px solid #374151",color:dataSelecionada===hojeISO?"#34d399":"#9ca3af"}}>Hoje</button>
          <button onClick={()=>setDataSelecionada(ontemISO)} style={{padding:"8px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12,background:dataSelecionada===ontemISO?"#0d3d2e":"#1f2937",border:dataSelecionada===ontemISO?"1px solid #34d399":"1px solid #374151",color:dataSelecionada===ontemISO?"#34d399":"#9ca3af"}}>Ontem</button>
        </div>
        <div style={{color:"#6b7280",fontSize:12,marginBottom:4}}>{dataFmt}</div>
        <div style={{color:"#34d399",fontSize:32,fontWeight:900}}>R${totalDia}</div>
        <div style={{display:"flex",alignItems:"center",gap:8,marginTop:2,flexWrap:"wrap"}}>
          <span style={{color:"#6b7280",fontSize:12}}>{entregasDia.length} entrega{entregasDia.length!==1?"s":""} nesta data</span>
          {entregasDia.length>0 && statusDataSelecionada==="pago" && <Tag label="✅ Pago" cor="#34d399"/>}
          {entregasDia.length>0 && statusDataSelecionada==="pendente" && <Tag label="⏳ Pendente" cor="#fbbf24"/>}
        </div>
        {!entregasDia.length && dataSelecionada!==hojeISO && dataSelecionada!==ontemISO && mesSelecionado!=="todos" && !dataSelecionada.startsWith(mesSelecionado) && (
          <div style={{color:"#fbbf24",fontSize:11,marginTop:6}}>⚠️ Essa data é de outro mês — escolha o mês certo no período acima, ou "Buscar tudo", pra ver o valor dela.</div>
        )}
      </Card>

      {/* Total PENDENTE — pro plano DIÁRIO continua igual (um valor só, soma tudo
          não pago). Pro plano SEMANAL, agora aparece SEPARADO: o que já é uma
          semana fechada (cobrável agora de verdade) fica num card, e o que ainda
          está acumulando na semana atual (só vence quando ela virar semana
          anterior, na próxima segunda) fica em outro — pra nunca mais confundir
          o empresário achando que precisa pagar algo que ainda nem venceu. */}
      {planoSemanalEmp ? (
        <>
          {/* Este card resumo só aparece se realmente tiver alguma semana fechada
              pendente — se estiver tudo pago, ele simplesmente some da tela, pra
              não poluir com um "R$0,00 tudo pago" que não ajuda em nada. */}
          {totalSemanasAnteriores>0 && (
            <Card style={{marginBottom:14,background:"#0d2a4a",border:"1px solid #60a5fa"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
                <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1}}>📆 Falta pagar (semana(s) já fechada(s))</div>
                {carregandoSemana && <span style={{color:"#6b7280",fontSize:11}}>⏳</span>}
              </div>
              <div style={{color:"#60a5fa",fontSize:32,fontWeight:900}}>R${totalSemanasAnteriores.toFixed(2)}</div>
              <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>{semanasAnterioresPendentes.length} semana(s) já encerrada(s) com saldo pendente — pode pagar agora</div>
              <CartaoPix/>
            </Card>
          )}

          {/* Lista de cada semana anterior pendente, com as datas exatas, igual
              o Admin já vê do lado dele — evita qualquer dúvida de "qual semana é essa". */}
          {semanasAnterioresPendentes.length>0 && (
            <Card style={{marginBottom:14}}>
              <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>📅 Semanas anteriores pendentes</div>
              {semanasAnterioresPendentes.map(([semana,total])=>{
                const pago = empresa?.pagamentosSemanais?.[semana] || 0;
                const pendente = Math.max(0, total-pago);
                const fimDaSemana = (()=>{ const d=new Date(semana+"T12:00:00"); d.setDate(d.getDate()+6); return dataLocalISO(d); })();
                return (
                  <div key={semana} style={{display:"flex",justifyContent:"space-between",alignItems:"center",background:"#0f172a",border:"1px solid #1f2937",borderRadius:8,padding:"9px 14px",marginBottom:6,flexWrap:"wrap",gap:6}}>
                    <span style={{color:"#d1d5db",fontSize:13,fontWeight:600}}>{fmtDiaMesCurto(semana)} a {fmtDiaMesCurto(fimDaSemana)}</span>
                    <span style={{color:"#60a5fa",fontWeight:700,fontSize:14}}>R${pendente.toFixed(2)}</span>
                    <Tag label="⏳ Pendente" cor="#fbbf24"/>
                  </div>
                );
              })}
            </Card>
          )}

          {/* Semana atual — só acumulando, nunca é cobrada ainda. Some sozinha
              dessa "categoria" e vira uma semana anterior automaticamente assim
              que a segunda-feira seguinte chegar. */}
          <Card style={{marginBottom:14,background:"#1a1000",border:"1px solid #f59e0b"}}>
            <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>🕐 Semana atual — em andamento (ainda não vence)</div>
            <div style={{color:"#fbbf24",fontSize:32,fontWeight:900}}>R${totalSemanaAtualPendente.toFixed(2)}</div>
            <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>Acumulando desde {fmtDiaMesCurto(segundaAtualEmpFixa)} — só vira cobrança na próxima segunda-feira</div>
          </Card>
        </>
      ) : (
        <Card style={{marginBottom:14,background:"#0d2a4a",border:"1px solid #60a5fa"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
            <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1}}>📆 Falta repassar (tudo pendente)</div>
            {carregandoSemana && <span style={{color:"#6b7280",fontSize:11}}>⏳</span>}
          </div>
          <div style={{color:totalSemana>0?"#60a5fa":"#34d399",fontSize:32,fontWeight:900}}>R${totalSemana.toFixed(2)}</div>
          {totalSemana>0 ? (
            <div style={{color:"#6b7280",fontSize:12,marginTop:2}}>{entregasSemana.length} entrega{entregasSemana.length!==1?"s":""} ainda pendente{entregasSemana.length!==1?"s":""} no total</div>
          ) : (
            <div style={{color:"#34d399",fontSize:12,marginTop:2}}>✅ {todasEntregasSemana.length>0 ? "Tudo pago" : "Nenhuma entrega registrada"}</div>
          )}
          {totalSemana>0 && <CartaoPix/>}
        </Card>
      )}

      {/* Lista das entregas do dia selecionado — cliente, bairro e valor */}
      {entregasDia.length>0 && (
        <Card style={{marginBottom:14}}>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>Entregas de {dataFmt}</div>
          {entregasDia.map(e=>(
            <div key={e.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,padding:"9px 0",borderBottom:"1px solid #1f2937"}}>
              {/* Atualizado em 12/10/2026: o histórico passou a mostrar QUAL
                  MOTOBOY fez a entrega e a hora do pedido — antes só tinha
                  cliente e bairro, e quando surgia dúvida sobre uma entrega o
                  estabelecimento não conseguia ver quem tinha feito. */}
              <div style={{minWidth:0,flex:1}}>
                <div>
                  <span style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{e.clienteNome}</span>
                  <span style={{color:"#34d399",fontSize:12,marginLeft:8}}>📍 {e.bairro}</span>
                </div>
                <div style={{color:"#9ca3af",fontSize:12,marginTop:2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>
                  🏍️ <span style={{color:"#d1d5db",fontWeight:600}}>{e.motoboyNome && e.motoboyNome!=="—" ? e.motoboyNome : "Motoboy não identificado"}</span>
                </div>
                <div style={{color:"#6b7280",fontSize:11,marginTop:3,lineHeight:1.5}}>
                  {e.hora && <>🕐 chamou {e.hora}</>}
                  {e.horaAceite && (e.adicionadoCorrida
                    ? <> · entrou numa corrida que o motoboy já estava fazendo</>
                    : <> · aceitou {e.horaAceite}</>)}
                  {e.horaChegou && <> · chegou na loja {e.horaChegou}</>}
                  {e.horaSaida && <> · saiu {e.horaSaida}</>}
                  {e.horaEntrega && <> · entregou {e.horaEntrega}</>}
                </div>
                <div style={{marginTop:4}}><ProvaCobranca e={e}/></div>
                {(e.minutosAteChegar!=null || e.minutosNaLoja!=null || e.minutosAteCliente!=null) && (
                  <div style={{color:"#6b7280",fontSize:11,lineHeight:1.5}}>
                    {e.minutosAteChegar!=null && <>🏪 até chegar <b style={{color:"#d1d5db"}}>{formatarDuracaoHist(e.minutosAteChegar)}</b></>}
                    {e.minutosAteChegar!=null && e.minutosNaLoja!=null && " · "}
                    {e.minutosNaLoja!=null && <>⏳ no balcão <b style={{color:"#d1d5db"}}>{formatarDuracaoHist(e.minutosNaLoja)}</b></>}
                    {(e.minutosAteChegar!=null || e.minutosNaLoja!=null) && e.minutosAteCliente!=null && " · "}
                    {e.minutosAteCliente!=null && <>🚀 até o cliente <b style={{color:"#d1d5db"}}>{formatarDuracaoHist(e.minutosAteCliente)}</b></>}
                  </div>
                )}
                {(e.minutosEspera!=null || e.minutosMotoboy!=null) && (
                  <div style={{color:"#6b7280",fontSize:11,lineHeight:1.5}}>
                    {e.minutosEspera!=null && <>⏳ esperou motoboy <b style={{color:"#d1d5db"}}>{formatarDuracaoHist(e.minutosEspera)}</b></>}
                    {e.minutosEspera!=null && e.minutosMotoboy!=null && " · "}
                    {e.minutosMotoboy!=null && <>🏍️ aceite → entrega <b style={{color:"#d1d5db"}}>{formatarDuracaoHist(e.minutosMotoboy)}</b></>}
                  </div>
                )}
              </div>
              <span style={{textAlign:"right",flexShrink:0}}>
                <span style={{color:"#60a5fa",fontWeight:700,fontSize:13,display:"block"}}>R${e.taxa}</span>
                {e.pagoComSaldo && <span style={{color:"#34d399",fontSize:10,fontWeight:800}}>💰 Paga com crédito</span>}
              </span>
            </div>
          ))}
        </Card>
      )}

      {/* Lista de todos os dias com entrega — clique pra ver o total daquele dia */}
      {diasOrdenados.length>0 && (
        <Card style={{marginBottom:14}}>
          <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>📅 Dias anteriores</div>
          {diasOrdenados.slice(0,30).map(([data,info])=>{
            const dFmt = new Date(data+"T12:00:00").toLocaleDateString("pt-BR");
            const sel = data===dataSelecionada;
            const status = statusDoDia(data);
            return (
              <div key={data} onClick={()=>setDataSelecionada(data)}
                style={{display:"flex",justifyContent:"space-between",alignItems:"center",background:sel?"#0d3d2e":"#0f172a",border:sel?"1px solid #34d399":"1px solid #1f2937",borderRadius:8,padding:"9px 14px",marginBottom:6,cursor:"pointer",flexWrap:"wrap",gap:6}}>
                <span style={{color:sel?"#34d399":"#d1d5db",fontSize:13,fontWeight:600}}>{dFmt}</span>
                <span style={{color:"#6b7280",fontSize:12}}>{info.qtd} entrega{info.qtd!==1?"s":""}</span>
                <span style={{color:"#60a5fa",fontWeight:700,fontSize:14}}>R${info.total.toFixed(2)}</span>
                {status==="pago" && <Tag label="✅ Pago" cor="#34d399"/>}
                {status==="pendente" && <Tag label="⏳ Pendente" cor="#fbbf24"/>}
              </div>
            );
          })}
        </Card>
      )}

      {/* Resumo financeiro — sempre do período selecionado no seletor de mês acima */}
      <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:14}}>
        <div style={{background:"#0f172a",border:"1px solid #1e293b",borderRadius:10,padding:"14px 18px",flex:1,minWidth:130}}>
          <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:5}}>Total do período</div>
          <div style={{color:"#60a5fa",fontSize:22,fontWeight:800}}>R${totalTaxas}</div>
          <div style={{color:"#6b7280",fontSize:11,marginTop:3}}>em taxas de entrega</div>
        </div>
        <div style={{background:"#0f172a",border:"1px solid #1e293b",borderRadius:10,padding:"14px 18px",flex:1,minWidth:130}}>
          <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:5}}>Entregas no período</div>
          <div style={{color:"#34d399",fontSize:22,fontWeight:800}}>{todos.filter(e=>e.status==="Entregue").length}</div>
        </div>
      </div>

      <div style={{color:"#4b5563",fontSize:11,marginBottom:10}}>💡 O valor de cada entrega abaixo é o que o cliente pagou de taxa — e é esse mesmo valor que você repassa pra plataforma.</div>

      <div style={{display:"flex",gap:6,marginBottom:12}}>
        {["Todos","Entregue","Cancelada"].map(f=>(
          <button key={f} onClick={()=>setFiltro(f)} style={{padding:"6px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:12,background:filtro===f?"#0d3d2e":"#1f2937",border:filtro===f?"1px solid #34d399":"1px solid #374151",color:filtro===f?"#34d399":"#6b7280"}}>{f}</button>
        ))}
      </div>

      <div>
        {lista.map(e=>{
          const pg = PG[e.pagamento]||{icon:"•",cor:"#9ca3af",label:e.pagamento};
          const entregue = e.status==="Entregue";
          return (
            <div key={e.id} style={{background:"#111827",border:`1px solid ${entregue?"#1f2937":"#3d1010"}`,borderRadius:10,padding:"14px 16px",marginBottom:10}}>
              {/* Linha 1: Status + Taxa */}
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
                <span style={{background:entregue?"#0d3d2e":"#3d1010",color:entregue?"#34d399":"#f87171",padding:"3px 10px",borderRadius:20,fontSize:11,fontWeight:700}}>
                  {entregue?"✅ Entregue":"❌ Cancelada"}
                </span>
                <div style={{textAlign:"right"}}>
                  <div style={entregue?{color:"#fbbf24",fontWeight:900,fontSize:18}:{color:"#6b7280",fontWeight:700,fontSize:16,textDecoration:"line-through"}}>R${e.taxa}</div>
                  {!entregue && <div style={{color:"#9ca3af",fontSize:10,fontWeight:700}}>sem cobrança</div>}
                  {entregue && e.pagoComSaldo && <div style={{color:"#34d399",fontSize:10,fontWeight:800}}>💰 Paga com crédito</div>}
                  <div style={{color:pg.cor,fontSize:11,fontWeight:700}}>{pg.icon} {pg.label}</div>
                </div>
              </div>
              {/* Linha 2: Cliente + Bairro */}
              <div style={{marginBottom:6}}>
                <div style={{color:"#f9fafb",fontWeight:700,fontSize:14}}>{e.clienteNome}</div>
                <div style={{color:"#34d399",fontSize:12,marginTop:2}}>📍 {e.bairro}</div>
              </div>
              {/* Linha 3: Motoboy */}
              {e.motoboyNome && <div style={{color:"#9ca3af",fontSize:12,marginBottom:6}}>🏍️ {e.motoboyNome}</div>}
              <ProvaCobranca e={e}/>
              {/* Adicionado em 24/09/2026 a pedido do Alessandro: mostra o
                  motivo do cancelamento pro estabelecimento consultar depois
                  — antes só aparecia num aviso rápido na hora, sem ficar
                  registrado pra consulta posterior. */}
              {e.cancelamentoCobrado && (
                <div style={{background:"#3d2a08",borderRadius:8,padding:"6px 10px",marginBottom:6,color:"#fbbf24",fontSize:12,fontWeight:700}}>
                  ⚠️ Cancelada com taxa de cancelamento{e.taxaOriginal ? ` (pedido era R$${e.taxaOriginal})` : ""}
                </div>
              )}
              {!entregue && e.motivo && (
                <div style={{background:"#3d1010",borderRadius:8,padding:"6px 10px",marginBottom:6}}>
                  <div style={{color:"#f87171",fontSize:11,fontWeight:700}}>Motivo do cancelamento:</div>
                  <div style={{color:"#fca5a5",fontSize:12,marginTop:1}}>{e.motivo}</div>
                </div>
              )}
              {/* Linha 4: Datas e horários */}
              <div style={{display:"flex",gap:12,flexWrap:"wrap",borderTop:"1px solid #1f2937",paddingTop:8,marginTop:4}}>
                <div style={{fontSize:11,color:"#6b7280"}}>📅 {e.data}</div>
                {e.horaSaida && <div style={{fontSize:11,color:"#fbbf24"}}>🚀 Saiu: {e.horaSaida}</div>}
                {e.horaEntrega && <div style={{fontSize:11,color:"#34d399"}}>✅ Entregue: {e.horaEntrega}</div>}
              </div>
            </div>
          );
        })}
        {lista.length===0 && <div style={{textAlign:"center",padding:30,color:"#4b5563",background:"#111827",borderRadius:10}}>Nenhum registro.</div>}
      </div>
    </div>
  );
}

// ─── CLIENTES SALVOS ──────────────────────────────────────────────────────────
function ClientesSalvos({ clientes, setClientes, empresaId }) {
  const [busca, setBusca] = useState("");
  const [editId, setEditId] = useState(null);
  const [modalCad, setModalCad] = useState(false);
  const [form, setForm] = useState({nome:"",tel:"",endereco:{rua:"",num:"",bairro:"",ref:"",mapa:""}});
  const [erro, setErro] = useState("");

  const filtrados = clientes.filter(c=>!busca||normalizarTexto(c.nome).includes(normalizarTexto(busca))||c.tel.includes(busca));
  const editCli = editId ? clientes.find(c=>c.id===editId) : null;
  // Telefone obrigatório aqui no cadastro — é o lugar certo pra essa exigência,
  // diferente da tela de Nova Entrega (onde só atrapalhava a busca do cliente).
  const telFormValido = ehIfoodTel(form.tel) || !!(form.tel && form.tel.trim() && form.tel.replace(/\D/g,"").length>=8);

  function abrirEdicao(c) { setEditId(c.id); setForm({nome:c.nome,tel:c.tel,endereco:{rua:c.rua||"",num:c.num||"",bairro:c.bairro||"",ref:c.ref||"",mapa:(c.lat!=null&&c.lng!=null)?`${c.lat}, ${c.lng}`:""}}); }

  // Lê o campo "Localização exata" do formulário: vazio = sem localização; link válido
  // = coordenadas; link que não dá pra entender (ou de fora de Ilhabela) = erro.
  function lerLocalizacaoForm() {
    const txt = (form.endereco.mapa || "").trim();
    if (!txt) return { ok: true, lat: null, lng: null };
    const c = extrairCoordenadasMaps(txt);
    if (c && !c.fora) return { ok: true, lat: c.lat, lng: c.lng };
    if (c && c.fora) return { ok: false, erro: "Essa localização está fora de Ilhabela. Confira o link." };
    return { ok: false, erro: "Não consegui ler a localização. Cole o link completo do Google Maps (que tem as coordenadas, ex.: maps.google.com/?q=-23.81,-45.35) ou as coordenadas \"-23.81235, -45.352342\". Links curtos (maps.app.goo.gl) não funcionam: abra o link e copie o endereço da barra." };
  }

  async function salvar() {
    if (!(form.endereco.bairro||"").trim()) {
      setErro("Preencha o bairro do cliente. Ele é obrigatório: é o bairro que o motoboy vê para achar a rua.");
      return;
    }
    const loc = lerLocalizacaoForm();
    if (!loc.ok) { setErro(loc.erro); return; }
    const { error } = await supabase.from("clientes").update({
      nome: form.nome,
      telefone: form.tel,
      rua: form.endereco.rua,
      numero: form.endereco.num,
      bairro: form.endereco.bairro,
      referencia: form.endereco.ref,
      latitude: loc.lat,
      longitude: loc.lng,
    }).eq("id", editId);
    if (error) { setErro("Erro ao salvar: " + error.message); return; }
    setClientes(p=>p.map(c=>c.id===editId?{...c,nome:form.nome,tel:form.tel,rua:form.endereco.rua,num:form.endereco.num,bairro:form.endereco.bairro,ref:form.endereco.ref,lat:loc.lat,lng:loc.lng}:c));
    setEditId(null);
    setErro("");
  }

  async function excluir(id) {
    await supabase.from("clientes").delete().eq("id", id);
    setClientes(p=>p.filter(c=>c.id!==id));
  }

  const FORM_VAZIO = {nome:"",tel:"",endereco:{rua:"",num:"",bairro:"",ref:"",mapa:""}};

  function abrirCadastro() { setForm(FORM_VAZIO); setErro(""); setModalCad(true); }

  async function cadastrar() {
    if (!empresaId) {
      setErro("Ainda carregando seus dados — aguarde alguns segundos e tente novamente.");
      return;
    }
    if (!form.nome.trim() || !form.endereco.rua.trim() || !form.endereco.num.trim()) return;
    if (!form.endereco.bairro.trim()) {
      setErro("Preencha o bairro do cliente. Ele é obrigatório: é o bairro que o motoboy vê para achar a rua.");
      return;
    }
    if (!telFormValido) {
      setErro("Preencha o telefone/WhatsApp do cliente — é obrigatório, o motoboy precisa desse número pra fazer a entrega.");
      return;
    }
    const loc = lerLocalizacaoForm();
    if (!loc.ok) { setErro(loc.erro); return; }
    const { data, error } = await supabase.from("clientes").insert({
      empresario_id: empresaId,
      nome: form.nome,
      telefone: form.tel,
      rua: form.endereco.rua,
      numero: form.endereco.num,
      bairro: form.endereco.bairro,
      referencia: form.endereco.ref,
      ...(loc.lat != null ? { latitude: loc.lat, longitude: loc.lng } : {}),
    }).select().single();
    if (error) {
      setErro("Erro ao salvar cliente: " + error.message);
      return;
    }
    if (data) {
      setClientes(p=>[...p, {id:data.id, nome:data.nome, tel:data.telefone, rua:data.rua, num:data.numero, bairro:data.bairro, ref:data.referencia, lat:data.latitude ?? null, lng:data.longitude ?? null}]);
    }
    setModalCad(false); setForm(FORM_VAZIO); setErro("");
  }

  return (
    <div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14,flexWrap:"wrap",gap:10}}>
        <div>
          <div style={{color:"#34d399",fontWeight:800,fontSize:20}}>👤 Clientes Salvos</div>
          <div style={{color:"#6b7280",fontSize:13}}>{clientes.length} clientes · endereços salvos automaticamente</div>
        </div>
        <div style={{display:"flex",gap:8}}>
          <input value={busca} onChange={e=>setBusca(e.target.value)} placeholder="🔍 Buscar..."
            style={{background:"#0f172a",border:"1px solid #374151",borderRadius:8,color:"#f9fafb",padding:"8px 14px",fontSize:13,outline:"none",width:180}}/>
          <Btn onClick={abrirCadastro} disabled={!empresaId}>+ Novo Cliente</Btn>
        </div>
      </div>

      {!empresaId && (
        <div style={{background:"#1a1000",border:"1px solid #f59e0b",borderRadius:8,padding:"10px 14px",marginBottom:12,color:"#fbbf24",fontSize:13}}>
          ⏳ Carregando seus dados... aguarde alguns segundos.
        </div>
      )}

      {filtrados.map(c=>(
        <Card key={c.id} style={{marginBottom:10,padding:"14px 18px"}}>
          <div style={{display:"flex",alignItems:"center",gap:14,flexWrap:"wrap"}}>
            <div style={{flex:1,minWidth:150}}>
              <div style={{color:"#f9fafb",fontWeight:700,fontSize:14}}>{c.nome}</div>
              {ehIfoodTel(c.tel)
                ? <span style={{color:"#fbbf24",fontSize:12,fontWeight:700}}>📦 iFood / app (sem WhatsApp)</span>
                : <a href={`https://wa.me/55${c.tel?.replace(/\D/g,"")}`} target="_blank" rel="noreferrer"
                style={{color:"#34d399",textDecoration:"none",fontSize:12}}>💬 {c.tel}</a>}
            </div>
            <div style={{flex:2,minWidth:180}}>
              <div style={{color:"#d1d5db",fontSize:13}}>{c.rua}, {c.num} — <span style={{color:"#34d399"}}>{c.bairro}</span></div>
              {c.ref && <div style={{color:"#fbbf24",fontSize:11,marginTop:2}}>📌 {c.ref}</div>}
            </div>
            <div style={{display:"flex",gap:6}}>
              <Btn small cor="cinza" onClick={()=>abrirEdicao(c)}>✏️ Editar</Btn>
              <Btn small cor="perigo" onClick={()=>excluir(c.id)}>🗑️</Btn>
            </div>
          </div>
        </Card>
      ))}

      {filtrados.length===0 && <Card><div style={{color:"#4b5563",textAlign:"center",padding:20}}>Nenhum cliente encontrado.</div></Card>}

      {/* Modal cadastrar novo cliente */}
      {modalCad && (
        <Overlay onClose={()=>setModalCad(false)} maxW={440}>
          <OvHeader titulo="+ Cadastrar Novo Cliente" onClose={()=>setModalCad(false)}/>
          {erro && <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px",marginBottom:12,color:"#f87171",fontSize:13}}>{erro}</div>}
          <Inp label="Nome completo *" value={form.nome} onChange={v=>setForm(f=>({...f,nome:v}))} placeholder="Ex: João da Silva"/>
          <label style={{display:"flex",alignItems:"center",gap:8,background:"#0f172a",border:"1px solid #1f2937",borderRadius:8,padding:"9px 12px",marginBottom:8,cursor:"pointer"}}>
            <input type="checkbox" checked={ehIfoodTel(form.tel)} onChange={e=>setForm(f=>({...f,tel:e.target.checked?"iFood":""}))}/>
            <span style={{color:"#d1d5db",fontSize:12,fontWeight:700}}>Cliente de iFood / app (não tenho o WhatsApp dele)</span>
          </label>
          {ehIfoodTel(form.tel)
            ? <div style={{color:"#9ca3af",fontSize:12,marginBottom:8}}>📦 Sem telefone: o pedido sai sem código de entrega e o motoboy não verá botão de WhatsApp.</div>
            : <Inp label="Telefone / WhatsApp *" value={form.tel} onChange={v=>setForm(f=>({...f,tel:v}))} placeholder="(12) 99999-0000"/>}
          {!telFormValido && form.tel && <div style={{color:"#f87171",fontSize:11,marginTop:-4,marginBottom:6}}>⚠️ Número incompleto</div>}
          <Divider/>
          <STitle>Endereço</STitle>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:3}}><Inp label="Rua / Avenida *" value={form.endereco.rua} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,rua:v}}))}/></div>
            <div style={{flex:1}}><Inp label="Nº *" value={form.endereco.num} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,num:v}}))}/></div>
          </div>
          <Inp label="Bairro *" value={form.endereco.bairro} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,bairro:v}}))} placeholder="Ex: Perequê, Vila, Feiticeira, Siriúba..." hint="Digite o bairro do cliente"/>
          <Inp label="Ponto de referência" value={form.endereco.ref} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,ref:v}}))}
            placeholder="Ex: Casa azul, portão de ferro, próximo ao mercado..."
            hint="Ajuda o motoboy a encontrar mais rápido"/>
          <Inp label="📍 Localização exata (opcional)" value={form.endereco.mapa||""} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,mapa:v}}))}
            placeholder="Cole aqui o link do Google Maps que o cliente mandar"
            hint="Use quando o Google não achar a rua. Peça pro cliente enviar a localização pelo WhatsApp e cole o link. A taxa passa a ser calculada até esse ponto exato."/>
          {/* Preview */}
          {form.nome && form.endereco.rua && form.endereco.num && (
            <div style={{background:"#0f172a",borderRadius:8,padding:"10px 14px",marginBottom:10}}>
              <div style={{color:"#9ca3af",fontSize:11,marginBottom:4}}>Como ficará salvo:</div>
              <div style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{form.nome}</div>
              <div style={{color:"#d1d5db",fontSize:12,marginTop:2}}>{form.endereco.rua}, {form.endereco.num} — <span style={{color:"#34d399"}}>{form.endereco.bairro}</span></div>
              {form.endereco.ref && <div style={{color:"#fbbf24",fontSize:11,marginTop:2}}>📌 {form.endereco.ref}</div>}
            </div>
          )}
          <div style={{display:"flex",gap:8,marginTop:8}}>
            <Btn onClick={cadastrar} full disabled={!form.nome.trim()||!form.endereco.rua.trim()||!form.endereco.num.trim()||!telFormValido||!empresaId}>
              💾 Salvar Cliente
            </Btn>
            <Btn cor="cinza" onClick={()=>setModalCad(false)}>Cancelar</Btn>
          </div>
        </Overlay>
      )}

      {editId && editCli && (
        <Overlay onClose={()=>setEditId(null)} maxW={440}>
          <OvHeader titulo="✏️ Editar Cliente" onClose={()=>setEditId(null)}/>
          {erro && <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"10px 14px",marginBottom:12,color:"#f87171",fontSize:13}}>{erro}</div>}
          <Inp label="Nome" value={form.nome} onChange={v=>setForm(f=>({...f,nome:v}))}/>
          <Inp label="Telefone" value={form.tel} onChange={v=>setForm(f=>({...f,tel:v}))}/>
          <Divider/>
          <STitle>Endereço</STitle>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:3}}><Inp label="Rua" value={form.endereco.rua} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,rua:v}}))}/></div>
            <div style={{flex:1}}><Inp label="Nº" value={form.endereco.num} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,num:v}}))}/></div>
          </div>
          <Inp label="Bairro *" value={form.endereco.bairro} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,bairro:v}}))} placeholder="Ex: Perequê, Vila, Feiticeira..."/>
          <Inp label="Referência" value={form.endereco.ref} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,ref:v}}))} placeholder="Casa de cor, portão..."/>
          <Inp label="📍 Localização exata (opcional)" value={form.endereco.mapa||""} onChange={v=>setForm(f=>({...f,endereco:{...f.endereco,mapa:v}}))}
            placeholder="Link do Google Maps ou coordenadas"
            hint="Use quando o Google não achar a rua. Apague o campo para voltar ao cálculo pelo endereço."/>
          <div style={{display:"flex",gap:8,marginTop:8}}>
            <Btn onClick={salvar} full>Salvar</Btn>
            <Btn cor="cinza" onClick={()=>setEditId(null)}>Cancelar</Btn>
          </div>
        </Overlay>
      )}
    </div>
  );
}

// ─── BLOQUEIO POR LIMITE DE 40 ENTREGAS/MÊS ──────────────────────────────────
// Tela mostrada no lugar de "Nova Entrega" quando o estabelecimento não está em
// nenhum plano pago (nem grátis, nem mensalidade em dia) e já bateu o limite
// mensal. Pede pra escolher um dos dois planos e mandar o comprovante pro suporte.
// ─── CARTÃO DE PAGAMENTO PIX (copiar/colar rápido) ────────────────────────────
// Mostra a chave PIX da MotoFast com um botão "Copiar", pra o empresário nunca
// mais precisar pedir a chave por WhatsApp — ela já fica ali do lado do valor
// que ele deve, tanto no card semanal quanto no diário.
function CartaoPix() {
  const [copiado, setCopiado] = useState(false);
  function copiar() {
    navigator.clipboard.writeText(PIX_MOTOFAST.chave)
      .then(()=>{ setCopiado(true); setTimeout(()=>setCopiado(false), 2500); })
      .catch(()=>{});
  }
  return (
    <div style={{background:"#0f172a",border:"1px solid #34d399",borderRadius:8,padding:"10px 14px",marginTop:10}}>
      <div style={{color:"#9ca3af",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:5}}>💠 Pagar com Pix</div>
      <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
        <div style={{flex:1,minWidth:160}}>
          <div style={{color:"#f9fafb",fontWeight:700,fontSize:12,wordBreak:"break-all"}}>{PIX_MOTOFAST.chave}</div>
          <div style={{color:"#6b7280",fontSize:11,marginTop:2}}>{PIX_MOTOFAST.nome} — {PIX_MOTOFAST.banco}</div>
        </div>
        <button onClick={copiar} style={{background:copiado?"#0d3d2e":"#10b981",border:"none",borderRadius:6,color:"#fff",padding:"7px 14px",fontWeight:700,fontSize:12,cursor:"pointer",whiteSpace:"nowrap"}}>
          {copiado ? "✅ Copiado!" : "📋 Copiar chave"}
        </button>
      </div>
    </div>
  );
}

function BloqueioLimiteEntregas({ empresa }) {
  return (
    <Card style={{textAlign:"center",padding:"32px 24px",border:"1px solid #f59e0b"}}>
      <div style={{fontSize:56,marginBottom:12}}>🔒</div>
      <div style={{color:"#f59e0b",fontWeight:900,fontSize:22,marginBottom:10}}>
        Limite de {LIMITE_ENTREGAS_MES} entregas atingido
      </div>
      <div style={{color:"#9ca3af",fontSize:14,lineHeight:1.7,marginBottom:20,textAlign:"left",maxWidth:480,margin:"0 auto 20px"}}>
        Você já usou suas <strong style={{color:"#f9fafb"}}>{LIMITE_ENTREGAS_MES} entregas grátis</strong> este mês. Pra continuar solicitando motoboy, escolha um dos planos abaixo:
      </div>
      <div style={{display:"flex",gap:12,flexWrap:"wrap",justifyContent:"center",marginBottom:20}}>
        <div style={{background:"#0f172a",border:"1px solid #34d399",borderRadius:12,padding:"16px 20px",flex:1,minWidth:180,maxWidth:220}}>
          <div style={{color:"#34d399",fontWeight:900,fontSize:20}}>R$95</div>
          <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>toda segunda-feira</div>
        </div>
        <div style={{background:"#0f172a",border:"1px solid #60a5fa",borderRadius:12,padding:"16px 20px",flex:1,minWidth:180,maxWidth:220}}>
          <div style={{color:"#60a5fa",fontWeight:900,fontSize:20}}>R$380</div>
          <div style={{color:"#9ca3af",fontSize:12,marginTop:2}}>uma vez por mês</div>
        </div>
      </div>
      <div style={{background:"#111827",border:"1px solid #1f2937",borderRadius:10,padding:"16px 20px",marginBottom:20,textAlign:"left",maxWidth:420,margin:"0 auto 20px"}}>
        <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>💠 Chave Pix pra pagamento</div>
        <div style={{color:"#f9fafb",fontWeight:700,fontSize:14,wordBreak:"break-all"}}>{PIX_MOTOFAST.chave}</div>
        <div style={{color:"#6b7280",fontSize:12,marginTop:6}}>{PIX_MOTOFAST.nome} — {PIX_MOTOFAST.banco}</div>
      </div>
      <div style={{color:"#9ca3af",fontSize:13,lineHeight:1.6,marginBottom:20}}>
        Depois de escolher o plano e fazer o Pix, manda o comprovante pro suporte MotoFast — assim que recebermos, liberamos seu acesso com o plano certo.
      </div>
      <a href={`https://wa.me/${SUPORTE_TEL}?text=${encodeURIComponent(`Olá! Sou do estabelecimento ${empresa?.nome || ""} e atingi o limite de ${LIMITE_ENTREGAS_MES} entregas. Quero escolher um plano e mandar o comprovante do Pix.`)}`}
        target="_blank" rel="noreferrer"
        style={{display:"inline-flex",alignItems:"center",gap:8,background:"#10b981",borderRadius:10,padding:"14px 24px",textDecoration:"none",fontWeight:700,fontSize:15,color:"#fff"}}>
        💬 Mandar comprovante pro suporte
      </a>
    </Card>
  );
}

// ─── SALDO / RECARGA (19/12/2026) ─────────────────────────────────────────────
// Opção EXTRA: o estabelecimento pode recarregar um saldo (mínimo R$ 15, sem máximo). A recarga é
// manual: pede aqui, paga o Pix e manda o comprovante; a equipe confere e aprova no Admin.
// O combinado de sempre continua valendo: pagar no dia seguinte ou na segunda-feira.
// IMPORTANTE: a aba só aparece pra todo mundo quando SALDO_LIBERADO = true. Enquanto o desconto
// automático na entrega não estiver pronto, fica false (só conta de teste enxerga a aba).
const SALDO_LIBERADO = true;
const RECARGA_MINIMA = 15;
const fmtDataHora = (d) => d ? new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";

function SaldoEmpresario({ empresa }) {
  const [saldo, setSaldo] = useState(null);
  const [extrato, setExtrato] = useState([]);
  const [pendentes, setPendentes] = useState([]);
  const [valor, setValor] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [recemCriada, setRecemCriada] = useState(null);

  async function carregar() {
    if (!empresa?.id) return;
    const [s, ex, rc] = await Promise.all([
      supabase.from("saldo_empresario").select("saldo").eq("empresario_id", empresa.id).maybeSingle(),
      supabase.from("extrato_saldo").select("*").eq("empresario_id", empresa.id).order("criado_em", { ascending: false }).limit(60),
      supabase.from("recargas_empresario").select("*").eq("empresario_id", empresa.id).eq("status", "pendente").order("criado_em", { ascending: false }),
    ]);
    setSaldo(Number(s.data?.saldo || 0));
    setExtrato(ex.data || []);
    setPendentes(rc.data || []);
  }
  useEffect(() => { carregar(); }, [empresa?.id]);

  async function pedirRecarga() {
    setErro("");
    const v = Number(String(valor).replace(",", "."));
    if (!v || v < RECARGA_MINIMA) { setErro(`A recarga mínima é ${fmtR(RECARGA_MINIMA)}.`); return; }
    setEnviando(true);
    const { error } = await supabase.rpc("solicitar_recarga", { p_valor: v });
    setEnviando(false);
    if (error) {
      setErro(/3 pedidos/.test(error.message || "")
        ? "Você já tem 3 pedidos de recarga aguardando aprovação. Envie os comprovantes e aguarde a equipe aprovar."
        : "Não foi possível pedir a recarga agora. Tente de novo em instantes.");
      return;
    }
    setRecemCriada(v);
    setValor("");
    carregar();
  }

  const zap = (v) => `https://wa.me/${SUPORTE_TEL}?text=${encodeURIComponent(`Olá! Sou do estabelecimento ${empresa?.nome || ""}. Fiz o Pix de ${fmtR(v)} para recarregar meu crédito de entregas na MotoFast. Segue o comprovante:`)}`;
  const rotulo = { recarga: "Recarga", entrega: "Entrega", cancelamento: "Cancelamento cobrado", ajuste: "Ajuste" };

  return (
    <div>
      <Card style={{marginBottom:14,border:"1px solid #34d399"}}>
        <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1}}>💰 Seu crédito para entregas</div>
        <div style={{color:"#34d399",fontWeight:900,fontSize:34,marginTop:4}}>{saldo === null ? "..." : fmtR(saldo)}</div>
        <div style={{color:"#6b7280",fontSize:12,marginTop:6,lineHeight:1.6}}>
          Coloque crédito e as entregas concluídas saem dele, sem precisar pagar depois.
          {empresa?.somenteCredito
            ? " Sua loja usa a modalidade de crédito: para chamar o motoboy é preciso ter crédito para a entrega."
            : " Se preferir, você continua podendo pagar no dia seguinte ou na segunda-feira, como sempre."}
        </div>
      </Card>

      <Card style={{marginBottom:14}}>
        <div style={{color:"#f9fafb",fontWeight:800,fontSize:15,marginBottom:10}}>➕ Recarregar crédito</div>
        <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:10}}>
          {[15, 20, 30, 50, 100].map(v => (
            <button key={v} onClick={() => setValor(String(v))}
              style={{padding:"8px 14px",borderRadius:8,cursor:"pointer",fontWeight:700,fontSize:13,
                background:Number(valor) === v ? "#0d3d2e" : "#0f172a",border:Number(valor) === v ? "2px solid #34d399" : "1px solid #374151",color:Number(valor) === v ? "#34d399" : "#d1d5db"}}>
              {fmtR(v)}
            </button>
          ))}
        </div>
        <Inp label={`Ou digite outro valor (mínimo ${fmtR(RECARGA_MINIMA)}, sem máximo)`} value={valor} onChange={setValor} placeholder="Ex: 150"/>
        {erro && <div style={{background:"#3d1010",border:"1px solid #ef4444",borderRadius:8,padding:"8px 12px",marginBottom:10,color:"#f87171",fontSize:13}}>{erro}</div>}
        <Btn onClick={pedirRecarga} disabled={enviando || !valor}>{enviando ? "Enviando..." : "Recarregar crédito"}</Btn>

        {recemCriada && (
          <div style={{marginTop:14,background:"#0f172a",border:"1px solid #34d399",borderRadius:10,padding:"14px 16px"}}>
            <div style={{color:"#34d399",fontWeight:800,fontSize:14,marginBottom:6}}>✅ Pedido de recarga de {fmtR(recemCriada)} criado</div>
            <div style={{color:"#d1d5db",fontSize:13,lineHeight:1.7}}>
              1) Faça o Pix de <b>{fmtR(recemCriada)}</b> para a chave abaixo.<br/>
              2) Mande o <b>comprovante</b> pelo WhatsApp (obrigatório, é com ele que a equipe libera seu crédito).
            </div>
            <CartaoPix/>
            <a href={zap(recemCriada)} target="_blank" rel="noreferrer"
              style={{display:"inline-block",marginTop:12,background:"#10b981",borderRadius:8,padding:"10px 18px",textDecoration:"none",fontWeight:700,fontSize:14,color:"#fff"}}>
              💬 Enviar comprovante no WhatsApp
            </a>
          </div>
        )}
      </Card>

      {pendentes.length > 0 && (
        <Card style={{marginBottom:14,border:"1px solid #f59e0b"}}>
          <div style={{color:"#f59e0b",fontWeight:800,fontSize:14,marginBottom:8}}>⏳ Aguardando aprovação da equipe</div>
          {pendentes.map(r => (
            <div key={r.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,flexWrap:"wrap",padding:"8px 0",borderTop:"1px solid #1f2937"}}>
              <div style={{color:"#f9fafb",fontSize:13}}><b>{fmtR(r.valor)}</b> <span style={{color:"#6b7280"}}>· pedido em {fmtDataHora(r.criado_em)}</span></div>
              <a href={zap(r.valor)} target="_blank" rel="noreferrer" style={{color:"#34d399",fontSize:12,fontWeight:700}}>Enviar comprovante</a>
            </div>
          ))}
          <div style={{color:"#6b7280",fontSize:11,marginTop:6}}>Assim que a equipe conferir o comprovante, o crédito entra aqui.</div>
        </Card>
      )}

      <Card>
        <div style={{color:"#f9fafb",fontWeight:800,fontSize:15,marginBottom:10}}>📒 Movimentações do crédito</div>
        {extrato.length === 0 && <div style={{color:"#6b7280",fontSize:13}}>Nenhuma movimentação de crédito ainda.</div>}
        {extrato.map(x => (
          <div key={x.id} style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,padding:"8px 0",borderTop:"1px solid #1f2937"}}>
            <div>
              <div style={{color:"#f9fafb",fontSize:13,fontWeight:600}}>{rotulo[x.tipo] || x.tipo}{x.descricao ? ` · ${x.descricao}` : ""}</div>
              <div style={{color:"#6b7280",fontSize:11}}>{fmtDataHora(x.criado_em)} · crédito depois: {fmtR(x.saldo_apos)}</div>
            </div>
            <div style={{color:Number(x.valor) >= 0 ? "#34d399" : "#f87171",fontWeight:800,fontSize:14,whiteSpace:"nowrap"}}>{Number(x.valor) >= 0 ? "+" : "−"}{fmtR(Math.abs(x.valor))}</div>
          </div>
        ))}
      </Card>
    </div>
  );
}

// ─── AVISO DE CRÉDITO NA TELA "NOVA ENTREGA" (20/12/2026) ─────────────────────
// Só informa, nunca bloqueia nem pergunta nada. Verde: o crédito cobre a entrega inteira.
// Laranja: não cobre — pode chamar normalmente e paga no plano da loja (dia seguinte ou segunda).
// Só aparece pra loja que já usou crédito (saldo > 0 ou algum lançamento no extrato) e só quando
// a funcionalidade está liberada (SALDO_LIBERADO) ou a loja é de teste. O valor é uma PREVISÃO:
// o desconto de verdade acontece quando a entrega é concluída.
// ─── AVISO DE FECHAMENTO (24/12/2026) ─────────────────────────────────────────
// Lê a tabela periodos_fechamento (o Admin/SQL cadastra os períodos). Antes do horário de
// fechar, mostra faixa + janela grande avisando para adiantar os chamados; durante o período
// mostra "plataforma fechada". Quem de fato recusa o pedido é o banco (trigger
// trg_aa_bloquear_fechamento, erro PLATAFORMA_FECHADA) — esta tela só avisa.
// A imagem /fim-de-ano-2026.png (pasta public) é opcional: se não existir, some sozinha.
function fmtHoraFech(iso) {
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t) => p.find(x => x.type === t)?.value || "";
  return { data: `${g("day")}/${g("month")}`, hora: g("minute") === "00" ? `${Number(g("hour"))}h` : `${Number(g("hour"))}h${g("minute")}` };
}
function AvisoFechamento({ empresa }) {
  const [periodos, setPeriodos] = useState([]);
  const [agora, setAgora] = useState(Date.now());
  const [visto, setVisto] = useState(true);
  const [semImagem, setSemImagem] = useState(false);

  useEffect(() => {
    if (!empresa?.id) return;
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
  }, [empresa?.id]);

  const ativo = periodos.find(p => agora >= new Date(p.inicio).getTime() && agora < new Date(p.fim).getTime());
  const proximo = periodos.find(p => agora < new Date(p.inicio).getTime() && agora >= new Date(p.aviso_a_partir_de || p.inicio).getTime());
  const p = ativo || proximo;
  const chave = p ? `aviso_fech_${p.id}_${ativo ? "f" : "a"}` : null;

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
  const titulo = ativo ? "⏸️ MotoFast fechada para novos chamados" : `⏰ Às ${fechaEm.hora} de ${fechaEm.data} a MotoFast para de receber chamados`;
  const adiante = ativo
    ? `Voltamos a receber chamados em ${reabreEm.data}, a partir das ${reabreEm.hora}.`
    : `Chame seus motoboys antes das ${fechaEm.hora}: no horário em ponto ninguém consegue chamar. Faltam ${faltamTxt}.`;
  const cor = ativo ? "#ef4444" : "#f59e0b";

  function fechar() {
    try { sessionStorage.setItem(chave, "1"); } catch (e) {}
    setVisto(true);
  }

  return (
    <>
      <div style={{background: ativo ? "#3d1010" : "#2a1a00", borderBottom: `2px solid ${cor}`, padding: "12px 20px"}}>
        <div style={{maxWidth: 900, margin: "0 auto"}}>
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
              : <div style={{color: "#9ca3af", fontSize: 13, marginTop: 10, lineHeight: 1.6}}>Horário de fim de ano: no dia {fechaEm.data} a MotoFast atende até as {fechaEm.hora}. Depois disso fechamos para o feriado e voltamos em {reabreEm.data}, a partir das {reabreEm.hora}. Boas festas! Equipe MotoFast.</div>}
            <button onClick={fechar} style={{marginTop: 18, width: "100%", background: "#10b981", color: "#fff", border: "none", borderRadius: 10, padding: "12px 0", fontWeight: 800, fontSize: 15, cursor: "pointer"}}>
              Entendi
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// Modo "só com crédito" (22/12/2026): o banco recusa o pedido (erro CREDITO_INSUFICIENTE)
// quando a loja está nesse modo e o crédito não cobre a entrega.
function erroCreditoInsuficiente(erro) {
  return !!erro && /CREDITO_INSUFICIENTE/.test(String(erro.message || ""));
}
function erroPlataformaFechada(erro) {
  const m = String(erro?.message || "");
  const i = m.indexOf("PLATAFORMA_FECHADA:");
  return i >= 0 ? m.slice(i + "PLATAFORMA_FECHADA:".length).trim() : null;
}
const MSG_CREDITO_INSUFICIENTE =
  "💰 Crédito insuficiente\n\nSua loja usa a modalidade de crédito: para chamar o motoboy é preciso ter crédito para esta entrega.\n\nO crédito também fica reservado para as entregas que você já chamou e ainda não terminaram.\n\nRecarregue na aba Crédito. Quando a equipe confirmar o pagamento, é só chamar de novo.";

function AvisoCredito({ empresa, taxaBase, pagamento, onRecarregar }) {
  const [saldo, setSaldo] = useState(null);
  const [temHistorico, setTemHistorico] = useState(false);
  const [cfg, setCfg] = useState(null);
  const visivel = SALDO_LIBERADO || !!empresa?.contaTeste;

  useEffect(() => {
    if (!visivel || !empresa?.id) return;
    let vivo = true;
    async function ler() {
      const [s, ex] = await Promise.all([
        supabase.from("saldo_empresario").select("saldo").eq("empresario_id", empresa.id).maybeSingle(),
        supabase.from("extrato_saldo").select("id").eq("empresario_id", empresa.id).limit(1),
      ]);
      if (!vivo) return;
      setSaldo(Number(s.data?.saldo || 0));
      setTemHistorico((ex.data || []).length > 0);
    }
    ler();
    buscarCfgTaxas().then(c => { if (vivo) setCfg(c); });
    const t = setInterval(ler, 30000);
    return () => { vivo = false; clearInterval(t); };
  }, [empresa?.id, visivel]);

  if (!visivel || saldo === null || !(taxaBase > 0)) return null;
  const exige = !!empresa?.somenteCredito;
  if (!(saldo > 0) && !temHistorico && !exige) return null;

  const estimativa = +(
    (Number(taxaBase) || 0) + (Number(empresa?.taxaChamado) || 0) +
    valorRetorno(cfg, pagamento) + valorDeslocamento(cfg, empresa)
  ).toFixed(2);
  const cobre = saldo >= estimativa - 0.001;
  const quando = empresa?.planoPagamentoMotoboy === "semanal" ? "na segunda-feira" : "amanhã";

  if (cobre) {
    return (
      <div style={{background:"#0d3d2e",border:"1px solid #34d399",borderRadius:8,padding:"10px 14px",marginBottom:14}}>
        <div style={{color:"#34d399",fontWeight:800,fontSize:13}}>💰 Esta entrega ({fmtR(estimativa)}) sai do seu crédito</div>
        <div style={{color:"#9ca3af",fontSize:12,marginTop:3}}>Seu crédito agora: {fmtR(saldo)} · depois da entrega: {fmtR(saldo - estimativa)}</div>
      </div>
    );
  }
  return (
    <div style={{background:"#2a1a00",border:"1px solid #f59e0b",borderRadius:8,padding:"10px 14px",marginBottom:14}}>
      <div style={{color:"#fbbf24",fontWeight:800,fontSize:13}}>
        {saldo > 0
          ? `💰 Seu crédito (${fmtR(saldo)}) não cobre esta entrega (${fmtR(estimativa)})`
          : "💰 Você está sem crédito"}
      </div>
      <div style={{color:"#d1d5db",fontSize:12,marginTop:3,lineHeight:1.5}}>
        {exige
          ? <>Sua loja usa a modalidade de crédito. Para chamar o motoboy, <b>recarregue o crédito</b> antes.</>
          : <>Pode chamar o motoboy normalmente — esta entrega você paga <b>{quando}</b>.
            {saldo > 0 ? " Seu crédito fica guardado para uma próxima entrega." : ""}</>}
      </div>
      {onRecarregar && (
        <button onClick={onRecarregar} style={{marginTop:8,background:"transparent",border:"1px solid #f59e0b",color:"#fbbf24",borderRadius:6,padding:"5px 12px",fontSize:12,fontWeight:700,cursor:"pointer"}}>
          Recarregar crédito
        </button>
      )}
    </div>
  );
}

// ─── APP EMPRESÁRIO ───────────────────────────────────────────────────────────

// Prova de cobrança (04/11/2026): mostra o valor que a loja digitou + forma de pagamento + edições.
function ProvaCobranca({ e }) {
  const nomes = { pix: "Pix", cartao: "Cartão", dinheiro: "Dinheiro" };
  const f = (v) => "R$" + Number(v).toFixed(2).replace(".", ",");
  const forma = nomes[e.pagamento] || e.pagamento || "—";
  const temValor = e.valorPedido != null && Number(e.valorPedido) > 0;
  // Mostra só edições em que o valor do pedido ou a forma de pagamento mudaram de verdade
  const eds = (Array.isArray(e.edicoes) ? e.edicoes : []).filter(x =>
    (Number(x.de?.valor_pedido)||0) !== (Number(x.para?.valor_pedido)||0) || x.de?.forma_pagamento !== x.para?.forma_pagamento);
  if (!temValor && eds.length === 0) return (
    <div style={{color:"#6b7280",fontSize:11,marginBottom:6}}>💳 Valor do pedido não informado · {forma}</div>
  );
  return (
    <div style={{background:"#0f172a",border:"1px solid #1e3a5f",borderRadius:8,padding:"6px 10px",marginBottom:6}}>
      <div style={{color:"#93c5fd",fontSize:12,fontWeight:800}}>
        💳 Cobrar do cliente: {temValor ? f(e.valorPedido) : "—"} · {forma}
      </div>
      {e.pagamento==="dinheiro" && e.valorReceber>0 && Number(e.valorReceber)>Number(e.valorPedido||0) && (
        <div style={{color:"#9ca3af",fontSize:11}}>Cliente paga {f(e.valorReceber)} · troco {f(Number(e.valorReceber)-Number(e.valorPedido||0))}</div>
      )}
      {eds.map((x,i)=>(
        <div key={i} style={{color:"#fbbf24",fontSize:11,marginTop:2}}>
          ✏️ Editado às {new Date(x.em).toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})}: de {x.de?.valor_pedido!=null?f(x.de.valor_pedido):"—"} {nomes[x.de?.forma_pagamento]||""} para {x.para?.valor_pedido!=null?f(x.para.valor_pedido):"—"} {nomes[x.para?.forma_pagamento]||""}
        </div>
      ))}
    </div>
  );
}

export default function AppEmpresario() {
  const [aba, setAba] = useState("nova");
  const [entregasMesAtual, setEntregasMesAtual] = useState(0);
  const [clientes, setClientes] = useState([]);
  const [pedidos, setPedidos] = useState([]);
  const pedidosRef = useRef([]);
  useEffect(()=>{ pedidosRef.current = pedidos; },[pedidos]);
  // Histórico agora é buscado separado, sob demanda, mês a mês — não fica mais
  // pendurado na busca de pedidos ativos (que roda a cada 8s). Isso é o que evita
  // a tela travar lá na frente, quando o estabelecimento acumular muitas entregas.
  const [historicoData, setHistoricoData] = useState([]);
  const [carregandoHistorico, setCarregandoHistorico] = useState(false);
  const [mesHistorico, setMesHistorico] = useState(()=>{
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
  });
  const [avisoSemMotoboy, setAvisoSemMotoboy] = useState(null);
  const [avisoCancelamentoMotoboy, setAvisoCancelamentoMotoboy] = useState(null);
  const [publicandoNovoAposCancelamento, setPublicandoNovoAposCancelamento] = useState(false);
  const notificadosCancelamento = useRef(new Set());

  // Toca o som de cancelamento assim que o aviso aparece, e repete a cada 4s
  // enquanto o estabelecimento não fechar o aviso — pensado pra quem não fica
  // com o olho grudado na tela o dia inteiro.
  useEffect(() => {
    if (!avisoCancelamentoMotoboy) return;
    tocarSomCancelamento();
    const intervalo = setInterval(tocarSomCancelamento, 4000);
    return () => clearInterval(intervalo);
  }, [avisoCancelamentoMotoboy]);

  const [empresa, setEmpresa] = useState({...EMPRESA, id:null}); // começa SEM id até carregar o real do Supabase
  // Valores de retorno/deslocamento (editáveis no Admin). Recarrega a cada 20s e ao voltar pra aba.
  const [cfgTaxas, setCfgTaxas] = useState(null);
  useEffect(()=>{
    let vivo = true;
    const carregar = async () => { const c = await buscarCfgTaxas(); if (vivo) setCfgTaxas(c); };
    carregar();
    // A cada 20s e sempre que a pessoa volta pra aba/app: assim o aviso mostra o
    // valor atual (modo chuva ligado/desligado) quase na hora.
    const t = setInterval(carregar, 20000);
    const aoVoltar = () => { if (document.visibilityState === "visible") carregar(); };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", carregar);
    return ()=>{ vivo = false; clearInterval(t); document.removeEventListener("visibilitychange", aoVoltar); window.removeEventListener("focus", carregar); };
  }, []);
  const empresaView = { ...empresa, cfgTaxas };
  const [carregando, setCarregando] = useState(true);
  // Valor exato pendente quando a conta está bloqueada — pra mostrar na tela de
  // bloqueio, junto com o PIX, e o empresário já pagar sem precisar chamar o
  // suporte só pra saber quanto deve. Só calcula quando realmente bloqueado,
  // buscando os últimos 120 dias de entregas (mesmo período usado no Histórico)
  // e aplicando a mesma lógica de pendência: diário soma os dias não marcados
  // como pagos, semanal soma o saldo (total - já pago) de cada semana.
  const [valorPendenteBloqueio, setValorPendenteBloqueio] = useState(null);
  useEffect(()=>{
    if (!empresa?.bloqueado || !empresa?.id) { setValorPendenteBloqueio(null); return; }
    let cancelado = false;
    (async()=>{
      const inicioObj = new Date();
      inicioObj.setDate(inicioObj.getDate()-120);
      const { data, error } = await buscarTodasPaginado(() => supabase
        .from("pedidos")
        .select("taxa, criado_em, pago_com_saldo")
        .eq("empresario_id", empresa.id)
        .or("status.eq.entregue,cancelamento_cobrado.eq.true")
        .gte("criado_em", inicioObj.toISOString())
        .order("criado_em", { ascending: true })
        .order("id", { ascending: true }));
      if (cancelado || error || !data) return;
      let total = 0;
      // Corrigido em 20/10/2026: o valor pendente é só o das semanas (ou dias) JÁ
      // FECHADOS. A semana/dia em andamento NÃO entra, senão o valor cresce depois do
      // bloqueio e deixa de bater com o que o empresário realmente deve.
      const hojeISO = dataLocalISO();
      const semanaAtualISO = segundaFeiraDaSemana(new Date());
      if (empresa.planoPagamentoMotoboy === "diario") {
        data.forEach(p=>{
          if (p.pago_com_saldo) return; // pago com crédito: não entra no valor devido
          const diaISO = dataLocalISO(new Date(p.criado_em));
          if (diaISO >= hojeISO) return;
          if (!empresa.pagamentosDiarios?.[diaISO]) total += p.taxa;
        });
      } else {
        const porSemana = {};
        data.forEach(p=>{
          if (p.pago_com_saldo) return; // pago com crédito: não entra no valor devido
          const semana = segundaFeiraDaSemana(new Date(p.criado_em));
          if (semana >= semanaAtualISO) return;
          porSemana[semana] = (porSemana[semana]||0) + p.taxa;
        });
        Object.entries(porSemana).forEach(([semana,tot])=>{
          const pago = empresa.pagamentosSemanais?.[semana] || 0;
          total += Math.max(0, tot-pago);
        });
      }
      if (!cancelado) setValorPendenteBloqueio(+total.toFixed(2));
    })();
    return () => { cancelado = true; };
  }, [empresa?.bloqueado, empresa?.id, empresa?.planoPagamentoMotoboy, empresa?.pagamentosDiarios, empresa?.pagamentosSemanais]);

  // Carrega dados reais do Supabase ao entrar
  useEffect(()=>{
    let canal = null;
    async function carregar() {
      try {
        // Pega o usuário logado
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) { setCarregando(false); return; }

        // Busca o empresário pelo usuário logado (não só por aprovado, para evitar pegar dados de outra pessoa)
        const { data: emp, error: empError } = await supabase
          .from("empresarios")
          .select("*")
          .eq("user_id", user.id)
          .maybeSingle();

        if (empError) console.error("Erro ao buscar empresário:", empError);

        if (emp) {
          setEmpresa({
            id: emp.id,
            nome: emp.nome,
            bairro: emp.bairro,
            tel: emp.telefone,
            endereco: emp.endereco_estabelecimento || "",
            // Endereço usado SÓ pra calcular o km/taxa (se vazio, usa o endereço normal)
            enderecoTaxas: emp.endereco_taxas || "",
            // Valor fixo por chamada de motoboy (só alguns estabelecimentos têm)
            taxaChamado: Number(emp.taxa_chamado) || 0,
            isentoDeslocamento: !!emp.isento_deslocamento,
            planoPagamento: emp.plano_pagamento,
            planoPagamentoMotoboy: emp.plano_pagamento_motoboy,
            planoGratis: emp.plano_gratis,
            dataFimGratis: emp.data_fim_gratis,
            taxas: emp.taxas || {},
            mensalidadePaga: emp.mensalidade_paga,
            pagamentosDiarios: emp.pagamentos_diarios || {},
            bloqueado: emp.bloqueado,
            motivoBloqueio: emp.motivo_bloqueio || null,
            modeloPrecificacao: emp.modelo_precificacao || "km",
            taxaSemanalPaga: emp.taxa_semanal_paga || false,
            taxaSemanalPagaEm: emp.taxa_semanal_paga_em || null,
            pagamentosSemanais: emp.pagamentos_semanais || {},
            contaTeste: !!emp.conta_teste,
            somenteCredito: !!emp.somente_credito,
          });

          // Carrega clientes desse empresário
          const { data: clientesDB, error: clientesError } = await supabase
            .from("clientes")
            .select("*")
            .eq("empresario_id", emp.id)
            .order("nome");

          if (clientesError) console.error("Erro ao buscar clientes:", clientesError);

          if (clientesDB) {
            setClientes(clientesDB.map(c=>({
              id: c.id,
              nome: c.nome,
              tel: c.telefone,
              rua: c.rua,
              num: c.numero,
              bairro: c.bairro,
              ref: c.referencia,
              lat: c.latitude ?? null,
              lng: c.longitude ?? null,
            })));
          }

          // Carrega pedidos ativos e recentes desse empresário, já com dados do motoboy
          await carregarPedidos(emp.id);
          await carregarContagemMensal(emp.id);

          // Escuta mudanças em tempo real (quando o motoboy aceita, sai, entrega, cancela)
          canal = supabase
            .channel("pedidos-empresario")
            .on("postgres_changes", { event: "*", schema: "public", table: "pedidos", filter: `empresario_id=eq.${emp.id}` }, (payload) => {
              // Detecta cancelamento feito pelo motoboy direto no dado que já veio no
              // evento — não precisa buscar nada extra no banco pra isso.
              const p = payload.new;
              if (p && p.status==="cancelado" && p.cancelado_por_motoboy && !notificadosCancelamento.current.has(p.id)) {
                notificadosCancelamento.current.add(p.id);
                const pedidoConhecido = pedidosRef.current.find(x=>x.id===p.id);
                setAvisoCancelamentoMotoboy({
                  clienteNome: p.cliente_nome,
                  bairro: p.bairro,
                  motivo: p.motivo_cancelamento || "Não informado",
                  motoboyNome: pedidoConhecido?.motoboyNome || "Motoboy",
                  motoboyTel: pedidoConhecido?.motoboyTel || "",
                  // Adicionado em 07/09/2026 — guarda os dados completos do
                  // pedido pra dar pra republicar com 1 clique, sem precisar
                  // digitar tudo de novo (forma de pagamento, endereço, etc.)
                  clienteTel: p.cliente_telefone,
                  rua: p.rua, num: p.numero, ref: p.referencia, obs: p.observacao,
                  pagamento: p.forma_pagamento, taxa: p.taxa, taxaMotoboy: p.taxa_motoboy || 0,
                  valorPedido: p.valor_pedido, valorReceber: p.valor_receber, troco: p.valor_troco,
                  distanciaKm: p.distancia_km, metodoCalculoKm: p.metodo_calculo_km,
                  // 11/11/2026: guarda os extras já embutidos na taxa, pra poder tirá-los antes de
                  // republicar (senão o deslocamento/retorno era somado uma 2ª vez).
                  taxaChamado: Number(p.taxa_chamado) || 0,
                  taxaRetorno: Number(p.taxa_retorno) || 0,
                  taxaDeslocamento: Number(p.taxa_deslocamento) || 0,
                });
              }
              // 12/11/2026: o motoboy cancelou e o pedido VOLTOU PRA FILA sozinho. Avisa a loja
              // na hora (pop-up + aviso no cartão do pedido) pra ela não ficar esperando à toa.
              if (p && p.status==="aguardando" && p.ultimo_cancelamento_em
                  && (Date.now() - new Date(p.ultimo_cancelamento_em).getTime()) < 3*60*1000) {
                const chaveVolta = p.id + "|" + p.ultimo_cancelamento_em;
                if (!notificadosCancelamento.current.has(chaveVolta)) {
                  notificadosCancelamento.current.add(chaveVolta);
                  // Sem pop-up e sem alarme repetindo: o pedido já foi chamado de novo sozinho, a loja
                  // não precisa fazer nada. Toca só UM bipe curto, e o aviso vermelho fica no cartão do pedido.
                  tocarSomCancelamento();
                }
              }
              // Adicionado em 07/09/2026: atualiza a tela DIRETO com o dado que
              // já veio nesse evento, sem esperar o recarregarPedidos() (que
              // depende de rede/join e, se falhar silenciosamente por qualquer
              // motivo, deixava a tela presa mostrando "aguardando" mesmo
              // depois do motoboy já ter aceitado/saído/entregado de verdade.
              if (p) {
                setPedidos(prev => {
                  const existente = prev.find(x => x.id === p.id);
                  const mapeado = {
                    id: p.id,
                    clienteNome: p.cliente_nome, clienteTel: p.cliente_telefone, semCodigo: !!p.sem_codigo_entrega,
                    rua: p.rua, num: p.numero, bairro: p.bairro, ref: p.referencia, obs: p.observacao,
                    pagamento: p.forma_pagamento, taxa: p.taxa, taxaMotoboy: p.taxa_motoboy || 0,
                    valorPedido: p.valor_pedido, valorReceber: p.valor_receber, troco: p.valor_troco,
                    status: (p.status==="aceito"||p.status==="saiu_estabelecimento") ? "em_rota" : p.status,
                    criadoEm: new Date(p.criado_em).getTime(),
                    motoboyId: p.motoboy_id,
                    motoboyNome: existente?.motoboyNome || null,
                    motoboyTel: existente?.motoboyTel || null,
                    corridaId: p.corrida_id,
                    aceitoEm: p.aceito_em || null,
                    chegouLojaEm: p.chegou_loja_em || null,
                    saiuEstabelecimentoEm: p.saiu_estabelecimento_em || null,
                    entregueEm: p.entregue_em || null,
                    distanciaKm: p.distancia_km || null,
                    metodoCalculoKm: p.metodo_calculo_km || null,
                    taxaChamado: Number(p.taxa_chamado) || 0,
                    taxaRetorno: Number(p.taxa_retorno) || 0,
                    taxaDeslocamento: Number(p.taxa_deslocamento) || 0,
                    ultimoCancelamentoMotoboy: p.ultimo_cancelamento_motoboy_nome || null,
                    ultimoCancelamentoMotivo: p.ultimo_cancelamento_motivo || null,
                    ultimoCancelamentoFase: p.ultimo_cancelamento_fase || null,
                    ultimoCancelamentoEm: p.ultimo_cancelamento_em ? new Date(p.ultimo_cancelamento_em).getTime() : null,
                    qtdCancelamentosMotoboy: Number(p.qtd_cancelamentos_motoboy) || 0,
                  };
                  if (!existente) {
                    // Se já entregou/cancelou antes mesmo de aparecer aqui, não
                    // precisa inserir na lista de ativos à toa.
                    if (mapeado.status === "entregue" || mapeado.status === "cancelado") return prev;
                    return [...prev, mapeado];
                  }
                  return prev.map(x => x.id === p.id ? { ...x, ...mapeado } : x);
                });
              }
              carregarPedidos(emp.id);
            })
            .subscribe();

          // Rede de segurança — atualiza a cada 8s, caso o Realtime não esteja ativo no banco
          const intervalo = setInterval(()=>carregarPedidos(emp.id), 4000);
          window.__motofastIntervalo = intervalo;

          // Atualiza as CONFIGURAÇÕES do estabelecimento (modelo de taxa, plano,
          // bloqueio, etc) a cada 30s — assim, se você mudar algo no Admin enquanto
          // o empresário já está com a tela aberta (o que é bem comum na correria do
          // dia a dia), a mudança chega sozinha, sem precisar ele dar F5 ou lembrar
          // de atualizar nada.
          const intervaloConfig = setInterval(()=>atualizarConfiguracoesEmpresa(emp.id), 30000);
          window.__motofastIntervaloConfig = intervaloConfig;

          // Atualiza a contagem mensal de entregas também a cada 30s — assim, assim
          // que a entrega de número 40 for concluída, a tela de bloqueio aparece
          // sozinha na próxima tentativa de publicar, sem precisar recarregar a página.
          const intervaloContagem = setInterval(()=>carregarContagemMensal(emp.id), 30000);
          window.__motofastIntervaloContagem = intervaloContagem;
        }
      } catch (e) {
        console.error("Erro ao carregar dados do empresário:", e);
      } finally {
        setCarregando(false);
      }
    }
    carregar();
    return () => {
      if (canal) supabase.removeChannel(canal);
      if (window.__motofastIntervalo) clearInterval(window.__motofastIntervalo);
      if (window.__motofastIntervaloConfig) clearInterval(window.__motofastIntervaloConfig);
      if (window.__motofastIntervaloContagem) clearInterval(window.__motofastIntervaloContagem);
    };
  },[]);

  // Busca de novo as configurações do estabelecimento (não os pedidos) — usada pelo
  // intervalo automático acima, pra qualquer mudança feita no Admin (modelo de taxa,
  // plano de pagamento, bloqueio, etc) chegar sozinha na tela do empresário.
  async function atualizarConfiguracoesEmpresa(empresaId) {
    if (!empresaId) return;
    const { data: emp, error } = await supabase
      .from("empresarios")
      .select("*")
      .eq("id", empresaId)
      .maybeSingle();
    if (error || !emp) return;
    setEmpresa(prev=>({
      ...prev,
      nome: emp.nome,
      bairro: emp.bairro,
      tel: emp.telefone,
      endereco: emp.endereco_estabelecimento || "",
      enderecoTaxas: emp.endereco_taxas || "",
      taxaChamado: Number(emp.taxa_chamado) || 0,
      isentoDeslocamento: !!emp.isento_deslocamento,
      planoPagamento: emp.plano_pagamento,
      planoPagamentoMotoboy: emp.plano_pagamento_motoboy,
      planoGratis: emp.plano_gratis,
      dataFimGratis: emp.data_fim_gratis,
      taxas: emp.taxas || {},
      mensalidadePaga: emp.mensalidade_paga,
      pagamentosDiarios: emp.pagamentos_diarios || {},
      bloqueado: emp.bloqueado,
      motivoBloqueio: emp.motivo_bloqueio || null,
      modeloPrecificacao: emp.modelo_precificacao || "km",
      taxaSemanalPaga: emp.taxa_semanal_paga || false,
      taxaSemanalPagaEm: emp.taxa_semanal_paga_em || null,
      pagamentosSemanais: emp.pagamentos_semanais || {},
      contaTeste: !!emp.conta_teste,
      somenteCredito: !!emp.somente_credito,
    }));
  }

  // Conta quantas entregas (só "entregue", cancelamento não conta) esse
  // estabelecimento já fez NESTE mês calendário — reseta sozinho todo mês porque
  // o filtro é sempre "desde o dia 1 do mês atual". Usada pra travar quem ainda
  // não está em nenhum plano pago (nem grátis, nem mensalidade em dia) assim que
  // bate o limite de LIMITE_ENTREGAS_MES.
  async function carregarContagemMensal(empresaId) {
    if (!empresaId) return;
    const agora = new Date();
    const inicioMes = new Date(agora.getFullYear(), agora.getMonth(), 1).toISOString();
    const { count, error } = await supabase
      .from("pedidos")
      .select("id", { count: "exact", head: true })
      .eq("empresario_id", empresaId)
      .eq("status", "entregue")
      .gte("criado_em", inicioMes);
    if (error) { console.error("Erro ao contar entregas do mês:", error); return; }
    setEntregasMesAtual(count || 0);
  }

  async function carregarPedidos(empresaId) {
    if (!empresaId) return;
    // Só busca pedidos ATIVOS agora (aguardando aceite, aceito, a caminho) — o
    // histórico (entregue/cancelado) é buscado separado, sob demanda, por mês.
    // Isso mantém essa busca sempre leve e rápida, não importa quantas entregas
    // já foram feitas no total — ela nunca cresce com o tempo.
    //
    // CORRIGIDO em 07/09/2026: antes essa busca vinha com um JOIN direto pro
    // nome/telefone do motoboy (select("*, motoboys(...)")). Descobrimos que,
    // assim que um pedido ganhava motoboy_id (virava "aceito"), a tela do
    // estabelecimento simplesmente parava de atualizar — o pedido sumia da
    // aba Pedidos Ativos mesmo continuando ativo no banco. Suspeita forte:
    // esse JOIN embutido falhando silenciosamente (possível restrição de
    // permissão ao ler a tabela motoboys a partir da sessão do empresário)
    // derrubava a busca inteira. Agora são DUAS buscas separadas — se a
    // segunda (nome do motoboy) falhar por qualquer motivo, a primeira (os
    // pedidos em si, o que realmente importa pra tela não travar) continua
    // funcionando normalmente.
    // Adicionado em 20/09/2026 a pedido do Alessandro: assim como o Admin já
    // mostra "Finalizado" pedido por pedido dentro de uma corrida com várias
    // entregas, o estabelecimento também precisa ver isso — pra saber que já
    // pode confiar mais uma entrega pro mesmo motoboy. Busca também os
    // pedidos "entregue" que ainda pertencem a uma corrida com pelo menos
    // um pedido ativo (a corrida inteira só sai da tela quando TODOS
    // terminarem).
    const { data: pedidosDB, error } = await supabase
      .from("pedidos")
      .select("*")
      .eq("empresario_id", empresaId)
      .in("status", ["aguardando","aceito","saiu_estabelecimento"])
      .order("criado_em", { ascending: true });

    if (error) { console.error("Erro ao carregar pedidos:", error); return; }
    if (!pedidosDB) return;

    const corridaIdsAtivas = [...new Set(pedidosDB.map(p => p.corrida_id).filter(Boolean))];
    let entreguesDaCorridaAtiva = [];
    if (corridaIdsAtivas.length > 0) {
      const { data: entreguesDB, error: erroEntregues } = await supabase
        .from("pedidos")
        .select("*")
        .eq("empresario_id", empresaId)
        .eq("status", "entregue")
        .in("corrida_id", corridaIdsAtivas);
      if (erroEntregues) {
        console.error("Erro ao carregar entregas finalizadas da mesma corrida (não bloqueia a lista de pedidos):", erroEntregues);
      } else {
        entreguesDaCorridaAtiva = entreguesDB || [];
      }
    }

    const todosPedidosDB = [...pedidosDB, ...entreguesDaCorridaAtiva];

    let mapaMotoboys = {};
    const idsMotoboys = [...new Set(todosPedidosDB.map(p=>p.motoboy_id).filter(Boolean))];
    if (idsMotoboys.length > 0) {
      try {
        const { data: motoboysDB, error: erroMotoboys } = await supabase
          .from("motoboys")
          .select("id, nome_completo, telefone")
          .in("id", idsMotoboys);
        if (erroMotoboys) {
          console.error("Erro ao carregar nomes dos motoboys (não bloqueia a lista de pedidos):", erroMotoboys);
        } else {
          (motoboysDB || []).forEach(m => { mapaMotoboys[m.id] = m; });
        }
      } catch (e) {
        console.error("Erro inesperado ao carregar nomes dos motoboys (não bloqueia a lista de pedidos):", e);
      }
    }

    setPedidos(todosPedidosDB.map(p=>({
      id: p.id,
      clienteNome: p.cliente_nome,
      clienteTel: p.cliente_telefone, semCodigo: !!p.sem_codigo_entrega,
      rua: p.rua, num: p.numero,
      bairro: p.bairro, ref: p.referencia, obs: p.observacao,
      pagamento: p.forma_pagamento, taxa: p.taxa,
      taxaMotoboy: p.taxa_motoboy || 0,
      taxaChamado: Number(p.taxa_chamado) || 0,
      taxaRetorno: Number(p.taxa_retorno) || 0,
      taxaDeslocamento: Number(p.taxa_deslocamento) || 0,
      ultimoCancelamentoMotoboy: p.ultimo_cancelamento_motoboy_nome || null,
      ultimoCancelamentoMotivo: p.ultimo_cancelamento_motivo || null,
      ultimoCancelamentoFase: p.ultimo_cancelamento_fase || null,
      ultimoCancelamentoEm: p.ultimo_cancelamento_em ? new Date(p.ultimo_cancelamento_em).getTime() : null,
      qtdCancelamentosMotoboy: Number(p.qtd_cancelamentos_motoboy) || 0,
      valorPedido: p.valor_pedido, valorReceber: p.valor_receber, troco: p.valor_troco, edicoes: p.edicoes||[],
      status: p.status==="aceito"||p.status==="saiu_estabelecimento" ? "em_rota" : p.status,
      criadoEm: new Date(p.criado_em).getTime(),
      motoboyId: p.motoboy_id,
      motoboyNome: mapaMotoboys[p.motoboy_id]?.nome_completo || null,
      motoboyTel: mapaMotoboys[p.motoboy_id]?.telefone || null,
      corridaId: p.corrida_id,
      aceitoEm: p.aceito_em || null,
      chegouLojaEm: p.chegou_loja_em || null,
      saiuEstabelecimentoEm: p.saiu_estabelecimento_em || null,
      entregueEm: p.entregue_em || null,
      distanciaKm: p.distancia_km || null,
      metodoCalculoKm: p.metodo_calculo_km || null,
    })));
  }

  // Gera a chave (AAAA-MM) do mês atual e dos últimos meses, pro seletor de mês do histórico
  function chaveDoMes(date) {
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}`;
  }
  function gerarMesesDisponiveis(qtd=18) {
    const nomesMes = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"];
    const lista = [];
    const agora = new Date();
    for (let i=0; i<qtd; i++) {
      const d = new Date(agora.getFullYear(), agora.getMonth()-i, 1);
      lista.push({ chave: chaveDoMes(d), label: `${nomesMes[d.getMonth()]}/${d.getFullYear()}` });
    }
    return lista;
  }

  // Busca o HISTÓRICO (entregue/cancelado) separado dos ativos, filtrado por mês —
  // assim a tela nunca precisa carregar todas as entregas desde o início pra
  // funcionar. "todos" busca tudo, com um limite de segurança de 500 registros
  // mais recentes, pra nunca travar a tela mesmo depois de anos de uso.
  async function carregarHistorico(mesChave) {
    if (!empresa?.id) return;
    setCarregandoHistorico(true);
    // CORRIGIDO em 07/09/2026 — mesmo problema do carregarPedidos: o JOIN
    // embutido com motoboys estava derrubando a busca inteira assim que um
    // pedido do histórico tinha motoboy_id preenchido, fazendo o Histórico
    // inteiro (e os valores devidos, que dependem dele) sumir da tela.
    let query = supabase
      .from("pedidos")
      .select("*")
      .eq("empresario_id", empresa.id)
      .in("status", ["entregue","cancelado"])
      .order("criado_em", { ascending: false });

    if (mesChave === "todos") {
      query = query.limit(500);
    } else {
      const [ano, mes] = mesChave.split("-").map(Number);
      const inicio = new Date(ano, mes-1, 1).toISOString();
      const fim = new Date(ano, mes, 1).toISOString();
      query = query.gte("criado_em", inicio).lt("criado_em", fim);
    }

    const { data, error } = await query;
    if (error) { console.error("Erro ao carregar histórico:", error); setCarregandoHistorico(false); return; }

    let mapaMotoboys = {};
    const idsMotoboys = [...new Set((data||[]).map(p=>p.motoboy_id).filter(Boolean))];
    if (idsMotoboys.length > 0) {
      try {
        const { data: motoboysDB, error: erroMotoboys } = await supabase
          .from("motoboys")
          .select("id, nome_completo, telefone")
          .in("id", idsMotoboys);
        if (erroMotoboys) {
          console.error("Erro ao carregar nomes dos motoboys no histórico (não bloqueia o histórico):", erroMotoboys);
        } else {
          (motoboysDB || []).forEach(m => { mapaMotoboys[m.id] = m; });
        }
      } catch (e) {
        console.error("Erro inesperado ao carregar nomes dos motoboys no histórico (não bloqueia o histórico):", e);
      }
    }

    setHistoricoData((data||[]).map(p=>({
      id: p.id, clienteNome: p.cliente_nome, bairro: p.bairro,
      pagamento: p.forma_pagamento, taxa: p.taxa,
      valorPedido: p.valor_pedido, valorReceber: p.valor_receber, edicoes: Array.isArray(p.edicoes) ? p.edicoes : [],
      status: (p.status==="entregue"||p.cancelamento_cobrado) ? "Entregue" : "Cancelada",
      pagoComSaldo: !!p.pago_com_saldo,
      cancelamentoCobrado: !!p.cancelamento_cobrado, taxaOriginal: Number(p.taxa_original)||0,
      motoboyNome: mapaMotoboys[p.motoboy_id]?.nome_completo || "—",
      // Adicionado em 06/10/2026: o card de cancelada do histórico já lia
      // e.motivo, mas este mapeamento nunca preenchia esse campo — então o
      // motivo do cancelamento nunca aparecia pro estabelecimento.
      motivo: p.motivo_cancelamento || null,
      data: new Date(p.criado_em).toLocaleDateString("pt-BR"),
      dataISO: dataLocalISO(new Date(p.criado_em)),
      hora: new Date(p.criado_em).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}),
      horaSaida: p.saiu_estabelecimento_em ? new Date(p.saiu_estabelecimento_em).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}) : null,
      horaEntrega: p.entregue_em ? new Date(p.entregue_em).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}) : null,
      horaAceite: horaCurtaHist(p.aceito_em),
      // Adicionado em 18/10/2026: os 3 tempos do motoboy. Chegada = do aceite
      // até clicar "Cheguei na loja"; Espera no balcão = da chegada até clicar
      // "Saí do estabelecimento"; Entrega = da saída até a entrega.
      horaChegou: horaCurtaHist(p.chegou_loja_em),
      minutosAteChegar: minutosEntreHist(
        p.aceito_em && new Date(p.aceito_em) > new Date(p.criado_em) ? p.aceito_em : p.criado_em,
        p.chegou_loja_em),
      minutosNaLoja: minutosEntreHist(p.chegou_loja_em && new Date(p.chegou_loja_em) < new Date(p.criado_em) ? p.criado_em : p.chegou_loja_em, p.saiu_estabelecimento_em),
      minutosAteCliente: minutosEntreHist(p.saiu_estabelecimento_em, p.entregue_em),
      // Só texto: se o aceite é ANTERIOR ao pedido, ele foi adicionado a uma
      // corrida que o motoboy já tinha aceitado (herda o aceito_em da corrida).
      adicionadoCorrida: !!(p.aceito_em && new Date(p.aceito_em) < new Date(p.criado_em)),
      // Espera = do pedido até alguém aceitar. Se o pedido foi adicionado numa
      // corrida que já estava andando, o aceite é anterior ao pedido: espera 0.
      minutosEspera: minutosEntreHist(p.criado_em, p.aceito_em),
      // Tempo do motoboy = do aceite (ou do pedido, se foi adicionado depois)
      // até a entrega.
      minutosMotoboy: minutosEntreHist(
        p.aceito_em && new Date(p.aceito_em) > new Date(p.criado_em) ? p.aceito_em : p.criado_em,
        p.entregue_em
      ),
    })));
    setCarregandoHistorico(false);
  }

  // Busca o histórico só quando a aba é aberta, ou quando o mês selecionado muda —
  // nunca fica recarregando isso sozinho de fundo, diferente dos pedidos ativos.
  // Também atualiza os pagamentos diários E semanais nesse momento, pra sempre
  // refletir o que o Admin marcou como pago mais recentemente, mesmo sem dar
  // refresh na página.
  useEffect(()=>{
    if (aba==="historico" && empresa?.id) {
      carregarHistorico(mesHistorico);
      supabase.from("empresarios").select("pagamentos_diarios, pagamentos_semanais").eq("id", empresa.id).maybeSingle()
        .then(({data})=>{
          if (data) setEmpresa(prev=>({...prev, pagamentosDiarios: data.pagamentos_diarios || {}, pagamentosSemanais: data.pagamentos_semanais || {}}));
        });
    }
  },[aba, mesHistorico, empresa?.id]);

  // ATUALIZADO em 28/08/2026: de 5 pra 10 minutos, pra bater exatamente com a
  // janela total do sistema de rodízio (JANELA_TOTAL_MS no
  // avancar-fila-pedido.js). Antes, esse timer cancelava o pedido aos 5
  // minutos enquanto o rodízio ainda estava tentando até os 10 — um conflito
  // real que podia interromper o rodízio no meio do caminho.
  useEffect(()=>{
    const aguardando = pedidos.filter(p=>p.status==="aguardando");
    if (aguardando.length===0) return;

    // Cria um timer separado para CADA pedido aguardando, baseado no criadoEm de cada um
    const timers = aguardando.map(pedidoAlvo => {
      // 12/11/2026: se o motoboy cancelou e o pedido voltou pra fila, a contagem dos 10 minutos
      // recomeça do momento do cancelamento (senão cancelava o pedido na hora).
      const baseTempo = Math.max(pedidoAlvo.criadoEm || 0, pedidoAlvo.ultimoCancelamentoEm || 0);
      const decorrido = Date.now() - baseTempo;
      const restante = Math.max(1000, 10*60*1000 - decorrido); // mínimo 1s para não cancelar na hora
      return setTimeout(async ()=>{
        await supabase.from("pedidos")
          .update({ status: "cancelado", motivo_cancelamento: "Nenhum motoboy aceitou em 10 minutos", cancelado_em: new Date().toISOString() })
          .eq("id", pedidoAlvo.id)
          .eq("status","aguardando");
        setAvisoSemMotoboy(pedidoAlvo);
        await carregarPedidos(empresa.id);
      }, restante);
    });

    return ()=>timers.forEach(t=>clearTimeout(t));
  },[pedidos]);

  // Dispara notificação push de verdade (via servidor), que chega mesmo com o app do motoboy fechado.
  // Não trava o fluxo se falhar — a publicação do pedido já aconteceu de qualquer forma.
  async function notificarMotoboysPush(titulo, corpo, pedidoId) {
    try {
      await fetch("/api/notificar-motoboys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ titulo, corpo, pedidoId }),
      });
    } catch (e) {
      console.log("Erro ao notificar motoboys via push:", e);
    }
  }

  // "Chamar outro motoboy" (04/11/2026): depois de cancelar, o empresário não precisa
  // preencher tudo de novo. Monta o mesmo pedido SEM as taxas extras (chamado,
  // deslocamento, retorno), e passa pelo mesmo caminho de um pedido novo
  // (publicarPedido), que soma os extras com os valores de AGORA (ex.: modo chuva).
  async function republicarPedidoCancelado(p) {
    const extras = (Number(p.taxaChamado)||0) + (Number(p.taxaRetorno)||0) + (Number(p.taxaDeslocamento)||0);
    const baseTaxa = Math.max(0, (Number(p.taxa)||0) - extras);
    const baseMotoboy = Math.max(0, (Number(p.taxaMotoboy)||0) - extras);
    await publicarPedido({
      id: Date.now(),
      clienteNome: p.clienteNome, clienteTel: p.clienteTel, semCodigo: !!p.semCodigo,
      rua: p.rua, num: p.num, bairro: p.bairro, ref: p.ref, obs: p.obs,
      pagamento: p.pagamento,
      taxa: baseTaxa, taxaMotoboy: baseMotoboy,
      distanciaKm: p.distanciaKm, metodoCalculoKm: p.metodoCalculoKm,
      valorPedido: p.valorPedido, valorReceber: p.valorReceber, troco: p.troco,
      status: "aguardando", criadoEm: Date.now(),
    });
    await carregarPedidos(empresa.id);
  }

  async function publicarPedido(pedido) {
    if (!empresa?.id) return;

    // Taxa de chamado (só pra estabelecimentos que têm um valor definido, hoje o
    // Casa Cardoso): cada "Nova Entrega" é uma chamada de motoboy e soma esse valor
    // UMA vez, no pedido que abre a chamada — tanto na taxa que o estabelecimento
    // paga quanto na que o motoboy recebe. Pedidos adicionados depois na mesma
    // corrida não passam por aqui, então não somam de novo.
    const taxaChamadoValor = Number(empresa?.taxaChamado) || 0;
    if (taxaChamadoValor > 0) {
      pedido = {
        ...pedido,
        taxa: (Number(pedido.taxa) || 0) + taxaChamadoValor,
        taxaMotoboy: (Number(pedido.taxaMotoboy) || 0) + taxaChamadoValor,
        taxaChamado: taxaChamadoValor,
      };
    }

    // Retorno (cartão/dinheiro) e deslocamento: uma vez por chamado, no pedido que
    // abre a chamada. Busca o valor ATUAL do banco (o Admin pode ter ligado o modo chuva).
    {
      const cfgAgora = await buscarCfgTaxas();
      const tRetorno = valorRetorno(cfgAgora, pedido.pagamento);
      const tDesloc = valorDeslocamento(cfgAgora, empresa);
      const extras = tRetorno + tDesloc;
      if (extras > 0) {
        pedido = {
          ...pedido,
          taxa: (Number(pedido.taxa) || 0) + extras,
          taxaMotoboy: (Number(pedido.taxaMotoboy) || 0) + extras,
          taxaRetorno: tRetorno,
          taxaDeslocamento: tDesloc,
        };
      }
    }

    // Verifica se está bloqueado no banco antes de publicar
    const { data: empAtual } = await supabase
      .from("empresarios")
      .select("bloqueado, mensalidade_paga")
      .eq("id", empresa.id)
      .single();

    if (empAtual?.bloqueado) {
      alert("⛔ Sua conta está bloqueada por mensalidade pendente.\n\nEntre em contato com o MotoFast para regularizar seu pagamento e reativar sua conta.\n\n📞 Suporte: " + SUPORTE_TEL);
      return;
    }

    // Trava de segurança extra (a tela já esconde o formulário de Nova Entrega
    // nesse caso, mas confere de novo aqui pra nunca deixar passar um pedido 41
    // por engano, tipo se a aba ficou aberta desde antes do limite bater).
    if (!empresa.planoGratis && !empresa.mensalidadePaga && entregasMesAtual >= LIMITE_ENTREGAS_MES) {
      alert(`⛔ Você atingiu o limite de ${LIMITE_ENTREGAS_MES} entregas deste mês. Escolha um plano e envie o comprovante pro suporte MotoFast pra continuar solicitando motoboy.`);
      return;
    }

    // ─── SISTEMA DE PRIORIDADE — criado em 30/08/2026, ampliado em 06/09/2026 ───
    // Confere primeiro se tem uma janela de prioridade por horário específico
    // ativa (ex: um motoboy fixo das 17h às 19h); se não tiver, cai pro Turno
    // Fixo normal. Em qualquer um dos dois casos, o pedido nasce com uma
    // "janela de prioridade" de 20 segundos — só quem tem prioridade consegue
    // ver/aceitar nesse tempo (o Motoboy.jsx já respeita isso). Depois de 20s,
    // libera pra todo mundo sozinho, sem precisar de nenhum serviço externo.
    const { prioridadeAte, turnoPrioridade, motoboyIdPrioridade, idsParaNotificar } = await calcularPrioridade();
    const temPrioridadeAtiva = !!prioridadeAte;
    const agoraISO = new Date().toISOString();

    // Salva o pedido no Supabase
    const { data: pedidoDB, error: erroPublicar } = await supabase.from("pedidos").insert({
      empresario_id: empresa.id,
      cliente_nome: pedido.clienteNome,
      cliente_telefone: pedido.clienteTel,
      sem_codigo_entrega: !!pedido.semCodigo,
      rua: pedido.rua,
      numero: pedido.num,
      bairro: pedido.bairro,
      referencia: pedido.ref,
      observacao: pedido.obs,
      forma_pagamento: pedido.pagamento,
      taxa: pedido.taxa,
      taxa_motoboy: pedido.taxaMotoboy || 0,
      taxa_empresario: pedido.taxa || 0,
      // Só manda esse campo quando existe (estabelecimentos sem taxa de chamado não são afetados)
      ...(pedido.taxaChamado > 0 ? { taxa_chamado: pedido.taxaChamado } : {}),
      ...(pedido.taxaRetorno > 0 ? { taxa_retorno: pedido.taxaRetorno } : {}),
      ...(pedido.taxaDeslocamento > 0 ? { taxa_deslocamento: pedido.taxaDeslocamento } : {}),
      valor_pedido: pedido.valorPedido,
      valor_receber: pedido.valorReceber,
      valor_troco: pedido.troco,
      distancia_km: pedido.distanciaKm,
      metodo_calculo_km: pedido.metodoCalculoKm,
      status: "aguardando",
      prioridade_ate: prioridadeAte,
      turno_prioridade: turnoPrioridade,
      prioridade_motoboy_id: motoboyIdPrioridade,
    }).select().single();

    // Trava de pedido duplicado (08/11/2026): o banco recusa (erro 23505) um pedido igual
    // a outro que ainda está em andamento — mesmo cliente, endereço, pagamento e valor.
    if (erroPublicar || !pedidoDB) {
      console.error("Erro ao publicar pedido:", erroPublicar);
      if (erroPlataformaFechada(erroPublicar)) {
        alert("⏸️ " + erroPlataformaFechada(erroPublicar));
        return;
      }
      if (erroCreditoInsuficiente(erroPublicar)) {
        alert(MSG_CREDITO_INSUFICIENTE);
        setAba("saldo");
        return;
      }
      if (erroPublicar?.code === "23505") {
        alert("⚠️ Esse pedido já foi publicado e está em andamento.\n\nÉ o mesmo cliente, endereço, forma de pagamento e valor de um pedido que ainda não foi entregue. Confira em Pedidos Ativos.");
      } else {
        alert("❌ Não foi possível publicar o pedido." + (erroPublicar?.message ? "\n\n" + erroPublicar.message : " Tente de novo."));
      }
      return;
    }

    // Notifica os motoboys via push real — chega mesmo com o app fechado.
    if (temPrioridadeAtiva) {
      // Só quem tem prioridade agora recebe notificação direcionada — o
      // restante só vai ver o pedido depois que a janela de 20s passar
      // (o Motoboy.jsx deles já esconde automaticamente até lá).
      idsParaNotificar.forEach(motoboyId => {
        fetch("/api/notificar-motoboy-especifico", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            motoboyId,
            titulo: "🏍️ Novo Pedido MotoFast!",
            corpo: `Entrega em ${pedido.bairro} — R$${pedido.taxaMotoboy || pedido.taxa}`,
            pedidoId: pedidoDB?.id,
          }),
        }).catch(e => console.log("Erro ao notificar motoboy do turno fixo:", e));
      });
      // Adicionado em 07/09/2026 a pedido do Alessandro: mesmo com alguém
      // tendo prioridade, as contas de monitoramento dele recebem um aviso
      // também — só pra acompanhamento/gestão. NÃO dá prioridade nem acesso
      // antecipado pra aceitar; se alguma delas já for a própria prioridade
      // da vez, não manda de novo (evita notificação duplicada).
      (await idsMonitoramentoElegiveis()).filter(id => !idsParaNotificar.includes(id)).forEach(motoboyId => {
        fetch("/api/notificar-motoboy-especifico", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            motoboyId,
            titulo: "🏍️ Novo Pedido (aviso — não é sua prioridade)",
            corpo: `Entrega em ${pedido.bairro} — R$${pedido.taxaMotoboy || pedido.taxa}`,
            pedidoId: pedidoDB?.id,
          }),
        }).catch(e => console.log("Erro ao notificar conta de monitoramento:", e));
      });
    } else {
      // Ninguém do turno fixo online agora — publica normal, pra todo mundo
      notificarMotoboysPush(
        "🏍️ Novo Pedido MotoFast!",
        `Entrega em ${pedido.bairro} — R$${pedido.taxaMotoboy || pedido.taxa}`,
        pedidoDB?.id
      );
    }

    // Trava extra, contra qualquer bug de tela: adiciona o pedido recém-criado
    // DIRETO na lista local agora mesmo, sem depender do recarregarPedidos()
    // (banco, rede, realtime) pra aparecer. Garantia de que ela vê o pedido
    // dela na hora, mesmo que qualquer outra parte do carregamento falhe.
    if (pedidoDB) {
      setPedidos(prev => [...prev, {
        id: pedidoDB.id,
        clienteNome: pedidoDB.cliente_nome,
        clienteTel: pedidoDB.cliente_telefone, semCodigo: !!pedidoDB.sem_codigo_entrega,
        rua: pedidoDB.rua, num: pedidoDB.numero,
        bairro: pedidoDB.bairro, ref: pedidoDB.referencia, obs: pedidoDB.observacao,
        pagamento: pedidoDB.forma_pagamento, taxa: pedidoDB.taxa,
        taxaMotoboy: pedidoDB.taxa_motoboy || 0,
        valorPedido: pedidoDB.valor_pedido, valorReceber: pedidoDB.valor_receber, troco: pedidoDB.valor_troco,
        status: "aguardando",
        criadoEm: new Date(pedidoDB.criado_em).getTime(),
        motoboyId: null, motoboyNome: null, motoboyTel: null,
        corridaId: pedidoDB.corrida_id,
        saiuEstabelecimentoEm: null, entregueEm: null,
        distanciaKm: pedidoDB.distancia_km, metodoCalculoKm: pedidoDB.metodo_calculo_km,
      }]);
    }

    // Recarrega a lista do banco, garantindo consistência total
    await carregarPedidos(empresa.id);
    setAba("ativos");
  }

  // Calcula se esse estabelecimento está travado pelo limite mensal — só vale pra
  // quem NÃO está em nenhum plano pago (nem grátis, nem mensalidade em dia).
  const limiteAtingido = !empresa.planoGratis && !empresa.mensalidadePaga && entregasMesAtual >= LIMITE_ENTREGAS_MES;

  // 19/12/2026: crédito aparece direto no menu ("Crédito R$15"), pra loja ver sem entrar na aba
  const [creditoMenu, setCreditoMenu] = useState(null);
  const abaCreditoVisivel = SALDO_LIBERADO || !!empresa?.contaTeste;
  useEffect(() => {
    if (!empresa?.id || !abaCreditoVisivel) return;
    let vivo = true;
    async function lerCredito() {
      const { data } = await supabase.from("saldo_empresario").select("saldo").eq("empresario_id", empresa.id).maybeSingle();
      if (vivo) setCreditoMenu(Number(data?.saldo || 0));
    }
    lerCredito();
    const t = setInterval(lerCredito, 30000);
    return () => { vivo = false; clearInterval(t); };
  }, [empresa?.id, abaCreditoVisivel, aba]);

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

  // Tela de bloqueio — empresário não pode usar a plataforma
  if (empresa?.bloqueado) {
    return (
      <div style={{minHeight:"100vh",background:"#0a0f1a",display:"flex",alignItems:"center",justifyContent:"center",padding:24,fontFamily:"'Inter','Segoe UI',sans-serif"}}>
        <div style={{textAlign:"center",maxWidth:440}}>
          <div style={{fontSize:64,marginBottom:16}}>⛔</div>
          <div style={{color:"#ef4444",fontWeight:900,fontSize:24,marginBottom:12}}>Conta Bloqueada</div>
          <div style={{background:"#1a0a0a",border:"1px solid #ef4444",borderRadius:12,padding:"20px 24px",marginBottom:20}}>
            <div style={{color:"#f87171",fontSize:15,lineHeight:1.7,marginBottom:12,textAlign:"left"}}>
              {empresa.motivoBloqueio
                ? (() => {
                    // Corrigido em 20/10/2026: o motivo gravado no banco na hora do
                    // bloqueio traz um "(faltam R$X)" que podia divergir do valor real
                    // e confundia o empresário (pagavam o menor). Agora o número do
                    // texto é SEMPRE o mesmo "Valor pendente" calculado abaixo; se o
                    // valor ainda não foi calculado, o trecho com número é omitido.
                    const m = String(empresa.motivoBloqueio);
                    const faltam = valorPendenteBloqueio !== null
                      ? `(faltam R$${valorPendenteBloqueio.toFixed(2).replace(".", ",")})`
                      : "";
                    return m.replace(/\(\s*faltam\s*R\$\s*[\d.,]+\s*\)/gi, faltam).replace(/\s+([.,])/g, "$1").replace(/ {2,}/g, " ");
                  })()
                : <>Sua conta foi bloqueada por <strong>mensalidade pendente</strong>.</>}
            </div>
            <div style={{color:"#9ca3af",fontSize:13,lineHeight:1.6}}>
              Para reativar sua conta, entre em contato com o MotoFast e regularize seu pagamento.
            </div>
          </div>
          {/* Valor exato pendente + PIX pra pagar na hora, sem precisar chamar
              o suporte só pra saber quanto deve. Só aparece depois de calculado
              (evita mostrar R$0 piscando enquanto ainda está buscando). */}
          {valorPendenteBloqueio !== null && (
            <div style={{background:"#111827",border:"1px solid #ef4444",borderRadius:12,padding:"18px 22px",marginBottom:16,textAlign:"left"}}>
              <div style={{color:"#9ca3af",fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:1,marginBottom:6}}>Valor pendente</div>
              <div style={{color:"#ef4444",fontSize:34,fontWeight:900}}>R${valorPendenteBloqueio.toFixed(2)}</div>
              <CartaoPix/>
            </div>
          )}
          <a href={`https://wa.me/${SUPORTE_TEL}?text=${encodeURIComponent(`Olá, minha conta no MotoFast está bloqueada${valorPendenteBloqueio!==null?` (valor pendente: R$${valorPendenteBloqueio.toFixed(2)})`:""}. Já fiz o pix, segue o comprovante.`)}`}
            target="_blank" rel="noreferrer"
            style={{display:"inline-flex",alignItems:"center",gap:8,background:"#10b981",borderRadius:10,padding:"14px 24px",textDecoration:"none",fontWeight:700,fontSize:15,color:"#fff"}}>
            💬 Enviar comprovante pro MotoFast
          </a>
          <div style={{marginTop:16}}>
            <button onClick={async()=>{ await supabase.auth.signOut(); window.location.href="/"; }}
              style={{background:"transparent",border:"1px solid #374151",color:"#6b7280",padding:"8px 16px",borderRadius:8,cursor:"pointer",fontSize:13}}>
              🚪 Sair
            </button>
          </div>
        </div>
      </div>
    );
  }

  const pedidosAtivos = pedidos.filter(p=>p.status==="aguardando"||p.status==="em_rota").length;

  const ABAS = [
    {id:"nova",     label:"📦 Nova Entrega"},
    {id:"ativos",   label:"🚦 Pedidos Ativos", badge:pedidosAtivos},
    {id:"historico",label:"📋 Histórico"},
    {id:"clientes", label:"👤 Clientes"},
    ...((SALDO_LIBERADO || empresa?.contaTeste) ? [{id:"saldo", label:"💰 Crédito", sub: creditoMenu === null ? null : fmtR(creditoMenu).replace(",00", ""), subCor: creditoMenu > 0 ? "#34d399" : "#f59e0b"}] : []),
  ];

  return (
    <div style={{minHeight:"100vh",background:"#0a0f1a",fontFamily:"'Inter','Segoe UI',sans-serif",color:"#f9fafb"}}>
      {/* Header */}
      <div style={{background:"#111827",borderBottom:"1px solid #1f2937",padding:"0 20px",position:"sticky",top:0,zIndex:100}}>
        <div style={{maxWidth:900,margin:"0 auto",display:"flex",alignItems:"center",flexWrap:"wrap"}}>
          <div style={{padding:"12px 20px 12px 0",borderRight:"1px solid #1f2937",marginRight:16,flexShrink:0}}>
            <div style={{color:"#34d399",fontWeight:900,fontSize:16,letterSpacing:-0.5}}>⚡ MotoFast</div>
            <div style={{color:"#6b7280",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1}}>{empresa?.nome || EMPRESA.nome}</div>
          </div>
          <nav style={{display:"flex",flexWrap:"wrap",flex:1}}>
            {ABAS.map(a=>(
              <button key={a.id} onClick={()=>setAba(a.id)} style={{background:aba===a.id?"#0d3d2e":"transparent",color:aba===a.id?"#34d399":"#6b7280",border:"none",borderBottom:aba===a.id?"2px solid #34d399":"2px solid transparent",padding:"13px 12px",cursor:"pointer",fontSize:12,fontWeight:700,whiteSpace:"nowrap",position:"relative"}}>
                {a.sub
                  ? <span style={{display:"inline-flex",flexDirection:"column",alignItems:"center",lineHeight:1.15}}>
                      <span>{a.label}</span>
                      <span style={{color:a.subCor,fontWeight:900,fontSize:13,marginTop:1}}>{a.sub}</span>
                    </span>
                  : a.label}
                {a.badge>0 && <span style={{background:"#ef4444",color:"#fff",borderRadius:"50%",fontSize:10,fontWeight:800,padding:"1px 5px",marginLeft:6}}>{a.badge}</span>}
              </button>
            ))}
          </nav>
          {/* Info plano */}
          <div style={{padding:"8px 0",flexShrink:0,display:"flex",alignItems:"center",gap:10}}>
            {(empresa?.planoGratis ?? EMPRESA.planoGratis)
              ? <Tag label={`🎁 Grátis até ${empresa?.dataFimGratis || EMPRESA.dataFimGratis}`} cor="#a78bfa"/>
              : <Tag label="✅ Plano ativo" cor="#34d399"/>}
            <button onClick={async()=>{ await supabase.auth.signOut(); window.location.href = "/"; }}
              style={{background:"transparent",border:"1px solid #374151",color:"#9ca3af",padding:"6px 12px",borderRadius:8,cursor:"pointer",fontSize:12,fontWeight:700}}>
              🚪 Sair
            </button>
          </div>
        </div>
      </div>

      <AvisoFechamento empresa={empresa}/>

      {/* Conteúdo */}
      <div style={{maxWidth:900,margin:"0 auto",padding:"24px 20px"}}>
        {aba==="nova"      && (limiteAtingido
          ? <BloqueioLimiteEntregas empresa={empresa}/>
          : <SolicitarEntrega clientes={clientes} setClientes={setClientes} onPublicar={publicarPedido} empresa={empresaView} onRecarregarCredito={()=>setAba("saldo")}/>)}
        {aba==="ativos"    && <PedidosAtivos pedidos={pedidos} setPedidos={setPedidos} clientes={clientes} setClientes={setClientes} empresa={empresaView} onRecarregar={()=>carregarPedidos(empresa.id)} limiteAtingido={limiteAtingido} onRepublicar={republicarPedidoCancelado}/>}
        {aba==="historico" && <HistoricoEmp historico={historicoData} carregando={carregandoHistorico} mesSelecionado={mesHistorico} setMesSelecionado={setMesHistorico} mesesDisponiveis={gerarMesesDisponiveis()} empresa={empresa}/>}
        {aba==="clientes"  && <ClientesSalvos clientes={clientes} setClientes={setClientes} empresaId={empresa.id}/>}
        {aba==="saldo"     && (SALDO_LIBERADO || empresa?.contaTeste) && <SaldoEmpresario empresa={empresa}/>}
      </div>

      {/* 19/12/2026: botão "Excluir minha conta" (exigência da Google Play). Pedido vai pra aba Exclusões do Admin. */}
      <ExcluirConta tipo="empresario" perfilId={empresa?.id}/>



      {avisoSemMotoboy && (
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.92)",zIndex:400,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
          <div style={{background:"#111827",border:"2px solid #ef4444",borderRadius:16,width:"100%",maxWidth:440,padding:28,textAlign:"center"}}>
            <div style={{fontSize:56,marginBottom:12}}>😔</div>
            <div style={{color:"#f87171",fontWeight:900,fontSize:22,marginBottom:10}}>
              Nenhum motoboy disponível
            </div>
            <div style={{color:"#9ca3af",fontSize:14,lineHeight:1.7,marginBottom:24}}>
              Infelizmente, nenhum motoboy aceitou a entrega para{" "}
              <strong style={{color:"#f9fafb"}}>{avisoSemMotoboy.clienteNome}</strong>{" "}
              em <strong style={{color:"#f9fafb"}}>{avisoSemMotoboy.bairro}</strong>{" "}
              nos últimos 10 minutos.
              <br/><br/>
              <strong style={{color:"#fbbf24"}}>Aguarde 1 minutinho e tente solicitar novamente.</strong>
              {" "}Os motoboys serão notificados assim que você reenviar o pedido. Continue tentando — alguém vai aceitar!
            </div>
            <button
              onClick={async()=>{
                // Reenvia o pedido salvando no Supabase de verdade
                if (!empresa?.id) return;

                // Mesma lógica de prioridade usada em publicarPedido
                const { prioridadeAte: prioridadeAteReenvio, turnoPrioridade: turnoPrioridadeReenvio, motoboyIdPrioridade: motoboyIdPrioridadeReenvio, idsParaNotificar: idsParaNotificarReenvio } = await calcularPrioridade();
                const temPrioridadeReenvio = !!prioridadeAteReenvio;

                const { data: pedidoReenviado, error } = await supabase.from("pedidos").insert({
                  empresario_id: empresa.id,
                  cliente_nome: avisoSemMotoboy.clienteNome,
                  cliente_telefone: avisoSemMotoboy.clienteTel,
                  rua: avisoSemMotoboy.rua,
                  numero: avisoSemMotoboy.num,
                  bairro: avisoSemMotoboy.bairro,
                  referencia: avisoSemMotoboy.ref,
                  observacao: avisoSemMotoboy.obs,
                  forma_pagamento: avisoSemMotoboy.pagamento,
                  taxa: avisoSemMotoboy.taxa,
                  taxa_motoboy: avisoSemMotoboy.taxaMotoboy || 0,
                  taxa_empresario: avisoSemMotoboy.taxa || 0,
                  ...(avisoSemMotoboy.taxaChamado > 0 ? { taxa_chamado: avisoSemMotoboy.taxaChamado } : {}),
                  ...(avisoSemMotoboy.taxaRetorno > 0 ? { taxa_retorno: avisoSemMotoboy.taxaRetorno } : {}),
                  ...(avisoSemMotoboy.taxaDeslocamento > 0 ? { taxa_deslocamento: avisoSemMotoboy.taxaDeslocamento } : {}),
                  valor_pedido: avisoSemMotoboy.valorPedido,
                  valor_receber: avisoSemMotoboy.valorReceber,
                  valor_troco: avisoSemMotoboy.troco,
                  distancia_km: avisoSemMotoboy.distanciaKm,
                  metodo_calculo_km: avisoSemMotoboy.metodoCalculoKm,
                  status: "aguardando",
                  prioridade_ate: prioridadeAteReenvio,
                  turno_prioridade: turnoPrioridadeReenvio,
                  prioridade_motoboy_id: motoboyIdPrioridadeReenvio,
                }).select().single();
                if (error) { console.error("Erro ao reenviar pedido:", error); if (erroPlataformaFechada(error)) { alert("⏸️ " + erroPlataformaFechada(error)); return; } if (erroCreditoInsuficiente(error)) { alert(MSG_CREDITO_INSUFICIENTE); setAba("saldo"); return; } if (error.code === "23505") alert("⚠️ Esse pedido já foi publicado e está em andamento.\n\nÉ o mesmo cliente, endereço, forma de pagamento e valor de um pedido que ainda não foi entregue. Confira em Pedidos Ativos."); return; }
                if (temPrioridadeReenvio) {
                  idsParaNotificarReenvio.forEach(motoboyId => {
                    fetch("/api/notificar-motoboy-especifico", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        motoboyId,
                        titulo: "🏍️ Novo Pedido MotoFast!",
                        corpo: `Entrega em ${avisoSemMotoboy.bairro} — R$${avisoSemMotoboy.taxaMotoboy || avisoSemMotoboy.taxa}`,
                        pedidoId: pedidoReenviado?.id,
                      }),
                    }).catch(e => console.log("Erro ao notificar motoboy do turno fixo:", e));
                  });
                  (await idsMonitoramentoElegiveis()).filter(id => !idsParaNotificarReenvio.includes(id)).forEach(motoboyId => {
                    fetch("/api/notificar-motoboy-especifico", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        motoboyId,
                        titulo: "🏍️ Novo Pedido (aviso — não é sua prioridade)",
                        corpo: `Entrega em ${avisoSemMotoboy.bairro} — R$${avisoSemMotoboy.taxaMotoboy || avisoSemMotoboy.taxa}`,
                        pedidoId: pedidoReenviado?.id,
                      }),
                    }).catch(e => console.log("Erro ao notificar conta de monitoramento:", e));
                  });
                } else {
                  notificarMotoboysPush(
                    "🏍️ Novo Pedido MotoFast!",
                    `Entrega em ${avisoSemMotoboy.bairro} — R$${avisoSemMotoboy.taxaMotoboy || avisoSemMotoboy.taxa}`,
                    pedidoReenviado?.id
                  );
                }
                await carregarPedidos(empresa.id);
                setAvisoSemMotoboy(null);
                setAba("ativos");
              }}
              style={{width:"100%",padding:"16px",borderRadius:10,background:"#10b981",border:"none",color:"#fff",fontWeight:800,fontSize:16,cursor:"pointer",marginBottom:10}}>
              🔄 Reenviar pedido agora
            </button>
            <button
              onClick={()=>setAvisoSemMotoboy(null)}
              style={{width:"100%",padding:"12px",borderRadius:10,background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",fontWeight:700,fontSize:14,cursor:"pointer"}}>
              Fechar
            </button>
          </div>
        </div>
      )}
      {avisoCancelamentoMotoboy && (
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.92)",zIndex:400,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
          <div style={{background:"#111827",border:"2px solid #ef4444",borderRadius:16,width:"100%",maxWidth:440,padding:28,textAlign:"center"}}>
            <div style={{fontSize:56,marginBottom:12}}>⚠️</div>
            <div style={{color:"#f87171",fontWeight:900,fontSize:22,marginBottom:14}}>{avisoCancelamentoMotoboy.voltouFila ? "Motoboy saiu da sua corrida" : "Motoboy cancelou a entrega"}</div>
            <div style={{background:"#0f172a",borderRadius:10,padding:"14px 18px",marginBottom:16,textAlign:"left"}}>
              <div style={{color:"#9ca3af",fontSize:12}}>Cliente</div>
              <div style={{color:"#f9fafb",fontWeight:700,fontSize:15,marginBottom:8}}>{avisoCancelamentoMotoboy.clienteNome} — {avisoCancelamentoMotoboy.bairro}</div>
              <div style={{color:"#9ca3af",fontSize:12}}>Motivo informado pelo motoboy</div>
              <div style={{color:"#fbbf24",fontWeight:700,fontSize:15}}>{avisoCancelamentoMotoboy.motivo}</div>
            </div>
            <div style={{color:"#9ca3af",fontSize:13,marginBottom:18,lineHeight:1.6}}>
              {avisoCancelamentoMotoboy.voltouFila
                ? <><strong style={{color:"#f9fafb"}}>{avisoCancelamentoMotoboy.motoboyNome}</strong> saiu da corrida. <strong style={{color:"#34d399"}}>Já estamos chamando outros motoboys para o seu pedido</strong>. O valor da entrega continua o mesmo e você não precisa fazer nada.</>
                : <><strong style={{color:"#f9fafb"}}>{avisoCancelamentoMotoboy.motoboyNome}</strong> já saiu com o pedido de <strong style={{color:"#f9fafb"}}>{avisoCancelamentoMotoboy.clienteNome}</strong> e teve um problema. <strong style={{color:"#fbbf24"}}>Ligue para ele agora</strong> para combinar como recuperar o pedido ou entregar ao cliente.</>}
            </div>
            {avisoCancelamentoMotoboy.motoboyTel && (
              <div style={{display:"flex",gap:8,marginBottom:10}}>
                <a href={`https://wa.me/55${avisoCancelamentoMotoboy.motoboyTel.replace(/\D/g,"")}`} target="_blank" rel="noreferrer"
                  style={{flex:1,padding:"12px",borderRadius:10,background:"#10b981",color:"#fff",fontWeight:800,fontSize:14,textDecoration:"none"}}>
                  💬 WhatsApp
                </a>
                <a href={`tel:${avisoCancelamentoMotoboy.motoboyTel.replace(/\D/g,"")}`}
                  style={{flex:1,padding:"12px",borderRadius:10,background:"#3b82f6",color:"#fff",fontWeight:800,fontSize:14,textDecoration:"none"}}>
                  📱 Ligar
                </a>
              </div>
            )}
            {/* 12/11/2026: o botão "Chamar novo motoboy agora" foi REMOVIDO daqui. Esse aviso só aparece
                quando o motoboy já saiu com o pedido; nesse caso a loja precisa falar com ele primeiro,
                chamar outro motoboy na hora não resolve (o pedido está na mão do motoboy). */}
            
            <button onClick={()=>setAvisoCancelamentoMotoboy(null)}
              style={{width:"100%",padding:"12px",borderRadius:10,background:"#1f2937",border:"1px solid #374151",color:"#9ca3af",fontWeight:700,fontSize:14,cursor:"pointer"}}>
              Fechar
            </button>
          </div>
        </div>
      )}

      {/* Suporte no rodapé */}
      <div style={{maxWidth:900,margin:"0 auto",padding:"0 20px 30px"}}>
        <a href={`https://wa.me/${SUPORTE_TEL}?text=Olá, sou empresário no MotoFast e preciso de suporte`}
          target="_blank" rel="noreferrer"
          style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,background:"#0d3d2e",border:"1px solid #34d399",borderRadius:10,padding:"12px 20px",textDecoration:"none"}}>
          <span style={{fontSize:18}}>💬</span>
          <div>
            <div style={{color:"#34d399",fontWeight:700,fontSize:13}}>Suporte MotoFast</div>
            <div style={{color:"#6b7280",fontSize:11}}>{SUPORTE_HORARIO}</div>
          </div>
        </a>
      </div>
    </div>
  );
}
