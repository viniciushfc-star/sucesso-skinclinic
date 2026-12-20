-- Migration gerada a partir de supabase/supabase-contador-permissoes-colar.sql (entrou no projeto em 2026-12-19).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-19 (pelo MCP do Supabase).
-- ============================================================
-- Função "Contador" na equipe (lote 161).
--   1) organization_users / organization_invites aceitam o papel 'contador'.
--   2) O contador vê só a parte financeira: o banco recusa a ele o prontuário
--      (anamnese, fotos, análises, protocolos aplicados, transcrições, etc.).
--      Esconder a tela não basta; a trava fica no banco (política RESTRICTIVE).
-- Não muda dados. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.organization_users DROP CONSTRAINT IF EXISTS organization_users_role_check;
ALTER TABLE public.organization_users
  ADD CONSTRAINT organization_users_role_check
  CHECK (role IN ('master', 'gestor', 'staff', 'viewer', 'funcionario', 'recepcao', 'profissional', 'contador'));

ALTER TABLE public.organization_invites DROP CONSTRAINT IF EXISTS organization_invites_role_check;
ALTER TABLE public.organization_invites
  ADD CONSTRAINT organization_invites_role_check
  CHECK (role IN ('master', 'gestor', 'staff', 'viewer', 'funcionario', 'recepcao', 'profissional', 'contador'));

-- Quem está logado é contador nesta clínica?
CREATE OR REPLACE FUNCTION public.eh_contador_na_org(p_org_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_users ou
    WHERE ou.org_id = p_org_id AND ou.user_id = auth.uid() AND ou.role = 'contador'
  );
$$;

REVOKE ALL ON FUNCTION public.eh_contador_na_org(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.eh_contador_na_org(uuid) TO authenticated;

-- Prontuário fechado para o contador (soma às políticas que já existem).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'anamnesis_registros', 'anamnesis_audit_log', 'anamnese_mapa_marcacoes',
    'analise_pele', 'analise_pele_liberacoes', 'client_evolution_photos', 'client_records',
    'consentimentos_imagem', 'consulta_transcricoes', 'protocolos_aplicados',
    'simulacoes_resultado', 'skincare_rotinas'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS "contador sem prontuario" ON public.%I', t);
      EXECUTE format(
        'CREATE POLICY "contador sem prontuario" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
        'USING (NOT public.eh_contador_na_org(org_id)) WITH CHECK (NOT public.eh_contador_na_org(org_id))',
        t
      );
    END IF;
  END LOOP;
END $$;
