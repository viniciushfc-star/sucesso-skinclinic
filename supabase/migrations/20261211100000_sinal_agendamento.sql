-- Migration gerada a partir de supabase/supabase-sinal-agendamento-colar.sql (entrou no projeto em 2026-12-10).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o colar no SQL Editor.
-- ============================================================
-- Sinal por Pix no agendamento.
--   agenda_config   a clínica liga o sinal, escolhe a % e o prazo para pagar.
--   procedures      valor fixo de sinal opcional por procedimento (vence a %).
--   agenda          situação do sinal de cada horário.
--   cobrancas_app   marca qual cobrança é sinal.
-- Nada é cancelado sozinho: sinal atrasado só avisa a clínica.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.agenda_config ADD COLUMN IF NOT EXISTS sinal_ativo boolean NOT NULL DEFAULT false;
ALTER TABLE public.agenda_config ADD COLUMN IF NOT EXISTS sinal_percentual numeric(5,2) NOT NULL DEFAULT 30;
ALTER TABLE public.agenda_config ADD COLUMN IF NOT EXISTS sinal_prazo_horas int NOT NULL DEFAULT 24;

ALTER TABLE public.procedures ADD COLUMN IF NOT EXISTS sinal_valor_fixo numeric(12,2);

ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS sinal_status text;
ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS sinal_valor numeric(12,2);
ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS sinal_cobranca_id uuid;
ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS sinal_prazo timestamptz;

ALTER TABLE public.agenda DROP CONSTRAINT IF EXISTS agenda_sinal_status_check;
ALTER TABLE public.agenda ADD CONSTRAINT agenda_sinal_status_check
  CHECK (sinal_status IS NULL OR sinal_status IN ('pendente', 'pago', 'atrasado', 'sem_cpf'));

ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS tipo text;

COMMENT ON COLUMN public.agenda.sinal_status IS 'pendente | pago | atrasado (passou do prazo, clínica avisada) | sem_cpf (Pix não gerado: falta CPF).';
COMMENT ON COLUMN public.procedures.sinal_valor_fixo IS 'Sinal fixo deste procedimento. Vazio = usa a % da clínica.';
COMMENT ON COLUMN public.cobrancas_app.tipo IS 'sinal = sinal do agendamento; vazio = cobrança comum.';

CREATE INDEX IF NOT EXISTS idx_agenda_sinal_pendente
  ON public.agenda (sinal_prazo)
  WHERE sinal_status = 'pendente';
