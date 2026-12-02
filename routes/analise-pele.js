/**
 * Análise de Pele por IA (MVP) — API
 * Recebe token, consentimento, imagens (base64), respostas.
 * Chama IA com prompt canônico (linguagem "pode estar relacionado a..."); salva via RPC submit_analise_pele.
 * Não diagnostica; profissional valida depois.
 */

import { createClient } from "@supabase/supabase-js";
import { askAI, COMPLEXITY } from "../ai/core/index.js";
import { ANALISE_PELE_BUCKET, publicSubmitAnaliseBody } from "../lib/analise-pele-storage.js";
import { exigirPlanoComIA } from "../lib/api-auth.js";

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

const BUCKET = ANALISE_PELE_BUCKET;

const PROMPT_CANON = `
Você é uma camada de organização e explicação para pré-anamnese de pele, inspirada no uso responsável de IA em clínicas. Você NÃO é dermatologista virtual, NÃO diagnostica, NÃO prescreve, NÃO promete resultado.

REGRAS OBRIGATÓRIAS:
- Use SEMPRE linguagem como: "pode estar relacionado a…", "costuma aparecer quando…", "vale investigar com um profissional…".
- NUNCA use termos definitivos nem feche diagnóstico.
- Imagem é entrada para contexto; relacione o que observa com as respostas do cliente.
- Tom: educativo, calmo, responsável, humano, sem alarme.

FRASES-GUIA (respeite):
- "Imagem sem contexto não é análise."
- "A IA organiza, o profissional valida."
- "Análise prepara o cuidado, não substitui o encontro."

Respostas do cliente (contexto humano):
${"{{RESPOSTAS}}"}

Com base nas imagens e nas respostas acima, produza um texto em português, em parágrafos curtos, que:
1) Organize os pontos de atenção visuais que você observa (sem diagnosticar).
2) Relacione com o que o cliente disse (queixa, o que já tentou, como se sente).
3) Sugira o que "vale investigar com um profissional" e o que "pode estar relacionado a".
4) Termine com: "Essa análise será validada por um profissional." E depois: "Esta análise existe para aproximar pessoas do cuidado profissional, mesmo à distância."
5) Inclua, se fizer sentido: "Você pode refazer a análise quando quiser (por exemplo, após um tratamento) para acompanhar mudanças."

Retorne APENAS o texto da análise, sem título extra nem JSON.
`;

/**
 * O plano da clínica inclui IA? Só o bloqueio por plano devolve motivo;
 * erro de leitura libera (mesma regra das rotas da equipe).
 * @returns {Promise<string>} "" = liberada; texto = motivo do bloqueio
 */
export async function motivoSemIAPlano(orgId, opts = {}) {
  try {
    await exigirPlanoComIA(orgId, opts);
    return "";
  } catch (e) {
    if (e?.code === "plano") return e.message || "Plano sem IA.";
    console.warn("[ANALISE-PELE] plano não conferido; IA liberada:", e?.message || e);
    return "";
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();

  let liberacaoUsada = null;
  const devolver = async () => {
    if (!liberacaoUsada) return;
    const id = liberacaoUsada;
    liberacaoUsada = null;
    const { error } = await supabase.rpc("devolver_liberacao_analise", { p_id: id });
    if (error) console.error("[ANALISE-PELE] devolver liberação:", error);
  };

  try {
    const { token, consentimento_imagens, menor_responsavel, imagens, respostas } = req.body || {};
    if (req.body?.client_id || req.body?.org_id) {
      console.warn("[ANALISE-PELE] client_id/org_id do body ignorados; usando sessão do token");
    }

    if (!token || !consentimento_imagens) {
      return res.status(400).json({
        error: "Token e consentimento para uso das imagens são obrigatórios.",
      });
    }

    const { data: session, error: sessionError } = await supabase.rpc(
      "get_client_session_by_token",
      { p_token: token }
    );
    if (sessionError || !session?.length) {
      return res.status(401).json({ error: "Sessão inválida ou expirada." });
    }
    const { client_id, org_id } = session[0];
    if (!client_id || !org_id) {
      return res.status(401).json({ error: "Sessão inválida ou expirada." });
    }

    const arrImages = Array.isArray(imagens) ? imagens : [];
    if (arrImages.filter(Boolean).length < 2) {
      return res.status(400).json({
        error: "Envie pelo menos duas fotos (frontal e lateral).",
      });
    }
    const nomeResp = String(menor_responsavel || "").trim();
    if (req.body?.sou_menor && nomeResp.length < 3) {
      return res.status(400).json({
        error: "Para menor de idade, informe o nome do responsável legal.",
      });
    }
    // A clínica libera cada análise. Gasta a liberação ANTES da IA: sem liberação, nada é cobrado.
    const { data: liberacaoId, error: libError } = await supabase.rpc("consumir_liberacao_analise", { p_token: token });
    liberacaoUsada = liberacaoId || null;
    if (libError) {
      if (/ANALISE_NAO_LIBERADA/.test(String(libError.message || ""))) {
        return res.status(403).json({
          error: "A clínica ainda não liberou uma nova análise para você. Peça à clínica quando for a hora.",
        });
      }
      console.error("[ANALISE-PELE] liberação:", libError);
      return res.status(500).json({ error: "Não foi possível conferir a liberação. Tente de novo em instantes." });
    }

    const respostasObj = respostas && typeof respostas === "object" ? respostas : {};
    const promptText = PROMPT_CANON.replace(
      "{{RESPOSTAS}}",
      JSON.stringify(respostasObj, null, 2)
    );

    const IA_INDISPONIVEL =
      "Não foi possível gerar análise visual desta vez. Suas respostas foram registradas e um profissional poderá entrar em contato para validar e complementar.";
    let ia_preliminar = "";
    // Análise com IA é do plano Com IA. Sem ela, fotos e respostas seguem para a profissional.
    const semIA = await motivoSemIAPlano(org_id, { admin: supabase });
    if (semIA) {
      ia_preliminar = IA_INDISPONIVEL + "\n\n[Equipe] " + semIA;
    } else if (arrImages.length > 0 && process.env.OPENAI_KEY) {
      // Falha da IA (chave, crédito, orçamento) não pode impedir a paciente de enviar.
      try {
        const content = [
          { type: "text", text: promptText },
          ...arrImages.slice(0, 5).map((img) => {
            const url = typeof img === "string" && img.startsWith("data:") ? img : `data:image/jpeg;base64,${img}`;
            return { type: "image_url", image_url: { url } };
          }),
        ];
        const { content: reply } = await askAI({
          userId: `org:${org_id}`,
          orgId: org_id,
          feature: "analise-pele",
          messages: [{ role: "user", content }],
          complexity: COMPLEXITY.RARE,
          checks: {},
          outputType: "analysis",
          systemInstruction: "",
          skipCache: true,
          extraCreateOptions: { max_tokens: 600 },
        });
        ia_preliminar = (reply || "").trim() || IA_INDISPONIVEL;
      } catch (iaErr) {
        const motivo = String(iaErr?.message || "erro desconhecido").replace(/sk-[\w-]+/g, "sk-…").slice(0, 160);
        console.error("[ANALISE-PELE] IA falhou; análise salva sem texto da IA:", motivo);
        // Só a equipe vê ia_preliminar (a resposta à paciente remove este campo).
        ia_preliminar = IA_INDISPONIVEL + "\n\n[Equipe] IA indisponível: " + motivo;
      }
    } else {
      ia_preliminar = IA_INDISPONIVEL;
    }

    let imagensPaths = [];
    try {
      const pathPrefix = `${org_id}/${client_id}/${Date.now()}`;
      for (let i = 0; i < arrImages.length; i++) {
        const img = arrImages[i];
        let base64 = typeof img === "string" ? img : "";
        if (base64.startsWith("data:")) {
          base64 = base64.replace(/^data:image\/\w+;base64,/, "");
        }
        if (!base64) continue;
        const buf = Buffer.from(base64, "base64");
        const path = `${pathPrefix}/foto_${i}.jpg`;
        const { error: uploadError } = await supabase.storage
          .from(BUCKET)
          .upload(path, buf, { contentType: "image/jpeg", upsert: true });
        if (!uploadError) {
          imagensPaths.push(path);
        } else {
          console.warn("[ANALISE-PELE] upload falhou");
        }
      }
    } catch (storageErr) {
      console.warn("[ANALISE-PELE] Storage upload failed");
    }

    const { data: insertResult, error: insertError } = await supabase.rpc(
      "submit_analise_pele",
      {
        p_token: token,
        p_consentimento_imagens: true,
        p_menor_responsavel: menor_responsavel || null,
        p_imagens: imagensPaths,
        p_respostas: respostasObj,
        p_ia_preliminar: ia_preliminar,
      }
    );

    if (insertError) {
      console.error("[ANALISE-PELE] RPC submit_analise_pele:", insertError);
      // Não salvou: a paciente não perde a liberação.
      await devolver();
      return res.status(500).json({
        error: "Erro ao salvar a análise. Tente novamente.",
      });
    }

    const id = insertResult?.id;
    if (id && liberacaoId) {
      await supabase.from("analise_pele_liberacoes").update({ analise_id: id }).eq("id", liberacaoId);
    }
    liberacaoUsada = null;

    return res.status(200).json(
      publicSubmitAnaliseBody({
        id,
        status: "aguardando_validacao",
        message: "Análise registrada. Um profissional fará a validação.",
      })
    );
  } catch (err) {
    console.error("[ANALISE-PELE]", err);
    await devolver();
    return res.status(500).json({
      error: "Erro ao processar a análise. Tente novamente.",
    });
  }
}

