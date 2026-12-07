/**
 * POST /api/cadastro-foto — foto do rosto enviada pela paciente no link de cadastro.
 * Público (sem login), por isso é apertado: só JPEG pequeno, clínica precisa existir,
 * teto por IP (http-rate-limit) e teto por clínica por dia.
 * Guarda em client-photos/<clínica>/cadastro-link/<código>.jpg e devolve só o código;
 * quem liga a foto à ficha é o banco (create_public_pre_cadastro), na ficha nova.
 */

import { randomUUID } from "node:crypto";
import { getAdminClient } from "../lib/api-auth.js";
import { caminhoFotoCadastro, conferirFotoCadastro } from "../js/utils/cadastro-publico.js";

const BUCKET = "client-photos";
const TETO_DIA = 100;

export default async function cadastroFoto(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Método não permitido" });
  }
  const orgId = String(req.body?.org || "").trim().toLowerCase();
  const ref = randomUUID();
  const caminho = caminhoFotoCadastro(orgId, ref);
  if (!caminho) return res.status(400).json({ error: "Link inválido." });

  const foto = conferirFotoCadastro(req.body?.foto);
  if (!foto.ok) return res.status(400).json({ error: foto.erro });

  const admin = getAdminClient();
  const { data: org } = await admin.from("organizations").select("id").eq("id", orgId).maybeSingle();
  if (!org) return res.status(400).json({ error: "Link inválido." });

  const { data: recentes } = await admin.storage
    .from(BUCKET)
    .list(`${orgId}/cadastro-link`, { limit: TETO_DIA, sortBy: { column: "created_at", order: "desc" } });
  const ontem = Date.now() - 86400000;
  const hoje = (recentes || []).filter((o) => new Date(o.created_at || 0).getTime() > ontem).length;
  if (hoje >= TETO_DIA) return res.status(429).json({ error: "Muitas fotos hoje. Envie o cadastro sem foto." });

  const { error } = await admin.storage
    .from(BUCKET)
    .upload(caminho, Buffer.from(foto.base64, "base64"), { contentType: "image/jpeg", upsert: false });
  if (error) {
    console.error("[cadastro-foto]", error.message);
    return res.status(500).json({ error: "Não foi possível guardar a foto." });
  }
  return res.status(200).json({ ok: true, ref });
}
