-- Migration gerada a partir de supabase/supabase-vale-presente-campanhas-colar.sql (entrou no projeto em 2026-12-12).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o colar no SQL Editor.
-- ============================================================
-- Vale-presente e campanhas de mensagem.
--   vale_config            o que a clínica escolheu: venda pelo link ligada ou não,
--                          validade padrão, valor mínimo e máximo no link.
--   vales_presente         cada vale: valor em R$ ou um procedimento, quem dá,
--                          quem recebe, mensagem, validade, código e saldo.
--   vale_usos              quanto do vale foi usado em cada baixa (uso parcial).
--   cobrancas_app.vale_id  Pix do link de compra (Asaas). Pix pago = vale emitido.
--   campanhas_config       limite de WhatsApp por dia e custo estimado por mensagem.
--   campanhas              grupo de pacientes (filtro), mensagem e situação.
--   campanha_envios        uma linha por paciente: canal, enviada, entregue.
--   clients.campanhas_optout  quem pediu para não receber campanhas (LGPD).
-- Dinheiro: a venda do vale entra no Financeiro uma vez (identidade vale:…);
-- no resgate a baixa lança só o restante, sem contar duas vezes.
-- O navegador só lê (membros da clínica); quem grava é o servidor.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.vale_config (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  venda_link_ativa boolean NOT NULL DEFAULT false,
  validade_dias int NOT NULL DEFAULT 180,
  valor_minimo numeric(12,2) NOT NULL DEFAULT 50,
  valor_maximo numeric(12,2) NOT NULL DEFAULT 3000,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.vales_presente (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  codigo text NOT NULL,
  token text NOT NULL,
  tipo text NOT NULL DEFAULT 'valor',
  valor numeric(12,2) NOT NULL DEFAULT 0,
  saldo numeric(12,2) NOT NULL DEFAULT 0,
  procedure_id uuid,
  procedimento_nome text,
  de_nome text,
  para_nome text,
  para_telefone text,
  mensagem text,
  comprador_nome text,
  comprador_email text,
  comprador_telefone text,
  validade date NOT NULL,
  status text NOT NULL DEFAULT 'aguardando_pagamento',
  origem text NOT NULL DEFAULT 'recepcao',
  forma_pagamento text,
  cobranca_id uuid,
  financeiro_id uuid,
  emitido_em timestamptz,
  cancelado_em timestamptz,
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.vales_presente DROP CONSTRAINT IF EXISTS vales_presente_tipo_check;
ALTER TABLE public.vales_presente ADD CONSTRAINT vales_presente_tipo_check CHECK (tipo IN ('valor', 'procedimento'));
ALTER TABLE public.vales_presente DROP CONSTRAINT IF EXISTS vales_presente_status_check;
ALTER TABLE public.vales_presente ADD CONSTRAINT vales_presente_status_check
  CHECK (status IN ('aguardando_pagamento', 'ativo', 'usado', 'cancelado'));
ALTER TABLE public.vales_presente DROP CONSTRAINT IF EXISTS vales_presente_origem_check;
ALTER TABLE public.vales_presente ADD CONSTRAINT vales_presente_origem_check CHECK (origem IN ('recepcao', 'link'));
ALTER TABLE public.vales_presente DROP CONSTRAINT IF EXISTS vales_presente_saldo_check;
ALTER TABLE public.vales_presente ADD CONSTRAINT vales_presente_saldo_check CHECK (saldo >= 0 AND saldo <= valor);

COMMENT ON COLUMN public.vales_presente.codigo IS 'Código que a recepção digita na baixa (ex.: VP-7K3M-Q9TX).';
COMMENT ON COLUMN public.vales_presente.token IS 'Código do link vale.html?v=… (página bonita para mandar no WhatsApp).';
COMMENT ON COLUMN public.vales_presente.saldo IS 'Quanto ainda pode ser usado em R$. Procedimento: vale uma vez, inteiro.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_vales_presente_codigo ON public.vales_presente (org_id, codigo);
CREATE UNIQUE INDEX IF NOT EXISTS uq_vales_presente_token ON public.vales_presente (token);
CREATE INDEX IF NOT EXISTS idx_vales_presente_org ON public.vales_presente (org_id, status, validade);

CREATE TABLE IF NOT EXISTS public.vale_usos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  vale_id uuid NOT NULL REFERENCES public.vales_presente(id) ON DELETE CASCADE,
  agenda_id uuid,
  client_id uuid,
  valor numeric(12,2) NOT NULL DEFAULT 0,
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Uma baixa dada duas vezes não gasta o vale duas vezes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_vale_usos_agenda ON public.vale_usos (vale_id, agenda_id) WHERE agenda_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_vale_usos_org ON public.vale_usos (org_id, created_at);

ALTER TABLE public.cobrancas_app ADD COLUMN IF NOT EXISTS vale_id uuid;
COMMENT ON COLUMN public.cobrancas_app.vale_id IS 'Pix da compra de um vale-presente pelo link (tipo = vale).';

-- ---------- Campanhas ----------

CREATE TABLE IF NOT EXISTS public.campanhas_config (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  limite_diario int NOT NULL DEFAULT 100,
  custo_whatsapp numeric(8,4) NOT NULL DEFAULT 0.40,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON COLUMN public.campanhas_config.custo_whatsapp IS 'Estimativa do que a Meta cobra por mensagem de marketing no Brasil (confira na fatura).';

CREATE TABLE IF NOT EXISTS public.campanhas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  nome text NOT NULL,
  filtro jsonb NOT NULL DEFAULT '{}'::jsonb,
  mensagem text NOT NULL DEFAULT '',
  usar_portal boolean NOT NULL DEFAULT true,
  usar_whatsapp boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'enviando',
  total int NOT NULL DEFAULT 0,
  custo_estimado numeric(12,2) NOT NULL DEFAULT 0,
  confirmada_por uuid,
  confirmada_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.campanhas DROP CONSTRAINT IF EXISTS campanhas_status_check;
ALTER TABLE public.campanhas ADD CONSTRAINT campanhas_status_check CHECK (status IN ('enviando', 'concluida', 'cancelada'));
CREATE INDEX IF NOT EXISTS idx_campanhas_org ON public.campanhas (org_id, created_at);

CREATE TABLE IF NOT EXISTS public.campanha_envios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  campanha_id uuid NOT NULL REFERENCES public.campanhas(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  canal text NOT NULL,
  status text NOT NULL DEFAULT 'pendente',
  motivo text,
  meta_id text,
  enviada_em timestamptz,
  entregue_em timestamptz,
  lida_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.campanha_envios DROP CONSTRAINT IF EXISTS campanha_envios_canal_check;
ALTER TABLE public.campanha_envios ADD CONSTRAINT campanha_envios_canal_check CHECK (canal IN ('portal', 'whatsapp', 'clique'));
ALTER TABLE public.campanha_envios DROP CONSTRAINT IF EXISTS campanha_envios_status_check;
ALTER TABLE public.campanha_envios ADD CONSTRAINT campanha_envios_status_check
  CHECK (status IN ('pendente', 'enviada', 'entregue', 'lida', 'falhou', 'pulada'));

-- Ninguém recebe a mesma campanha duas vezes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_campanha_envios_paciente ON public.campanha_envios (campanha_id, client_id);
CREATE INDEX IF NOT EXISTS idx_campanha_envios_fila ON public.campanha_envios (org_id, status, canal);
CREATE INDEX IF NOT EXISTS idx_campanha_envios_meta ON public.campanha_envios (meta_id) WHERE meta_id IS NOT NULL;

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS campanhas_optout boolean NOT NULL DEFAULT false;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS campanhas_optout_em timestamptz;
COMMENT ON COLUMN public.clients.campanhas_optout IS 'A paciente pediu para não receber campanhas (LGPD). Lembretes de horário continuam.';

ALTER TABLE public.vale_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vales_presente ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vale_usos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campanhas_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campanhas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campanha_envios ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org le vale_config" ON public.vale_config;
CREATE POLICY "org le vale_config" ON public.vale_config
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le vales_presente" ON public.vales_presente;
CREATE POLICY "org le vales_presente" ON public.vales_presente
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le vale_usos" ON public.vale_usos;
CREATE POLICY "org le vale_usos" ON public.vale_usos
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le campanhas_config" ON public.campanhas_config;
CREATE POLICY "org le campanhas_config" ON public.campanhas_config
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le campanhas" ON public.campanhas;
CREATE POLICY "org le campanhas" ON public.campanhas
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le campanha_envios" ON public.campanha_envios;
CREATE POLICY "org le campanha_envios" ON public.campanha_envios
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
