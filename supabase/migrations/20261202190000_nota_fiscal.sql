-- Migration gerada a partir de supabase/supabase-nota-fiscal-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- Nota fiscal de serviço (NFS-e) pelo app — preparado, em stand by.
--   organizations: dados fiscais da clínica (inscrição municipal, código
--   do serviço, alíquota do ISS, descrição padrão) e se emite sozinho.
--   notas_fiscais: uma nota por recebimento do Financeiro (financeiro_id único).
--   A equipe vê as notas; só o servidor grava (o emissor fica no servidor).
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS nfse_inscricao_municipal text;
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS nfse_codigo_servico text;
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS nfse_aliquota_iss numeric(4,2);
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS nfse_descricao_padrao text;
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS nfse_emissao_auto boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.notas_fiscais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  financeiro_id uuid UNIQUE,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  valor numeric(12,2) NOT NULL CHECK (valor > 0),
  descricao text NOT NULL,
  tomador_nome text,
  tomador_cpf text,
  codigo_servico text,
  aliquota_iss numeric(4,2),
  status text NOT NULL DEFAULT 'processando' CHECK (status IN ('processando', 'autorizada', 'erro', 'cancelada')),
  numero text,
  codigo_verificacao text,
  pdf_url text,
  xml_url text,
  provedor text,
  provedor_ref text,
  teste boolean NOT NULL DEFAULT false,
  origem text NOT NULL DEFAULT 'manual' CHECK (origem IN ('manual', 'automatica')),
  erro text,
  emitida_em timestamptz,
  cancelada_em timestamptz,
  cancel_motivo text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notas_fiscais_org ON public.notas_fiscais (org_id, created_at DESC);

ALTER TABLE public.notas_fiscais ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.notas_fiscais FROM anon, authenticated;
REVOKE ALL ON public.notas_fiscais FROM anon;

DROP POLICY IF EXISTS "membros leem notas_fiscais" ON public.notas_fiscais;
CREATE POLICY "membros leem notas_fiscais" ON public.notas_fiscais FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()));
