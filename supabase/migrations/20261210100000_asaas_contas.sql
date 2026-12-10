-- Migration gerada a partir de supabase/supabase-asaas-colar.sql (entrou no projeto em 2026-12-10).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- Recebimentos pelo Asaas (Pix e nota fiscal no CNPJ da clínica).
--   contas_pagamento   uma conta Asaas por clínica. A chave fica cifrada
--                      e esta tabela NÃO é lida pelo navegador: só o servidor
--                      (service role) lê e grava. A tela vê o status pela API.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.contas_pagamento (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  provedor text NOT NULL DEFAULT 'asaas',
  account_id text,
  wallet_id text,
  api_key_cifrada text NOT NULL,
  nome_conta text,
  origem text,
  ambiente text,
  webhook_ok boolean NOT NULL DEFAULT false,
  ativo boolean NOT NULL DEFAULT true,
  conectado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Sem nenhuma política: com RLS ligado, ninguém do navegador lê nem grava.
ALTER TABLE public.contas_pagamento ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.contas_pagamento FROM anon, authenticated;

-- Aviso de nota do Asaas acha a nota pela referência dele.
CREATE INDEX IF NOT EXISTS idx_notas_fiscais_provedor_ref
  ON public.notas_fiscais (provedor, provedor_ref)
  WHERE provedor_ref IS NOT NULL;
