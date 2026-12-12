-- Migration gerada a partir de supabase/supabase-avaliacoes-indicacao-colar.sql (entrou no projeto em 2026-12-11).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o colar no SQL Editor.
-- ============================================================
-- Avaliações no Google e indicação com recompensa.
--   avaliacao_indicacao_config  o que a clínica escolheu: pesquisa ligada ou não,
--                               horas depois da baixa, intervalo entre pedidos,
--                               recompensa da indicação (R$ ou %) para quem indica
--                               e, se quiser, para a amiga.
--   pesquisas_satisfacao        uma pergunta de 1 a 5 estrelas por atendimento.
--                               Nota 1 a 3 vira reclamação aberta para a clínica.
--   clients.indicacao_codigo    código de indicação de cada paciente.
--   indicacoes                  quem indicou quem; vira "convertida" na 1ª baixa da amiga.
--   creditos_paciente           crédito ou desconto ganho por indicação.
--   creditos_usos               quanto do crédito foi usado em cada baixa.
-- A recompensa é só por indicação, nunca pela nota da avaliação (CFM 2.336/2023).
-- O navegador só lê (membros da clínica); quem grava é o servidor.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.avaliacao_indicacao_config (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  pesquisa_ativa boolean NOT NULL DEFAULT false,
  pesquisa_horas_apos int NOT NULL DEFAULT 3,
  pesquisa_intervalo_dias int NOT NULL DEFAULT 120,
  indicacao_ativa boolean NOT NULL DEFAULT false,
  indicador_tipo text NOT NULL DEFAULT 'valor',
  indicador_valor numeric(12,2) NOT NULL DEFAULT 0,
  amiga_tipo text,
  amiga_valor numeric(12,2) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.avaliacao_indicacao_config DROP CONSTRAINT IF EXISTS avaliacao_indicacao_config_indicador_tipo_check;
ALTER TABLE public.avaliacao_indicacao_config ADD CONSTRAINT avaliacao_indicacao_config_indicador_tipo_check
  CHECK (indicador_tipo IN ('valor', 'percentual'));
ALTER TABLE public.avaliacao_indicacao_config DROP CONSTRAINT IF EXISTS avaliacao_indicacao_config_amiga_tipo_check;
ALTER TABLE public.avaliacao_indicacao_config ADD CONSTRAINT avaliacao_indicacao_config_amiga_tipo_check
  CHECK (amiga_tipo IS NULL OR amiga_tipo IN ('valor', 'percentual'));

COMMENT ON COLUMN public.avaliacao_indicacao_config.pesquisa_intervalo_dias IS 'Não pede avaliação de novo à mesma paciente antes deste número de dias.';
COMMENT ON COLUMN public.avaliacao_indicacao_config.amiga_tipo IS 'Vazio = a amiga indicada não ganha nada; valor = crédito em dinheiro; percentual = % de desconto.';

CREATE TABLE IF NOT EXISTS public.pesquisas_satisfacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  agenda_id uuid,
  token text NOT NULL,
  status text NOT NULL DEFAULT 'agendada',
  enviar_apos timestamptz NOT NULL DEFAULT now(),
  enviada_em timestamptz,
  canal text,
  nota int,
  comentario text,
  respondida_em timestamptz,
  clicou_google_em timestamptz,
  reclamacao_status text,
  reclamacao_resolvida_em timestamptz,
  reclamacao_resolvida_por uuid,
  reclamacao_nota text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.pesquisas_satisfacao DROP CONSTRAINT IF EXISTS pesquisas_satisfacao_status_check;
ALTER TABLE public.pesquisas_satisfacao ADD CONSTRAINT pesquisas_satisfacao_status_check
  CHECK (status IN ('agendada', 'enviada', 'respondida', 'sem_canal', 'cancelada'));
ALTER TABLE public.pesquisas_satisfacao DROP CONSTRAINT IF EXISTS pesquisas_satisfacao_nota_check;
ALTER TABLE public.pesquisas_satisfacao ADD CONSTRAINT pesquisas_satisfacao_nota_check
  CHECK (nota IS NULL OR nota BETWEEN 1 AND 5);
ALTER TABLE public.pesquisas_satisfacao DROP CONSTRAINT IF EXISTS pesquisas_satisfacao_reclamacao_check;
ALTER TABLE public.pesquisas_satisfacao ADD CONSTRAINT pesquisas_satisfacao_reclamacao_check
  CHECK (reclamacao_status IS NULL OR reclamacao_status IN ('aberta', 'resolvida'));

COMMENT ON COLUMN public.pesquisas_satisfacao.token IS 'Código do link avaliacao.html?t=… (a paciente responde sem login).';
COMMENT ON COLUMN public.pesquisas_satisfacao.canal IS 'push, whatsapp ou clique (a recepção mandou pelo WhatsApp).';

CREATE UNIQUE INDEX IF NOT EXISTS uq_pesquisas_satisfacao_token ON public.pesquisas_satisfacao (token);
-- Um atendimento gera no máximo uma pesquisa.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pesquisas_satisfacao_agenda
  ON public.pesquisas_satisfacao (agenda_id) WHERE agenda_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pesquisas_satisfacao_org ON public.pesquisas_satisfacao (org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pesquisas_satisfacao_cliente ON public.pesquisas_satisfacao (client_id, created_at);
CREATE INDEX IF NOT EXISTS idx_pesquisas_satisfacao_fila
  ON public.pesquisas_satisfacao (enviar_apos) WHERE status = 'agendada';

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS indicacao_codigo text;
COMMENT ON COLUMN public.clients.indicacao_codigo IS 'Código do link de indicação da paciente (cadastro.html?org=…&ind=…).';
CREATE UNIQUE INDEX IF NOT EXISTS uq_clients_indicacao_codigo
  ON public.clients (org_id, indicacao_codigo) WHERE indicacao_codigo IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.indicacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  indicador_client_id uuid NOT NULL,
  indicada_client_id uuid NOT NULL,
  codigo text,
  status text NOT NULL DEFAULT 'cadastrada',
  convertida_em timestamptz,
  agenda_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.indicacoes DROP CONSTRAINT IF EXISTS indicacoes_status_check;
ALTER TABLE public.indicacoes ADD CONSTRAINT indicacoes_status_check
  CHECK (status IN ('cadastrada', 'convertida', 'cancelada'));

-- Cada paciente nova conta como indicação de uma pessoa só.
CREATE UNIQUE INDEX IF NOT EXISTS uq_indicacoes_indicada ON public.indicacoes (org_id, indicada_client_id);
CREATE INDEX IF NOT EXISTS idx_indicacoes_indicador ON public.indicacoes (org_id, indicador_client_id);

CREATE TABLE IF NOT EXISTS public.creditos_paciente (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  indicacao_id uuid REFERENCES public.indicacoes(id) ON DELETE SET NULL,
  motivo text NOT NULL,
  tipo text NOT NULL,
  valor numeric(12,2) NOT NULL,
  saldo numeric(12,2) NOT NULL,
  status text NOT NULL DEFAULT 'aberto',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.creditos_paciente DROP CONSTRAINT IF EXISTS creditos_paciente_tipo_check;
ALTER TABLE public.creditos_paciente ADD CONSTRAINT creditos_paciente_tipo_check CHECK (tipo IN ('valor', 'percentual'));
ALTER TABLE public.creditos_paciente DROP CONSTRAINT IF EXISTS creditos_paciente_status_check;
ALTER TABLE public.creditos_paciente ADD CONSTRAINT creditos_paciente_status_check CHECK (status IN ('aberto', 'usado', 'cancelado'));
ALTER TABLE public.creditos_paciente DROP CONSTRAINT IF EXISTS creditos_paciente_motivo_check;
ALTER TABLE public.creditos_paciente ADD CONSTRAINT creditos_paciente_motivo_check CHECK (motivo IN ('indicou', 'foi_indicada'));

COMMENT ON COLUMN public.creditos_paciente.saldo IS 'Valor: quanto ainda pode ser usado em R$. Percentual: o % (vale uma vez).';

-- A mesma indicação não dá dois créditos para a mesma pessoa.
CREATE UNIQUE INDEX IF NOT EXISTS uq_creditos_paciente_indicacao
  ON public.creditos_paciente (indicacao_id, motivo) WHERE indicacao_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_creditos_paciente_cliente ON public.creditos_paciente (org_id, client_id, status);

CREATE TABLE IF NOT EXISTS public.creditos_usos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  credito_id uuid NOT NULL REFERENCES public.creditos_paciente(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  agenda_id uuid,
  valor_desconto numeric(12,2) NOT NULL DEFAULT 0,
  criado_por uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Uma baixa dada duas vezes não gasta o crédito duas vezes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_creditos_usos_agenda
  ON public.creditos_usos (credito_id, agenda_id) WHERE agenda_id IS NOT NULL;

ALTER TABLE public.avaliacao_indicacao_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pesquisas_satisfacao ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indicacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creditos_paciente ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creditos_usos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org le avaliacao_indicacao_config" ON public.avaliacao_indicacao_config;
CREATE POLICY "org le avaliacao_indicacao_config" ON public.avaliacao_indicacao_config
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le pesquisas_satisfacao" ON public.pesquisas_satisfacao;
CREATE POLICY "org le pesquisas_satisfacao" ON public.pesquisas_satisfacao
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le indicacoes" ON public.indicacoes;
CREATE POLICY "org le indicacoes" ON public.indicacoes
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le creditos_paciente" ON public.creditos_paciente;
CREATE POLICY "org le creditos_paciente" ON public.creditos_paciente
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org le creditos_usos" ON public.creditos_usos;
CREATE POLICY "org le creditos_usos" ON public.creditos_usos
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
