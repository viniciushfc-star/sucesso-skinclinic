-- Migration gerada a partir de supabase/supabase-historico-fichas-trava-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration historico_fichas_trava).
-- ============================================================
-- Histórico das fichas travado (lote 175): a equipe lê, ninguém escreve, altera ou apaga pelo app.
--   Apagar uma ficha também não leva mais o histórico dela junto.
--   O contador continua sem ver (regra "contador sem prontuario").
-- Não muda dados. Pode rodar de novo.
-- ============================================================
ALTER TABLE public.anamnesis_audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "org anamnesis_audit_log" ON public.anamnesis_audit_log;
DROP POLICY IF EXISTS "equipe le historico das fichas" ON public.anamnesis_audit_log;
CREATE POLICY "equipe le historico das fichas" ON public.anamnesis_audit_log
  FOR SELECT TO authenticated USING (org_id IN (SELECT public.org_ids_of_uid()));
REVOKE ALL ON public.anamnesis_audit_log FROM anon, authenticated;
GRANT SELECT ON public.anamnesis_audit_log TO authenticated;
ALTER TABLE public.anamnesis_audit_log DROP CONSTRAINT IF EXISTS anamnesis_audit_log_registro_id_fkey;
