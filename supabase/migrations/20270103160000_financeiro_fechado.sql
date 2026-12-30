-- Migration gerada a partir de supabase/supabase-financeiro-fechado-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration financeiro_fechado).
-- ============================================================
-- Financeiro fechado por clínica e por função (lote 173).
--   1) Saem as regras antigas: a que olhava profiles.role (qualquer conta se marcava "admin" e lia o
--      financeiro de todas as clínicas), a que olhava só quem lançou e a que liberava a equipe inteira.
--   2) Lê: administradora, gestor, contador e quem recebeu financeiro:view ou financeiro:manage na Equipe.
--      Lança, altera e apaga: administradora, gestor e quem recebeu financeiro:manage.
--      O que a administradora marcou na Equipe (liberar ou tirar) vale mais que a função.
--   3) atendimentos_com_baixa: diz à equipe se o atendimento já foi pago, sem mostrar valores.
-- O servidor (Pix, finalizar atendimento, notas) usa a chave de serviço e não muda.
-- Não muda dados. Pode rodar de novo.
-- ============================================================

CREATE OR REPLACE FUNCTION public.pode_no_financeiro(p_org_id uuid, p_gravar boolean DEFAULT false)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.organization_users eu
    LEFT JOIN public.organization_user_permissions v
      ON v.org_id = eu.org_id AND v.user_id = eu.user_id AND v.permission = 'financeiro:view'
    LEFT JOIN public.organization_user_permissions m
      ON m.org_id = eu.org_id AND m.user_id = eu.user_id AND m.permission = 'financeiro:manage'
    WHERE eu.org_id = p_org_id AND eu.user_id = auth.uid()
      AND (
        eu.role = 'master'
        OR (p_gravar AND coalesce(m.allowed, eu.role = 'gestor' AND coalesce(v.allowed, true)))
        OR (NOT p_gravar AND (coalesce(v.allowed, eu.role IN ('gestor', 'contador')) OR coalesce(m.allowed, false)))
      )
  );
$$;
REVOKE ALL ON FUNCTION public.pode_no_financeiro(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pode_no_financeiro(uuid, boolean) TO authenticated;

ALTER TABLE public.financeiro ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "fin_insert_admin" ON public.financeiro;
DROP POLICY IF EXISTS "fin_select_staff" ON public.financeiro;
DROP POLICY IF EXISTS "financeiro_delete" ON public.financeiro;
DROP POLICY IF EXISTS "financeiro_insert" ON public.financeiro;
DROP POLICY IF EXISTS "financeiro_select" ON public.financeiro;
DROP POLICY IF EXISTS "financeiro_update" ON public.financeiro;
DROP POLICY IF EXISTS "org financeiro" ON public.financeiro;

DROP POLICY IF EXISTS "financeiro le quem pode" ON public.financeiro;
CREATE POLICY "financeiro le quem pode" ON public.financeiro
  FOR SELECT TO authenticated USING (public.pode_no_financeiro(org_id, false));
DROP POLICY IF EXISTS "financeiro lanca quem pode" ON public.financeiro;
CREATE POLICY "financeiro lanca quem pode" ON public.financeiro
  FOR INSERT TO authenticated WITH CHECK (public.pode_no_financeiro(org_id, true));
DROP POLICY IF EXISTS "financeiro altera quem pode" ON public.financeiro;
CREATE POLICY "financeiro altera quem pode" ON public.financeiro
  FOR UPDATE TO authenticated
  USING (public.pode_no_financeiro(org_id, true)) WITH CHECK (public.pode_no_financeiro(org_id, true));
DROP POLICY IF EXISTS "financeiro apaga quem pode" ON public.financeiro;
CREATE POLICY "financeiro apaga quem pode" ON public.financeiro
  FOR DELETE TO authenticated USING (public.pode_no_financeiro(org_id, true));

-- "Já foi pago?" para a agenda e a ficha, sem valores.
CREATE OR REPLACE FUNCTION public.atendimentos_com_baixa(p_agenda_ids uuid[])
RETURNS TABLE (agenda_id uuid, sinal boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT f.agenda_id, coalesce(f.webhook_event_id, '') LIKE 'sinal:%'
  FROM public.financeiro f
  JOIN public.organization_users ou ON ou.org_id = f.org_id AND ou.user_id = auth.uid()
  WHERE f.agenda_id = ANY (p_agenda_ids) AND f.tipo = 'entrada';
$$;
REVOKE ALL ON FUNCTION public.atendimentos_com_baixa(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atendimentos_com_baixa(uuid[]) TO authenticated;
