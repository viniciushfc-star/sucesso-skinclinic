-- Migration gerada a partir de supabase/supabase-assinaturas-clinica-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-02 (rodado no SQL Editor).
-- ============================================================
-- Assinatura de cada clínica no SkinClinic (Essencial R$ 98 / Com IA R$ 149).
--   assinaturas_clinica: uma linha por clínica com plano, situação,
--   fim do teste, vencimento e o plano que a clínica pediu para trocar.
--   Clínica sem linha = piloto, tudo liberado (ninguém perde acesso).
--   A equipe da clínica só lê; quem grava é o servidor (/api/assinatura).
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.assinaturas_clinica (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  plano text NOT NULL DEFAULT 'ia' CHECK (plano IN ('essencial', 'ia')),
  status text NOT NULL DEFAULT 'teste' CHECK (status IN ('piloto', 'teste', 'ativa', 'atrasada', 'suspensa', 'cancelada')),
  valor_mensal numeric(10,2),
  teste_ate date,
  vence_em date,
  plano_pedido text CHECK (plano_pedido IS NULL OR plano_pedido IN ('essencial', 'ia')),
  pedido_em timestamptz,
  pedido_por uuid,
  observacao text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

ALTER TABLE public.assinaturas_clinica ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.assinaturas_clinica FROM anon, authenticated;
REVOKE ALL ON public.assinaturas_clinica FROM anon;

DROP POLICY IF EXISTS "membros leem assinaturas_clinica" ON public.assinaturas_clinica;
CREATE POLICY "membros leem assinaturas_clinica" ON public.assinaturas_clinica FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()));
