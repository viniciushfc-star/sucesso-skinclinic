-- Migration gerada a partir de supabase/supabase-portal-clinica-colar.sql (entrou no projeto em 2026-12-01).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Conferido no banco em 02/12/2026: tabelas, colunas e funções já existem (o script já tinha sido colado).
-- ============================================================
-- Portal: nome, logo e telefone da clínica no topo do portal da paciente.
-- Cole no SQL Editor do Supabase e rode uma vez. Pode rodar de novo.
-- Lê só campos públicos da clínica (nada de CNPJ, comissão ou financeiro).
-- ============================================================

DROP FUNCTION IF EXISTS public.get_portal_clinica_by_token(text);

CREATE FUNCTION public.get_portal_clinica_by_token(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $func$
DECLARE
  v_client_id uuid;
  v_org_id uuid;
  v_org jsonb;
BEGIN
  SELECT s.client_id, s.org_id INTO v_client_id, v_org_id
  FROM public.get_client_session_by_token(p_token) AS s
  LIMIT 1;
  IF v_client_id IS NULL OR v_org_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;
  -- to_jsonb: funciona mesmo se alguma coluna opcional ainda não existir no banco.
  SELECT to_jsonb(o) INTO v_org FROM public.organizations o WHERE o.id = v_org_id;
  RETURN jsonb_build_object(
    'nome', v_org->>'name',
    'logo_url', v_org->>'logo_url',
    'telefone', v_org->>'telefone',
    'cidade', v_org->>'cidade'
  );
END;
$func$;

REVOKE ALL ON FUNCTION public.get_portal_clinica_by_token(text) FROM PUBLIC;
-- O portal chama direto do navegador (anon) com o token do link.
GRANT EXECUTE ON FUNCTION public.get_portal_clinica_by_token(text) TO anon, authenticated, service_role;
