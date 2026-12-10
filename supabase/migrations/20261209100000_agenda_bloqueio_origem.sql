-- Migration gerada a partir de supabase/supabase-agenda-bloqueio-origem-colar.sql (entrou no projeto em 2026-12-09).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o script colar no SQL Editor.
-- ============================================================
-- Agenda: bloqueio de horário com origem (Bluma, Poche, HLife, Outro).
--   Quem atende por outras plataformas marca no SkinClinic o horário que
--   ficou ocupado lá. A agenda passa a mostrar "Ocupado – Bluma" etc.
--   origem vazia ou 'google' = bloco que veio da sincronização do Google
--   (a sincronização só apaga e recria esses; os manuais ficam).
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.external_calendar_blocks
  ADD COLUMN IF NOT EXISTS origem text;

ALTER TABLE public.external_calendar_blocks
  DROP CONSTRAINT IF EXISTS chk_external_blocks_origem_tam;
ALTER TABLE public.external_calendar_blocks
  ADD CONSTRAINT chk_external_blocks_origem_tam CHECK (origem IS NULL OR length(origem) <= 40);

COMMENT ON COLUMN public.external_calendar_blocks.origem IS 'De onde veio o horário ocupado: google (ou vazio) = sincronização do Google; outro texto = bloqueio manual com a plataforma (ex.: Bluma). Sem nome de cliente.';
