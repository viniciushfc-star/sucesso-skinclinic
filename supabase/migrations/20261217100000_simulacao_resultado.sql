-- Migration gerada a partir de supabase/supabase-simulacao-resultado-colar.sql (entrou no projeto em 2026-12-12).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o script colar no SQL Editor.
-- ============================================================
-- Simulação de resultado sobre a foto da paciente (consulta).
--   simulacoes_resultado   um registro por simulação gerada (ou por aceite/recusa da paciente).
--     consentimento        aceito | recusado (CFM 2.454/2026: a paciente aceita antes da IA)
--     gerado_por / _em     quem gerou e quando; modelo e custo da IA
--     status               consentida | recusada | gerada | salva
--     imagem_path          só quando a profissional salva no prontuário:
--                          client-photos/<org_id>/<client_id>/simulacao/<id>.jpg
--                          (a imagem já leva "Simulação ilustrativa — não é promessa de resultado")
-- Fica SEPARADA das fotos de evolução: nunca entra na montagem antes/depois
-- nem em divulgação (CFM 2.336/2023). Só o servidor grava (equipe só lê).
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.simulacoes_resultado (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  foto_id uuid REFERENCES public.client_evolution_photos(id) ON DELETE SET NULL,
  angulo text,
  tipo text,
  intensidade text,
  status text NOT NULL DEFAULT 'consentida',
  consentimento text NOT NULL,
  consentimento_em timestamptz NOT NULL DEFAULT now(),
  consentimento_versao text,
  consentimento_ref uuid,
  gerado_por uuid,
  gerado_por_nome text,
  gerado_em timestamptz,
  modelo text,
  custo_usd numeric(10,6),
  imagem_path text,
  aviso_gravado text,
  salvo_por uuid,
  salvo_por_nome text,
  salvo_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.simulacoes_resultado DROP CONSTRAINT IF EXISTS simulacoes_resultado_status_check;
ALTER TABLE public.simulacoes_resultado ADD CONSTRAINT simulacoes_resultado_status_check
  CHECK (status IN ('consentida', 'recusada', 'gerada', 'salva'));
ALTER TABLE public.simulacoes_resultado DROP CONSTRAINT IF EXISTS simulacoes_resultado_consentimento_check;
ALTER TABLE public.simulacoes_resultado ADD CONSTRAINT simulacoes_resultado_consentimento_check
  CHECK (consentimento IN ('aceito', 'recusado'));
ALTER TABLE public.simulacoes_resultado DROP CONSTRAINT IF EXISTS simulacoes_resultado_salva_check;
ALTER TABLE public.simulacoes_resultado ADD CONSTRAINT simulacoes_resultado_salva_check
  CHECK (status <> 'salva' OR (imagem_path IS NOT NULL AND aviso_gravado IS NOT NULL AND consentimento = 'aceito'));

COMMENT ON TABLE public.simulacoes_resultado IS 'Simulação de resultado por IA para a consulta. Ilustrativa, não é promessa de resultado; fora da montagem e da divulgação.';
COMMENT ON COLUMN public.simulacoes_resultado.consentimento_ref IS 'Variações na mesma consulta apontam para o registro do aceite original.';

CREATE INDEX IF NOT EXISTS idx_simulacoes_resultado_cliente
  ON public.simulacoes_resultado (org_id, client_id, created_at DESC);

ALTER TABLE public.simulacoes_resultado ENABLE ROW LEVEL SECURITY;

-- A equipe da clínica lê. Gravar só pelo servidor (service role), que confere aceite, plano e usos.
DROP POLICY IF EXISTS "org le simulacoes_resultado" ON public.simulacoes_resultado;
CREATE POLICY "org le simulacoes_resultado" ON public.simulacoes_resultado
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
