-- Migration gerada a partir de supabase/supabase-clube-assinatura-colar.sql (entrou no projeto em 2026-12-10).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o colar no SQL Editor.
-- ============================================================
-- Clube de assinatura da paciente (mensalidade pelo Pix Automático do Asaas).
--   clube_planos        planos da clínica: valor mensal, créditos de procedimentos
--                       por mês, % de desconto e a regra dos créditos não usados.
--   clube_assinaturas   quem assina qual plano, situação e as referências no Asaas.
--   clube_usos          crédito ou desconto usado na baixa de um atendimento.
--   cobrancas_app       cada mensalidade vira uma cobrança tipo 'clube'.
-- Nada é cancelado nem bloqueado sozinho: mensalidade atrasada só avisa a clínica.
-- O navegador só lê (membros da clínica); quem grava é o servidor.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.clube_planos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  nome text NOT NULL,
  descricao text,
  valor_mensal numeric(12,2) NOT NULL,
  beneficios jsonb NOT NULL DEFAULT '[]'::jsonb,
  desconto_procedimentos_pct numeric(5,2) NOT NULL DEFAULT 0,
  desconto_produtos_pct numeric(5,2) NOT NULL DEFAULT 0,
  creditos_regra text NOT NULL DEFAULT 'expira',
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.clube_planos DROP CONSTRAINT IF EXISTS clube_planos_creditos_regra_check;
ALTER TABLE public.clube_planos ADD CONSTRAINT clube_planos_creditos_regra_check
  CHECK (creditos_regra IN ('expira', 'acumula'));

COMMENT ON COLUMN public.clube_planos.beneficios IS 'Créditos por mês: [{ procedure_id, nome, quantidade }].';
COMMENT ON COLUMN public.clube_planos.creditos_regra IS 'expira = crédito não usado some na virada do mês; acumula = soma com os meses pagos.';

CREATE INDEX IF NOT EXISTS idx_clube_planos_org ON public.clube_planos (org_id);

CREATE TABLE IF NOT EXISTS public.clube_assinaturas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  plano_id uuid NOT NULL REFERENCES public.clube_planos(id) ON DELETE RESTRICT,
  client_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pendente',
  modo text NOT NULL DEFAULT 'pix_automatico',
  valor_mensal numeric(12,2) NOT NULL,
  origem text,
  provedor text,
  provedor_cliente_id text,
  provedor_autorizacao_id text,
  provedor_assinatura_id text,
  copia_e_cola text,
  qr_base64 text,
  link_pagamento text,
  inicio date,
  ultimo_pagamento_em timestamptz,
  atraso_avisado_em timestamptz,
  cancelada_em timestamptz,
  cancelada_por text,
  motivo_cancelamento text,
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.clube_assinaturas DROP CONSTRAINT IF EXISTS clube_assinaturas_status_check;
ALTER TABLE public.clube_assinaturas ADD CONSTRAINT clube_assinaturas_status_check
  CHECK (status IN ('pendente', 'ativa', 'atrasada', 'cancelada', 'recusada'));
ALTER TABLE public.clube_assinaturas DROP CONSTRAINT IF EXISTS clube_assinaturas_modo_check;
ALTER TABLE public.clube_assinaturas ADD CONSTRAINT clube_assinaturas_modo_check
  CHECK (modo IN ('pix_automatico', 'assinatura'));

COMMENT ON COLUMN public.clube_assinaturas.status IS 'pendente (falta autorizar/pagar a 1ª) | ativa | atrasada (clínica avisada) | cancelada | recusada (banco não confirmou).';
COMMENT ON COLUMN public.clube_assinaturas.modo IS 'pix_automatico = autorização no banco da paciente; assinatura = Pix ou boleto todo mês por link.';

CREATE INDEX IF NOT EXISTS idx_clube_assinaturas_org ON public.clube_assinaturas (org_id, status);
CREATE INDEX IF NOT EXISTS idx_clube_assinaturas_cliente ON public.clube_assinaturas (client_id);
CREATE INDEX IF NOT EXISTS idx_clube_assinaturas_prov_assinatura
  ON public.clube_assinaturas (provedor_assinatura_id) WHERE provedor_assinatura_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_clube_assinaturas_prov_autorizacao
  ON public.clube_assinaturas (provedor_autorizacao_id) WHERE provedor_autorizacao_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.clube_usos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  assinatura_id uuid NOT NULL REFERENCES public.clube_assinaturas(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  agenda_id uuid,
  procedure_id uuid,
  tipo text NOT NULL,
  quantidade int NOT NULL DEFAULT 1,
  valor_desconto numeric(12,2) NOT NULL DEFAULT 0,
  mes text NOT NULL,
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.clube_usos DROP CONSTRAINT IF EXISTS clube_usos_tipo_check;
ALTER TABLE public.clube_usos ADD CONSTRAINT clube_usos_tipo_check CHECK (tipo IN ('credito', 'desconto'));

-- Uma baixa dada duas vezes não gasta dois créditos.
CREATE UNIQUE INDEX IF NOT EXISTS uq_clube_usos_agenda
  ON public.clube_usos (assinatura_id, agenda_id) WHERE agenda_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_clube_usos_assinatura ON public.clube_usos (assinatura_id, mes);

ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS tipo text;
ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS assinatura_id uuid;
COMMENT ON COLUMN public.cobrancas_app.assinatura_id IS 'Mensalidade do clube de assinatura (tipo = clube).';

-- O mesmo aviso do Asaas não cria duas mensalidades.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cobrancas_app_clube_ref
  ON public.cobrancas_app (provedor, provedor_ref) WHERE tipo = 'clube';
CREATE INDEX IF NOT EXISTS idx_cobrancas_app_assinatura
  ON public.cobrancas_app (assinatura_id) WHERE assinatura_id IS NOT NULL;

ALTER TABLE public.clube_planos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clube_assinaturas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clube_usos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org le clube_planos" ON public.clube_planos;
CREATE POLICY "org le clube_planos" ON public.clube_planos
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le clube_assinaturas" ON public.clube_assinaturas;
CREATE POLICY "org le clube_assinaturas" ON public.clube_assinaturas
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le clube_usos" ON public.clube_usos;
CREATE POLICY "org le clube_usos" ON public.clube_usos
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
