-- Migration gerada a partir de supabase/supabase-convites-seguros-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration convites_seguros).
-- ============================================================
-- Equipe e convites: fecha três brechas de acesso (lote 171).
--   1) Ninguém entra sozinho numa clínica: só a dona da clínica ou quem tem convite pendente,
--      com a função do convite (regra "membership insert owner or invitee", que já existe).
--   2) Cada pessoa lê só os convites do próprio e-mail; a clínica lê os seus.
--   3) Só quem pode convidar (administradora, gestor ou quem recebeu team:invite) cria, muda ou
--      apaga convite. Convite de administradora: só administradora.
--   Também saem duas regras antigas que o app não usa: aceitar por app.invite_token e
--   criar clínica em nome de outra pessoa.
-- Não muda dados. Pode rodar de novo.
-- ============================================================

-- Espelha checkPermission("team:invite") e createInvite (js/core/permissions.map.js, js/services/invite.service.js).
-- p_role nulo: a pessoa pode ver os convites da clínica?
CREATE OR REPLACE FUNCTION public.pode_convidar(p_org_id uuid, p_role text DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_users eu
    LEFT JOIN public.organization_user_permissions p
      ON p.org_id = eu.org_id AND p.user_id = eu.user_id AND p.permission = 'team:invite'
    WHERE eu.org_id = p_org_id
      AND eu.user_id = auth.uid()
      AND (
        eu.role = 'master'
        OR (
          coalesce(p.allowed, eu.role = 'gestor')
          AND (p_role IS NULL OR p_role IN ('recepcao', 'profissional', 'contador', 'staff', 'viewer'))
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.pode_convidar(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pode_convidar(uuid, text) TO authenticated;

-- 1) Entrar na clínica
DROP POLICY IF EXISTS "User can link himself to organization" ON public.organization_users;

-- 2) Ler convites. O próprio convite continua visível depois de aceito: sem isso o banco
--    recusa o UPDATE para accepted (a linha nova também precisa passar na regra de leitura).
DROP POLICY IF EXISTS "read_invite_by_email" ON public.organization_invites;
DROP POLICY IF EXISTS "invitee can read own pending invite" ON public.organization_invites;
DROP POLICY IF EXISTS "invitee can read own invites" ON public.organization_invites;
CREATE POLICY "invitee can read own invites" ON public.organization_invites
  FOR SELECT TO authenticated
  USING (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));

-- 3) Gerenciar convites
DROP POLICY IF EXISTS "org members can manage invites" ON public.organization_invites;

DROP POLICY IF EXISTS "quem convida le convites" ON public.organization_invites;
CREATE POLICY "quem convida le convites" ON public.organization_invites
  FOR SELECT TO authenticated
  USING (public.pode_convidar(org_id));

DROP POLICY IF EXISTS "quem convida cria convites" ON public.organization_invites;
CREATE POLICY "quem convida cria convites" ON public.organization_invites
  FOR INSERT TO authenticated
  WITH CHECK (public.pode_convidar(org_id, role));

DROP POLICY IF EXISTS "quem convida muda convites" ON public.organization_invites;
CREATE POLICY "quem convida muda convites" ON public.organization_invites
  FOR UPDATE TO authenticated
  USING (public.pode_convidar(org_id, role))
  WITH CHECK (public.pode_convidar(org_id, role));

DROP POLICY IF EXISTS "quem convida apaga convites" ON public.organization_invites;
CREATE POLICY "quem convida apaga convites" ON public.organization_invites
  FOR DELETE TO authenticated
  USING (public.pode_convidar(org_id, role));

-- Regras antigas sem uso no app
DROP POLICY IF EXISTS "user_can_accept_invite" ON public.organization_invites;
DROP POLICY IF EXISTS "user_can_create_first_org" ON public.organizations;
