-- Migration gerada a partir de supabase/supabase-cobranca-pix-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- Cobrança por Pix (em stand by até a operadora ser definida).
--   cobrancas_app ganha os dados do Pix (copia e cola, QR, validade) e da baixa.
--   O mesmo Pix nunca vira dois lançamentos no financeiro
--   (financeiro.webhook_event_id único quando preenchido).
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS provedor text;
ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS provedor_ref text;
ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS copia_e_cola text;
ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS qr_base64 text;
ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS link_pagamento text;
ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS expira_em timestamptz;
ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS pago_em timestamptz;
ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS valor_pago numeric(12,2);

CREATE UNIQUE INDEX IF NOT EXISTS uq_cobrancas_app_provedor_ref
  ON public.cobrancas_app (provedor, provedor_ref)
  WHERE provedor_ref IS NOT NULL;

-- Um aviso de pagamento = um lançamento. Se já houver repetido, avisa em vez de apagar.
DO $$
DECLARE
  v integer;
BEGIN
  SELECT count(*) INTO v FROM (
    SELECT 1 FROM public.financeiro WHERE webhook_event_id IS NOT NULL
    GROUP BY webhook_event_id HAVING count(*) > 1
  ) x;
  IF v > 0 THEN
    RAISE EXCEPTION 'Há % lançamentos repetidos com o mesmo aviso de pagamento. Revise-os antes; nada foi alterado.', v;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_financeiro_webhook_event
  ON public.financeiro (webhook_event_id)
  WHERE webhook_event_id IS NOT NULL;
