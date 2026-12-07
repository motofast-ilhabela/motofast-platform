import { createClient } from '@supabase/supabase-js';

const CONTAS_MONITORAMENTO_IDS = [
  "c98107a7-1fd1-4429-9502-d8496501347d",
  "a8cc6740-ca4d-4bb1-9292-0b81ce8f18be",
];


// Trava de segurança (07/11/2026): só envia o push se o pedido existir e ainda
// estiver aguardando motoboy, e não repete o mesmo push em menos de 30 s.
// O conteúdo do push (título, corpo, data.pedidoId, canal, prioridade) NÃO muda.
// Obs.: o limite de 30 s fica na memória da instância do servidor (Vercel), então
// é um freio simples, não uma garantia absoluta.
const JANELA_REPETICAO_MS = 30 * 1000;
const ultimosEnvios = new Map();
function repetidoRecente(chave) {
  const agora = Date.now();
  for (const [k, t] of ultimosEnvios) if (agora - t > JANELA_REPETICAO_MS) ultimosEnvios.delete(k);
  if (ultimosEnvios.has(chave)) return true;
  ultimosEnvios.set(chave, agora);
  return false;
}

// Muro de contas de teste (07/12/2026): descobre se o pedido é de uma loja marcada
// como conta de teste (empresarios.conta_teste). Pedido de teste só vai para
// motoboy de teste; pedido real só vai para motoboy real.
async function pedidoEhDeTeste(supabaseAdmin, empresarioId) {
  if (!empresarioId) return false;
  const { data } = await supabaseAdmin
    .from('empresarios').select('conta_teste').eq('id', empresarioId).maybeSingle();
  return data?.conta_teste === true;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método não permitido" });
  }
  const { titulo, corpo, pedidoId } = req.body || {};
  if (!titulo || !corpo) {
    return res.status(400).json({ error: "titulo e corpo são obrigatórios" });
  }
  if (!pedidoId) {
    return res.status(400).json({ error: "pedidoId é obrigatório" });
  }
  const REST_API_KEY = process.env.ONESIGNAL_REST_API_KEY;
  const APP_ID = "df32f4f0-4280-4127-9d84-ec8a0a05328c";
  const SUPABASE_URL = "https://eynpjqhjkwwdpemsospy.supabase.co";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!REST_API_KEY) {
    console.error("ONESIGNAL_REST_API_KEY não configurada nas variáveis de ambiente da Vercel");
    return res.status(500).json({ error: "Chave do OneSignal não configurada no servidor" });
  }
  if (!SERVICE_ROLE_KEY) {
    console.error("SUPABASE_SERVICE_ROLE_KEY não configurada nas variáveis de ambiente da Vercel");
    return res.status(500).json({ error: "Chave do Supabase não configurada no servidor" });
  }
  try {
    const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // Só toca o alarme de pedido que existe e ainda está aguardando motoboy.
    const { data: pedidoAlvo, error: erroPedido } = await supabaseAdmin
      .from("pedidos").select("id, status, motoboys_cancelaram, empresario_id").eq("id", pedidoId).maybeSingle();
    if (erroPedido) return res.status(400).json({ error: erroPedido.message });
    if (!pedidoAlvo || pedidoAlvo.status !== "aguardando") {
      console.log("[notificar-motoboys] Pedido inexistente ou não está aguardando — nada enviado.", pedidoId);
      return res.status(409).json({ error: "Pedido não está aguardando motoboy" });
    }
    if (repetidoRecente("todos:" + pedidoId)) {
      console.log("[notificar-motoboys] Mesmo push enviado há menos de 30 s — ignorado.", pedidoId);
      return res.status(200).json({ success: true, ignorado: "repetido_30s" });
    }

    // Muro de contas de teste (07/12/2026): pedido de loja de teste só avisa motoboys de
    // teste; pedido de loja real só avisa motoboys reais.
    const pedidoTeste = await pedidoEhDeTeste(supabaseAdmin, pedidoAlvo.empresario_id);

    // CORRIGIDO em 02/10/2026: antes esse endpoint mandava o push pra "Total
    // Subscriptions" — todo aparelho que já autorizou notificação alguma
    // vez no OneSignal, sem filtro nenhum. Isso fazia o alarme de corrida
    // nova tocar em motoboy offline, bloqueado, já ocupado em outra
    // entrega, e até em celular que já foi de um motoboy e depois deslogou.
    // Agora busca no banco quem realmente pode receber: online, ativo, não
    // banido, não bloqueado, e sem outra entrega em andamento (exceto as
    // contas de monitoramento, que podem acumular mais de uma).
    const { data: candidatosDB, error: erroCandidatos } = await supabaseAdmin
      .from("motoboys")
      .select("id")
      .eq("online", true)
      .eq("ativo", true)
      .eq("banido", false)
      .eq("bloqueado", false)
      .eq("conta_teste", pedidoTeste);
    if (erroCandidatos) {
      console.error("[notificar-motoboys] Erro ao buscar candidatos:", erroCandidatos);
      return res.status(400).json({ error: erroCandidatos.message });
    }
    const idsCandidatos = (candidatosDB || []).map(m => m.id);

    let idsElegiveis = idsCandidatos;
    if (idsCandidatos.length > 0) {
      const { data: ocupadosDB, error: erroOcupados } = await supabaseAdmin
        .from("pedidos")
        .select("motoboy_id")
        .in("motoboy_id", idsCandidatos)
        .in("status", ["aceito", "saiu_estabelecimento"]);
      if (erroOcupados) {
        console.error("[notificar-motoboys] Erro ao buscar ocupados:", erroOcupados);
        return res.status(400).json({ error: erroOcupados.message });
      }
      const idsOcupados = new Set((ocupadosDB || []).map(p => p.motoboy_id));
      idsElegiveis = idsCandidatos.filter(id =>
        !idsOcupados.has(id) || CONTAS_MONITORAMENTO_IDS.includes(id)
      );
    }

    // 28/11/2026: quem CANCELOU este pedido (pedidos.motoboys_cancelaram) nunca mais recebe o
    // push dele. O push é enviado por external_id do motoboy, que o OneSignal entrega em TODOS
    // os aparelhos da mesma conta; então excluir o id aqui vale pra todos os celulares dele.
    // Ele continua recebendo os OUTROS pedidos normalmente.
    const cancelaram = Array.isArray(pedidoAlvo.motoboys_cancelaram)
      ? new Set(pedidoAlvo.motoboys_cancelaram.map(String))
      : new Set();
    if (cancelaram.size > 0) {
      const antes = idsElegiveis.length;
      idsElegiveis = idsElegiveis.filter(id => !cancelaram.has(String(id)));
      if (antes !== idsElegiveis.length) {
        console.log(`[notificar-motoboys] ${antes - idsElegiveis.length} motoboy(s) que cancelaram este pedido foram excluídos do push.`, pedidoId);
      }
    }

    if (idsElegiveis.length === 0) {
      console.log("[notificar-motoboys] Nenhum motoboy elegível agora — nada enviado.");
      return res.status(200).json({ success: true, recipients: 0, elegiveis: 0 });
    }

    const response = await fetch("https://api.onesignal.com/notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Key ${REST_API_KEY}`,
      },
      body: JSON.stringify({
        app_id: APP_ID,
        include_external_user_ids: idsElegiveis.map(String),
        channel_for_external_user_ids: "push",
        target_channel: "push",
        headings: { en: titulo },
        contents: { en: corpo },
        url: "https://motofast-platform.vercel.app/motoboy",
        data: pedidoId ? { pedidoId: String(pedidoId) } : undefined,
        ttl: 600,
        priority: 10,
        android_visibility: 1,
        android_channel_id: "21ab798f-74a5-45ee-9f18-7958bc765933",
        ios_sound: "default",
      }),
    });
    const data = await response.json();

    console.log("[notificar-motoboys] Resposta completa do OneSignal:", JSON.stringify(data));
    console.log(`[notificar-motoboys] Elegíveis: ${idsElegiveis.length} · Destinatários alcançados (recipients): ${data.recipients ?? "não informado"}`);
    if (data.errors) {
      console.error("[notificar-motoboys] OneSignal retornou erros mesmo com status 200:", JSON.stringify(data.errors));
    }

    if (!response.ok) {
      console.error("Erro ao enviar notificação OneSignal:", data);
      return res.status(response.status).json({ error: data });
    }
    return res.status(200).json({ success: true, data, elegiveis: idsElegiveis.length });
  } catch (err) {
    console.error("Erro ao enviar push:", err);
    return res.status(500).json({ error: err.message });
  }
}
