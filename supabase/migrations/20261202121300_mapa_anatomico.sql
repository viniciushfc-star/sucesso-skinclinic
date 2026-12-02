-- Migration gerada a partir de supabase/supabase-mapa-anatomico-colar.sql (entrou no projeto em 2026-11-30).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Conferido no banco em 02/12/2026: tabelas, colunas e funções já existem (o script já tinha sido colado).
CREATE TABLE IF NOT EXISTS public.anamnese_mapa_marcacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  registro_id uuid NOT NULL REFERENCES public.anamnesis_registros(id) ON DELETE CASCADE,
  modelo_id text NOT NULL DEFAULT 'skinclinic-body',
  modelo_versao text NOT NULL DEFAULT '1',
  region text,
  tipo text NOT NULL DEFAULT 'ponto',
  camada text,
  status text NOT NULL DEFAULT 'planejado',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_anamnese_mapa_marcacoes_org ON public.anamnese_mapa_marcacoes(org_id);
CREATE INDEX IF NOT EXISTS idx_anamnese_mapa_marcacoes_registro ON public.anamnese_mapa_marcacoes(registro_id);
CREATE INDEX IF NOT EXISTS idx_anamnese_mapa_marcacoes_client ON public.anamnese_mapa_marcacoes(client_id);

ALTER TABLE public.anamnese_mapa_marcacoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org members anamnese_mapa_marcacoes" ON public.anamnese_mapa_marcacoes;
CREATE POLICY "org members anamnese_mapa_marcacoes" ON public.anamnese_mapa_marcacoes
  FOR ALL
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()))
  WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

ALTER TABLE public.anamnese_mapa_marcacoes FORCE ROW LEVEL SECURITY;