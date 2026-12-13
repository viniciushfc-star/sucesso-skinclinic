-- Migration gerada a partir de supabase/supabase-finalizar-atendimento-colar.sql (entrou no projeto em 2026-12-13).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o script colar no SQL Editor.
-- ============================================================
-- "Finalizar atendimento" (agenda): o que foi feito + pagamento numa tela só.
--   agenda.atendido_em      o que foi feito já está anotado (fica "atendido, aguardando pagamento")
--   agenda.baixa_em         a baixa do atendimento foi dada (trava: a mesma baixa não passa duas vezes)
--   cobrancas_app.detalhes  Pix do atendimento: a conta e as escolhas (pacote, clube, crédito, vale),
--                           para a baixa sair igual quando o Pix cai
--   cobrancas_app.tipo      'atendimento' = Pix gerado no Finalizar atendimento
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS atendido_em timestamptz;
ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS baixa_em timestamptz;

ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS tipo text;
ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS detalhes jsonb;

COMMENT ON COLUMN public.agenda.atendido_em IS 'O que foi feito já está anotado (passo 1 do Finalizar atendimento).';
COMMENT ON COLUMN public.agenda.baixa_em IS 'Baixa do atendimento dada (manual ou pelo Pix). Trava contra baixa repetida.';
COMMENT ON COLUMN public.cobrancas_app.detalhes IS 'Pix do atendimento: { escolhas, calculo } usados na baixa quando o Pix cai.';
COMMENT ON COLUMN public.cobrancas_app.tipo IS 'sinal | vale | clube | atendimento (Finalizar atendimento); vazio = cobrança comum.';

CREATE INDEX IF NOT EXISTS idx_agenda_aguardando_pagamento
  ON public.agenda (org_id, data)
  WHERE atendido_em IS NOT NULL AND baixa_em IS NULL;

CREATE INDEX IF NOT EXISTS idx_cobrancas_app_atendimento_aberto
  ON public.cobrancas_app (agenda_id)
  WHERE tipo = 'atendimento' AND status = 'aguardando_pagamento';
