-- Migration gerada a partir de supabase/supabase-permissoes-so-dona-colar.sql (entrou no projeto em 2026-12-19).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-19 (pelo MCP do Supabase).
-- ============================================================
-- Permissões por pessoa: só a administradora grava (lote 162).
--   Antes, gestor também gravava em organization_user_permissions, inclusive
--   para si mesmo (podia se dar Financeiro, Backup, etc.).
--   Agora: só master/admin da clínica grava, nunca para si mesma e nunca para
--   outro administrador; a pessoa-alvo precisa ser da mesma clínica.
--   Leitura continua igual (cada um lê as suas; a clínica lê as da equipe).
-- Não muda dados. Pode rodar de novo.
-- ============================================================

DROP POLICY IF EXISTS "master or gestor write organization_user_permissions" ON public.organization_user_permissions;
DROP POLICY IF EXISTS "Admins can manage org permissions" ON public.organization_user_permissions;

-- Quem grava é administradora desta clínica, o alvo é outra pessoa da clínica e não é administradora.
CREATE OR REPLACE FUNCTION public.pode_gravar_permissao_de(p_org_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_user_id IS DISTINCT FROM auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.organization_users eu
      WHERE eu.org_id = p_org_id AND eu.user_id = auth.uid() AND eu.role IN ('master', 'admin')
    )
    AND EXISTS (
      SELECT 1 FROM public.organization_users alvo
      WHERE alvo.org_id = p_org_id AND alvo.user_id = p_user_id AND alvo.role NOT IN ('master', 'admin')
    );
$$;

REVOKE ALL ON FUNCTION public.pode_gravar_permissao_de(uuid, uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.pode_gravar_permissao_de(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS "dona grava permissoes da equipe" ON public.organization_user_permissions;
CREATE POLICY "dona grava permissoes da equipe" ON public.organization_user_permissions
  FOR INSERT TO authenticated
  WITH CHECK (public.pode_gravar_permissao_de(org_id, user_id));

DROP POLICY IF EXISTS "dona muda permissoes da equipe" ON public.organization_user_permissions;
CREATE POLICY "dona muda permissoes da equipe" ON public.organization_user_permissions
  FOR UPDATE TO authenticated
  USING (public.pode_gravar_permissao_de(org_id, user_id))
  WITH CHECK (public.pode_gravar_permissao_de(org_id, user_id));

DROP POLICY IF EXISTS "dona apaga permissoes da equipe" ON public.organization_user_permissions;
CREATE POLICY "dona apaga permissoes da equipe" ON public.organization_user_permissions
  FOR DELETE TO authenticated
  USING (public.pode_gravar_permissao_de(org_id, user_id));
