-- Migration gerada a partir de supabase/supabase-origem-pacientes-colar.sql (entrou no projeto em 2026-12-14).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-15 (rodado no SQL Editor).
-- ============================================================
-- De onde vêm as pacientes (origem e valor por canal).
--   1) clients.origem (instagram, indicacao, google, whatsapp, portal, espera, outro),
--      clients.origem_campanha (texto) e clients.indicado_por (quem indicou).
--   2) Preenchimento automático no banco:
--      - cadastro pelo link: lê o "Como conheceu: ..." que o próprio cadastro grava;
--      - agendamento pelo portal/robô de paciente nova: marca "portal"
--        (o robô troca para "whatsapp" logo depois, pelo servidor);
--      - indicação registrada: marca "indicacao" e guarda quem indicou.
--      O funil (lead que vira paciente) e a recepção gravam pelo app.
--   3) Pacientes antigas: preenche pelo funil, pela origem já marcada no
--      Chamar de volta, pelo "Como conheceu" das observações, pela indicação
--      e pelo primeiro agendamento feito no portal. O resto fica "Não informado".
--   4) origem_gasto_mensal: quanto a clínica gasta por mês em cada canal (opcional).
--   5) relatorio_origem_pacientes: a soma é feita no banco (respeita o RLS da clínica).
-- Não apaga nada. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS origem text;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS origem_campanha text;
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS indicado_por uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_origem_check') THEN
    ALTER TABLE public.clients ADD CONSTRAINT clients_origem_check
      CHECK (origem IS NULL OR origem IN ('instagram', 'indicacao', 'google', 'whatsapp', 'portal', 'espera', 'outro'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_indicado_por_fkey') THEN
    ALTER TABLE public.clients ADD CONSTRAINT clients_indicado_por_fkey
      FOREIGN KEY (indicado_por) REFERENCES public.clients(id) ON DELETE SET NULL;
  END IF;
END $$;

COMMENT ON COLUMN public.clients.origem IS 'Como a paciente conheceu a clínica (mesmos ids do funil). Vazio = não informado.';
COMMENT ON COLUMN public.clients.origem_campanha IS 'Campanha que trouxe a paciente (texto livre, vem do funil).';
COMMENT ON COLUMN public.clients.indicado_por IS 'Paciente que indicou (quando a origem é indicação).';

CREATE INDEX IF NOT EXISTS idx_clients_org_created_origem ON public.clients (org_id, created_at, origem);

-- "Como conheceu" do link (id ou texto) → origem.
CREATE OR REPLACE FUNCTION public.origem_de_como_conheceu(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN v = '' THEN NULL
    WHEN v LIKE 'instagram%' OR v LIKE 'insta%' THEN 'instagram'
    WHEN v LIKE 'indica%' THEN 'indicacao'
    WHEN v LIKE 'google%' THEN 'google'
    WHEN v LIKE 'whatsapp%' OR v LIKE 'whats%' THEN 'whatsapp'
    WHEN v LIKE 'portal%' OR v LIKE 'site%' THEN 'portal'
    ELSE 'outro'
  END
  FROM (SELECT lower(trim(both ' .' FROM coalesce(p, ''))) AS v) x;
$$;

CREATE OR REPLACE FUNCTION public.origem_das_observacoes(p_notes text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT public.origem_de_como_conheceu(substring(coalesce(p_notes, '') FROM 'Como conheceu: ([^\n.]+)'));
$$;

-- 1) Cadastro pelo link: o próprio cadastro escreve "Como conheceu: ..." nas observações.
CREATE OR REPLACE FUNCTION public.clients_origem_ao_criar()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.origem IS NULL AND NEW.notes LIKE '%Como conheceu:%' THEN
    NEW.origem := public.origem_das_observacoes(NEW.notes);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clients_origem_ao_criar ON public.clients;
CREATE TRIGGER trg_clients_origem_ao_criar
  BEFORE INSERT ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.clients_origem_ao_criar();

-- 2) Agendamento pelo portal/robô de paciente nova (cadastro criado há até 10 minutos).
CREATE OR REPLACE FUNCTION public.agenda_origem_paciente_nova()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cliente uuid;
BEGIN
  IF coalesce(NEW.origem, '') NOT IN ('portal', 'publico', 'robo') THEN
    RETURN NEW;
  END IF;
  v_cliente := nullif(coalesce(to_jsonb(NEW)->>'cliente_id', to_jsonb(NEW)->>'client_id'), '')::uuid;
  IF v_cliente IS NULL THEN
    RETURN NEW;
  END IF;
  UPDATE public.clients
     SET origem = CASE WHEN NEW.origem = 'robo' THEN 'whatsapp' ELSE 'portal' END
   WHERE id = v_cliente
     AND org_id = NEW.org_id
     AND origem IS NULL
     AND created_at > now() - interval '10 minutes';
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_agenda_origem_paciente_nova ON public.agenda;
CREATE TRIGGER trg_agenda_origem_paciente_nova
  AFTER INSERT ON public.agenda
  FOR EACH ROW EXECUTE FUNCTION public.agenda_origem_paciente_nova();

-- 3) Indicação registrada: a indicada ganha origem "indicacao" e quem indicou.
DO $$
BEGIN
  IF to_regclass('public.indicacoes') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.indicacao_origem_paciente()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $b$
      BEGIN
        UPDATE public.clients
           SET origem = 'indicacao',
               indicado_por = coalesce(indicado_por, NEW.indicador_client_id)
         WHERE id = NEW.indicada_client_id
           AND org_id = NEW.org_id
           AND (origem IS NULL OR origem IN ('indicacao', 'outro', 'portal'));
        RETURN NEW;
      END;
      $b$;
    $f$;
    EXECUTE 'DROP TRIGGER IF EXISTS trg_indicacao_origem_paciente ON public.indicacoes';
    EXECUTE 'CREATE TRIGGER trg_indicacao_origem_paciente AFTER INSERT ON public.indicacoes
             FOR EACH ROW EXECUTE FUNCTION public.indicacao_origem_paciente()';
  END IF;
END $$;

-- ============================================================
-- Pacientes antigas (só onde a origem ainda está vazia).
-- ============================================================

-- a) Lead do funil que virou paciente: origem e campanha do lead.
DO $$
BEGIN
  IF to_regclass('public.leads') IS NOT NULL THEN
    UPDATE public.clients c
       SET origem = l.origem,
           origem_campanha = coalesce(c.origem_campanha, nullif(trim(l.campanha), ''))
      FROM public.leads l
     WHERE l.client_id = c.id
       AND l.org_id = c.org_id
       AND c.origem IS NULL
       AND l.origem IN ('instagram', 'indicacao', 'google', 'whatsapp', 'portal', 'espera', 'outro');
  END IF;
END $$;

-- b) Indicação já registrada.
DO $$
BEGIN
  IF to_regclass('public.indicacoes') IS NOT NULL THEN
    UPDATE public.clients c
       SET origem = 'indicacao',
           indicado_por = coalesce(c.indicado_por, i.indicador_client_id)
      FROM public.indicacoes i
     WHERE i.indicada_client_id = c.id
       AND i.org_id = c.org_id
       AND c.origem IS NULL;
  END IF;
END $$;

-- c) Origem já marcada no Chamar de volta (evento "lead_origem:..."), a primeira de cada paciente.
UPDATE public.clients c
   SET origem = e.origem
  FROM (
    SELECT DISTINCT ON (client_id) client_id, substring(description FROM 'lead_origem:([a-z_]+)') AS origem
      FROM public.client_events
     WHERE event_type = 'lead_origem' AND description LIKE 'lead_origem:%'
     ORDER BY client_id, created_at
  ) e
 WHERE e.client_id = c.id
   AND c.origem IS NULL
   AND e.origem IN ('instagram', 'indicacao', 'google', 'whatsapp', 'portal', 'espera', 'outro');

-- d) "Como conheceu: ..." nas observações (cadastro pelo link).
UPDATE public.clients
   SET origem = public.origem_das_observacoes(notes)
 WHERE origem IS NULL
   AND notes LIKE '%Como conheceu:%'
   AND public.origem_das_observacoes(notes) IS NOT NULL;

-- e) Primeiro agendamento feito pelo portal logo depois de criar o cadastro.
UPDATE public.clients c
   SET origem = 'portal'
  FROM public.agenda a
 WHERE a.cliente_id = c.id
   AND a.org_id = c.org_id
   AND c.origem IS NULL
   AND a.origem IN ('portal', 'publico')
   AND a.created_at BETWEEN c.created_at AND c.created_at + interval '10 minutes';

-- ============================================================
-- Gasto por mês em cada canal (opcional, a dona informa).
-- ============================================================
CREATE TABLE IF NOT EXISTS public.origem_gasto_mensal (
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  origem text NOT NULL CHECK (origem IN ('instagram', 'indicacao', 'google', 'whatsapp', 'portal', 'espera', 'outro')),
  valor_mes numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor_mes >= 0),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, origem)
);

ALTER TABLE public.origem_gasto_mensal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.origem_gasto_mensal FROM anon;

DROP POLICY IF EXISTS "membros leem origem_gasto_mensal" ON public.origem_gasto_mensal;
CREATE POLICY "membros leem origem_gasto_mensal" ON public.origem_gasto_mensal FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "membros gravam origem_gasto_mensal" ON public.origem_gasto_mensal;
CREATE POLICY "membros gravam origem_gasto_mensal" ON public.origem_gasto_mensal FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "membros atualizam origem_gasto_mensal" ON public.origem_gasto_mensal;
CREATE POLICY "membros atualizam origem_gasto_mensal" ON public.origem_gasto_mensal FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()))
  WITH CHECK (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "membros apagam origem_gasto_mensal" ON public.origem_gasto_mensal;
CREATE POLICY "membros apagam origem_gasto_mensal" ON public.origem_gasto_mensal FOR DELETE TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()));

-- ============================================================
-- Relatório por origem: pacientes novas no período, quantas voltaram
-- (2+ atendimentos), quantas pagaram e quanto faturaram desde que chegaram.
-- SECURITY INVOKER: só enxerga o que o RLS da clínica deixa.
-- ============================================================
-- O período vem do app já no fuso da clínica (início incluso, fim não incluso).
CREATE OR REPLACE FUNCTION public.relatorio_origem_pacientes(p_org_id uuid, p_desde timestamptz, p_ate timestamptz)
RETURNS TABLE (origem text, pacientes integer, voltaram integer, pagantes integer, faturado numeric)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH novas AS (
    SELECT c.id, coalesce(c.origem, 'nao_informado') AS origem
      FROM public.clients c
     WHERE c.org_id = p_org_id
       AND c.created_at >= p_desde
       AND c.created_at < p_ate
  ),
  atend AS (
    SELECT a.cliente_id AS id, count(*) AS n
      FROM public.agenda a
      JOIN novas n ON n.id = a.cliente_id
     WHERE a.org_id = p_org_id
       AND a.cancelled_at IS NULL
       AND a.data <= current_date
     GROUP BY a.cliente_id
  ),
  fin AS (
    SELECT a.cliente_id AS id, sum(coalesce(f.valor, 0)) AS total
      FROM public.financeiro f
      JOIN public.agenda a ON a.id = f.agenda_id
      JOIN novas n ON n.id = a.cliente_id
     WHERE f.org_id = p_org_id
       AND f.tipo = 'entrada'
     GROUP BY a.cliente_id
  )
  SELECT n.origem,
         count(*)::integer AS pacientes,
         count(*) FILTER (WHERE coalesce(at.n, 0) >= 2)::integer AS voltaram,
         count(*) FILTER (WHERE coalesce(fi.total, 0) > 0)::integer AS pagantes,
         coalesce(sum(fi.total), 0)::numeric AS faturado
    FROM novas n
    LEFT JOIN atend at ON at.id = n.id
    LEFT JOIN fin fi ON fi.id = n.id
   GROUP BY n.origem;
$$;

REVOKE ALL ON FUNCTION public.relatorio_origem_pacientes(uuid, timestamptz, timestamptz) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.relatorio_origem_pacientes(uuid, timestamptz, timestamptz) TO authenticated;

CREATE INDEX IF NOT EXISTS idx_financeiro_org_agenda ON public.financeiro (org_id, agenda_id) WHERE agenda_id IS NOT NULL;
