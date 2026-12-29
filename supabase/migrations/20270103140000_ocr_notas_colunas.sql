-- Migration gerada a partir de supabase/supabase-ocr-notas-colunas-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration ocr_notas_colunas).
-- ============================================================
-- Nota lida por foto: colunas que faltavam em ocr_notas (lote 170).
-- No banco de verdade a tabela veio de uma versão antiga, sem parsed e created_by,
-- então o CREATE TABLE IF NOT EXISTS da migration 20260922030000 não as criou.
-- estoque_entrada_nota precisa das duas. Não muda dados. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.ocr_notas ADD COLUMN IF NOT EXISTS parsed jsonb;
ALTER TABLE public.ocr_notas ADD COLUMN IF NOT EXISTS created_by uuid;

NOTIFY pgrst, 'reload schema';
