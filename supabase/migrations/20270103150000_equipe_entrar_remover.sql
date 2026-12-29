-- Migration gerada a partir de supabase/supabase-equipe-entrar-remover-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration equipe_entrar_remover).
-- ============================================================
-- Equipe: aceitar convite, remover pessoa e trocar a dona (lote 172).
--   1) Aceitar convite dava "infinite recursion": a regra de entrada lia outras tabelas cujas regras
--      voltam para organization_users. Agora a conferência fica numa função, com a mesma exigência.
--   2) "Remover da clínica" não tirava ninguém: faltava a regra de exclusão. Remove a administradora
--      ou quem recebeu team:remove; administradora só por administradora; a dona nunca sai.
--   3) A dona da clínica (owner_id) só muda pela própria dona ou pelo servidor.
-- Não muda dados. Depende de supabase-convites-seguros-colar.sql. Pode rodar de novo.
-- ============================================================

-- 1) Entrar: a dona na própria clínica, ou quem tem convite pendente com a mesma função.
CREATE OR REPLACE FUNCTION public.pode_entrar_na_clinica(p_org_id uuid, p_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    (p_role IN ('master', 'gestor') AND EXISTS (
      SELECT 1 FROM public.organizations o WHERE o.id = p_org_id AND o.owner_id = auth.uid()))
    OR EXISTS (
      SELECT 1 FROM public.organization_invites i
      WHERE i.org_id = p_org_id AND i.status = 'pending' AND i.role = p_role
        AND lower(i.email) = lower(nullif(auth.jwt() ->> 'email', '')))
  );
$$;
REVOKE ALL ON FUNCTION public.pode_entrar_na_clinica(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pode_entrar_na_clinica(uuid, text) TO authenticated;

DROP POLICY IF EXISTS "membership insert owner or invitee" ON public.organization_users;
CREATE POLICY "membership insert owner or invitee" ON public.organization_users
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.pode_entrar_na_clinica(org_id, role));

-- 2) Remover da clínica
CREATE OR REPLACE FUNCTION public.pode_remover_da_clinica(p_org_id uuid, p_user_id uuid, p_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NOT EXISTS (
    SELECT 1 FROM public.organizations o WHERE o.id = p_org_id AND o.owner_id = p_user_id
  ) AND EXISTS (
    SELECT 1
    FROM public.organization_users eu
    LEFT JOIN public.organization_user_permissions p
      ON p.org_id = eu.org_id AND p.user_id = eu.user_id AND p.permission = 'team:remove'
    WHERE eu.org_id = p_org_id AND eu.user_id = auth.uid()
      AND (eu.role = 'master' OR (coalesce(p.allowed, false) AND p_role <> 'master'))
  );
$$;
REVOKE ALL ON FUNCTION public.pode_remover_da_clinica(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pode_remover_da_clinica(uuid, uuid, text) TO authenticated;

DROP POLICY IF EXISTS "remover da clinica" ON public.organization_users;
CREATE POLICY "remover da clinica" ON public.organization_users
  FOR DELETE TO authenticated
  USING (public.pode_remover_da_clinica(org_id, user_id, role));

-- 3) Trocar a dona
CREATE OR REPLACE FUNCTION public.protege_dona_da_clinica()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id
    AND auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'Só a dona pode passar a clínica para outra pessoa.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_protege_dona_da_clinica ON public.organizations;
CREATE TRIGGER trg_protege_dona_da_clinica BEFORE UPDATE OF owner_id ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.protege_dona_da_clinica();
