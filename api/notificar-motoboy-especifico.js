import { createClient } from '@supabase/supabase-js';

// Função de servidor — dispara notificação push SÓ PRA UM motoboy específico,
// via OneSignal. Diferente de /api/notificar-motoboys.js (que manda pra todo
// mundo de uma vez, usado no sistema antigo de "quem pegar, pegou"), esse
// arquivo usa "include_external_user_ids" com o ID do motoboy, pra atingir
// apenas o destinatário exato — peça central do sistema de rodízio.
//
// CORRIGIDO em 15/09/2026: usava "include_aliases" (sistema mais novo de
// alias unificado do OneSignal), mas descobrimos que uma fatia real de
// motoboys em produção (3 de 7 testados, contas normais) dava erro
// "invalid_aliases" — o app deles deve registrar o dispositivo pelo sistema
// antigo de external_user_id, não pelo unificado. Trocado pra
// "include_external_user_ids", que é o que bate com esse registro.
//
// IMPORTANTE: isso só funciona se o app do motoboy chamar
// OneSignal.login(motoboyId) ao entrar (associando o external_id dele ao ID
// real na tabela motoboys). Precisa confirmar isso no Motoboy.jsx antes de
// usar isso em produção.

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
  // CORS — adicionado em 07/09/2026 pra permitir chamadas vindas do app
  // nativo (Capacitor/WebView), que faz preflight OPTIONS antes do POST de
  // verdade. Sem isso, o navegador do app bloqueava a chamada com 405 antes
  // mesmo dela chegar aqui. Não muda nada do comportamento pro site.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método não permitido" });
  }
  const { motoboyId, titulo, corpo, pedidoId } = req.body || {};
  if (!motoboyId || !titulo || !corpo) {
    return res.status(400).json({ error: "motoboyId, titulo e corpo são obrigatórios" });
  }
  if (!pedidoId) {
    return res.status(400).json({ error: "pedidoId é obrigatório" });
  }
  const SUPABASE_URL = "https://eynpjqhjkwwdpemsospy.supabase.co";
  const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!SERVICE_ROLE_KEY) {
    console.error("SUPABASE_SERVICE_ROLE_KEY não configurada nas variáveis de ambiente da Vercel");
    return res.status(500).json({ error: "Chave do Supabase não configurada no servidor" });
  }
  try {
    const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const { data: pedidoAlvo, error: erroPedido } = await supabaseAdmin
      .from("pedidos").select("id, status, motoboys_cancelaram, empresario_id").eq("id", pedidoId).maybeSingle();
    if (erroPedido) return res.status(400).json({ error: erroPedido.message });
    if (!pedidoAlvo || pedidoAlvo.status !== "aguardando") {
      console.log("[notificar-motoboy-especifico] Pedido inexistente ou não está aguardando — nada enviado.", pedidoId);
      return res.status(409).json({ error: "Pedido não está aguardando motoboy" });
    }
    // Muro de contas de teste (07/12/2026): pedido de loja de teste só toca em motoboy de teste,
    // e pedido de loja real nunca toca em motoboy de teste.
    const { data: motoboyAlvo } = await supabaseAdmin
      .from("motoboys").select("conta_teste").eq("id", motoboyId).maybeSingle();
    const motoboyTeste = motoboyAlvo?.conta_teste === true;
    const pedidoTeste = await pedidoEhDeTeste(supabaseAdmin, pedidoAlvo.empresario_id);
    if (motoboyTeste !== pedidoTeste) {
      console.log("[notificar-motoboy-especifico] Motoboy e pedido de lados diferentes (conta de teste) — nada enviado.", motoboyId, pedidoId);
      return res.status(200).json({ success: true, ignorado: "lado_conta_teste" });
    }
    // 28/11/2026: se este motoboy já CANCELOU este pedido, não toca de novo em nenhum
    // aparelho dele (o push vai por external_id, que cobre todos os celulares da conta).
    if (Array.isArray(pedidoAlvo.motoboys_cancelaram) && pedidoAlvo.motoboys_cancelaram.map(String).includes(String(motoboyId))) {
      console.log("[notificar-motoboy-especifico] Motoboy já cancelou este pedido — nada enviado.", motoboyId, pedidoId);
      return res.status(200).json({ success: true, ignorado: "motoboy_cancelou" });
    }
  } catch (e) {
    console.error("[notificar-motoboy-especifico] Erro ao conferir o pedido:", e);
    return res.status(500).json({ error: e.message });
  }
  if (repetidoRecente(String(motoboyId) + ":" + pedidoId)) {
    console.log("[notificar-motoboy-especifico] Mesmo push enviado há menos de 30 s — ignorado.", motoboyId, pedidoId);
    return res.status(200).json({ success: true, ignorado: "repetido_30s" });
  }
  const REST_API_KEY = process.env.ONESIGNAL_REST_API_KEY;
  const APP_ID = "df32f4f0-4280-4127-9d84-ec8a0a05328c";
  if (!REST_API_KEY) {
    console.error("ONESIGNAL_REST_API_KEY não configurada nas variáveis de ambiente da Vercel");
    return res.status(500).json({ error: "Chave do OneSignal não configurada no servidor" });
  }
  try {
    const response = await fetch("https://api.onesignal.com/notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Key ${REST_API_KEY}`,
      },
      body: JSON.stringify({
        app_id: APP_ID,
        // Direciona só pro external_id desse motoboy específico — diferente
        // do "included_segments" usado no notificar-motoboys.js, que manda
        // pra todo mundo. Precisa que o app do motoboy tenha rodado
        // OneSignal.login(motoboyId) pra esse alias existir.
        include_external_user_ids: [String(motoboyId)],
        channel_for_external_user_ids: "push",
        target_channel: "push",
        headings: { en: titulo },
        contents: { en: corpo },
        url: "https://motofast-platform.vercel.app/motoboy",
        // Adicionado em 18/09/2026: manda o ID do pedido junto, opcional —
        // não quebra quem já chama sem mandar isso.
        data: pedidoId ? { pedidoId: String(pedidoId) } : undefined,
        priority: 10,
        android_visibility: 1,
        android_channel_id: "21ab798f-74a5-45ee-9f18-7958bc765933",
        ios_sound: "default",
      }),
    });
    const data = await response.json();
    console.log("[notificar-motoboy-especifico] Resposta completa do OneSignal:", JSON.stringify(data));
    console.log(`[notificar-motoboy-especifico] Destinatários alcançados (recipients): ${data.recipients ?? "não informado"}`);
    if (data.errors) {
      console.error("[notificar-motoboy-especifico] OneSignal retornou erros mesmo com status 200:", JSON.stringify(data.errors));
    }
    if (!response.ok) {
      console.error("Erro ao enviar notificação OneSignal:", data);
      return res.status(response.status).json({ error: data });
    }
    return res.status(200).json({ success: true, data });
  } catch (err) {
    console.error("Erro ao enviar push:", err);
    return res.status(500).json({ error: err.message });
  }
}
