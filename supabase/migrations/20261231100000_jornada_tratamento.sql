-- Migration gerada a partir de supabase/supabase-jornada-tratamento-colar.sql (entrou no projeto em 2026-12-20).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-20 (pelo MCP do Supabase, migration jornada_tratamento).
-- ============================================================
-- Jornada do tratamento na ficha da paciente (lote 163).
--   1) paciente_alertas: intercorrências (queimadura, mancha, reação) e avisos
--      ("a pele não reage bem ao produto X") que acompanham a paciente e aparecem
--      em destaque na ficha e no painel do horário da Agenda.
--      É prontuário: ninguém apaga nem reescreve. Fica gravado quem anotou e quando.
--      Quando o problema passa, o alerta é ENCERRADO (quem, quando e por quê);
--      o texto original continua no histórico.
--   2) agenda.faltou_em / agenda.faltou_por: "Não compareceu" marcado no horário
--      (antes só existia "cancelado"). Serve para contar as faltas do tratamento.
--   3) protocolos_aplicados.parametros_sessao: parâmetros de cada sessão
--      (área tratada, fluência/energia, ponteira, reação da pele), como na
--      tabela de controle de sessões do termo da clínica.
--   4) O contador não vê os alertas (mesma trava do prontuário, lote 161).
-- Não apaga nada. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

-- 1) Alertas que acompanham a paciente
CREATE TABLE IF NOT EXISTS public.paciente_alertas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  tipo text NOT NULL DEFAULT 'aviso',
  gravidade text NOT NULL DEFAULT 'atencao',
  texto text NOT NULL,
  agenda_id uuid,
  protocolo_aplicado_id uuid,
  criado_por uuid DEFAULT auth.uid(),
  criado_por_nome text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  encerrado_em timestamptz,
  encerrado_por uuid,
  encerrado_por_nome text,
  encerrado_motivo text
);

ALTER TABLE public.paciente_alertas DROP CONSTRAINT IF EXISTS paciente_alertas_tipo_check;
ALTER TABLE public.paciente_alertas ADD CONSTRAINT paciente_alertas_tipo_check
  CHECK (tipo IN ('intercorrencia', 'aviso'));
ALTER TABLE public.paciente_alertas DROP CONSTRAINT IF EXISTS paciente_alertas_gravidade_check;
ALTER TABLE public.paciente_alertas ADD CONSTRAINT paciente_alertas_gravidade_check
  CHECK (gravidade IN ('alta', 'atencao'));
ALTER TABLE public.paciente_alertas DROP CONSTRAINT IF EXISTS paciente_alertas_texto_check;
ALTER TABLE public.paciente_alertas ADD CONSTRAINT paciente_alertas_texto_check
  CHECK (length(trim(texto)) BETWEEN 2 AND 1000);
ALTER TABLE public.paciente_alertas DROP CONSTRAINT IF EXISTS paciente_alertas_encerrar_check;
ALTER TABLE public.paciente_alertas ADD CONSTRAINT paciente_alertas_encerrar_check
  CHECK (encerrado_em IS NULL OR length(trim(coalesce(encerrado_motivo, ''))) >= 2);

COMMENT ON TABLE public.paciente_alertas IS 'Intercorrências e avisos que acompanham a paciente (prontuário). Não se apaga nem se reescreve; encerrar guarda quem, quando e por quê.';
COMMENT ON COLUMN public.paciente_alertas.tipo IS 'intercorrencia = aconteceu numa sessão (queimadura, mancha, reação); aviso = cuidado para os próximos atendimentos.';

CREATE INDEX IF NOT EXISTS idx_paciente_alertas_cliente
  ON public.paciente_alertas (org_id, client_id, criado_em DESC);

-- Quem anotou é sempre quem está logado; o texto não muda depois; só dá para encerrar uma vez.
CREATE OR REPLACE FUNCTION public.paciente_alertas_trava()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.criado_por := coalesce(auth.uid(), NEW.criado_por);
    NEW.criado_em := now();
    NEW.encerrado_em := NULL;
    NEW.encerrado_por := NULL;
    NEW.encerrado_por_nome := NULL;
    NEW.encerrado_motivo := NULL;
    RETURN NEW;
  END IF;
  IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.tipo IS DISTINCT FROM OLD.tipo OR NEW.gravidade IS DISTINCT FROM OLD.gravidade
     OR NEW.texto IS DISTINCT FROM OLD.texto OR NEW.agenda_id IS DISTINCT FROM OLD.agenda_id
     OR NEW.protocolo_aplicado_id IS DISTINCT FROM OLD.protocolo_aplicado_id
     OR NEW.criado_por IS DISTINCT FROM OLD.criado_por OR NEW.criado_por_nome IS DISTINCT FROM OLD.criado_por_nome
     OR NEW.criado_em IS DISTINCT FROM OLD.criado_em THEN
    RAISE EXCEPTION 'Alerta do prontuário não pode ser reescrito. Encerre e anote um novo.';
  END IF;
  IF OLD.encerrado_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este alerta já foi encerrado.';
  END IF;
  IF NEW.encerrado_em IS NOT NULL THEN
    NEW.encerrado_em := now();
    NEW.encerrado_por := coalesce(auth.uid(), NEW.encerrado_por);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_paciente_alertas_trava ON public.paciente_alertas;
CREATE TRIGGER trg_paciente_alertas_trava
  BEFORE INSERT OR UPDATE ON public.paciente_alertas
  FOR EACH ROW EXECUTE FUNCTION public.paciente_alertas_trava();

ALTER TABLE public.paciente_alertas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org le paciente_alertas" ON public.paciente_alertas;
CREATE POLICY "org le paciente_alertas" ON public.paciente_alertas
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org anota paciente_alertas" ON public.paciente_alertas;
CREATE POLICY "org anota paciente_alertas" ON public.paciente_alertas
  FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org encerra paciente_alertas" ON public.paciente_alertas;
CREATE POLICY "org encerra paciente_alertas" ON public.paciente_alertas
  FOR UPDATE TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()))
  WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

-- Sem política de DELETE: ninguém apaga alerta pelo app.

-- 4) Contador sem prontuário (mesma trava do lote 161)
DROP POLICY IF EXISTS "contador sem prontuario" ON public.paciente_alertas;
CREATE POLICY "contador sem prontuario" ON public.paciente_alertas AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.eh_contador_na_org(org_id)) WITH CHECK (NOT public.eh_contador_na_org(org_id));

-- 2) Não compareceu
ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS faltou_em timestamptz;
ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS faltou_por uuid;
COMMENT ON COLUMN public.agenda.faltou_em IS 'A paciente não compareceu (marcado no horário). Conta como falta no tratamento.';
COMMENT ON COLUMN public.agenda.faltou_por IS 'Quem marcou o não comparecimento.';

-- 3) Parâmetros da sessão
ALTER TABLE public.protocolos_aplicados ADD COLUMN IF NOT EXISTS parametros_sessao jsonb;
COMMENT ON COLUMN public.protocolos_aplicados.parametros_sessao IS 'Parâmetros da sessão: area, fluencia, ponteira, reacao (texto livre, opcional).';
