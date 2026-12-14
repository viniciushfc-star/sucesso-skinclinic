-- Migration gerada a partir de supabase/supabase-menu-por-funcao-colar.sql (entrou no projeto em 2026-12-13).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-13 (rodado no SQL Editor).
-- ============================================================
-- Menu enxuto por função da equipe (relatório de UX, item 20).
--   organization_menu_funcao.escolha  quais itens do menu aparecem para cada função
--                                     ({"recepcao": ["dashboard", "agenda", ...], ...});
--                                     função ausente = padrão do app.
-- Toda a equipe da clínica lê (para montar o próprio menu); só a dona (master) grava.
-- Isto só organiza o menu: as telas continuam protegidas pelas permissões de cada papel.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.organization_menu_funcao (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  escolha jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
COMMENT ON TABLE public.organization_menu_funcao IS 'Escolha da dona: itens do menu enxuto de cada função (recepcao, profissional, gestora, limitado). Só organiza o menu; não dá nem tira permissão.';

ALTER TABLE public.organization_menu_funcao ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Equipe le o menu por funcao" ON public.organization_menu_funcao;
CREATE POLICY "Equipe le o menu por funcao" ON public.organization_menu_funcao
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "Dona grava o menu por funcao" ON public.organization_menu_funcao;
CREATE POLICY "Dona grava o menu por funcao" ON public.organization_menu_funcao
  FOR ALL TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid() AND role IN ('master', 'admin')))
  WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid() AND role IN ('master', 'admin')));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.organization_menu_funcao TO authenticated;
REVOKE ALL ON public.organization_menu_funcao FROM anon;
