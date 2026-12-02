-- Migration gerada a partir de supabase/supabase-funil-vendas-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-02 (rodado no SQL Editor).
-- ============================================================
-- Funil de vendas (leads) no Relacionamento.
--   leads: quem ainda não é paciente, com origem, campanha, etapa,
--   próximo contato (follow-up), motivo de perda e conversão em paciente.
--   lead_contatos: histórico de cada conversa com o lead.
--   A equipe da clínica lê e grava; só quem é master apaga.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  nome text NOT NULL,
  phone text,
  email text,
  interesse text,
  origem text,
  campanha text,
  etapa text NOT NULL DEFAULT 'novo' CHECK (etapa IN ('novo', 'contato', 'avaliacao', 'proposta', 'ganho', 'perdido')),
  valor_estimado numeric(12,2),
  proximo_contato date,
  motivo_perda text,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  convertido_em timestamptz,
  notas text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_leads_org_etapa ON public.leads (org_id, etapa);
CREATE INDEX IF NOT EXISTS idx_leads_org_created ON public.leads (org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.lead_contatos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  canal text NOT NULL DEFAULT 'whatsapp' CHECK (canal IN ('whatsapp', 'ligacao', 'instagram', 'presencial', 'email', 'outro')),
  resumo text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lead_contatos_lead ON public.lead_contatos (lead_id, created_at DESC);

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_contatos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.leads FROM anon;
REVOKE ALL ON public.lead_contatos FROM anon;

DROP POLICY IF EXISTS "membros leem leads" ON public.leads;
CREATE POLICY "membros leem leads" ON public.leads FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "membros criam leads" ON public.leads;
CREATE POLICY "membros criam leads" ON public.leads FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "membros atualizam leads" ON public.leads;
CREATE POLICY "membros atualizam leads" ON public.leads FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()))
  WITH CHECK (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "master apaga leads" ON public.leads;
CREATE POLICY "master apaga leads" ON public.leads FOR DELETE TO authenticated
  USING (public.is_master_for_org(org_id));

DROP POLICY IF EXISTS "membros leem lead_contatos" ON public.lead_contatos;
CREATE POLICY "membros leem lead_contatos" ON public.lead_contatos FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "membros criam lead_contatos" ON public.lead_contatos;
CREATE POLICY "membros criam lead_contatos" ON public.lead_contatos FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT public.org_ids_of_uid()));
