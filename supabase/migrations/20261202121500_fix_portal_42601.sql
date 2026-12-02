-- Migration gerada a partir de supabase/supabase-fix-portal-42601-colar.sql (entrou no projeto em 2026-12-01).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Conferido no banco em 02/12/2026: tabelas, colunas e funções já existem (o script já tinha sido colado).
-- Corrige duas funções do portal do cliente que falham no banco ao vivo com
-- 42601 "a column definition list is redundant for a function with OUT parameters":
--   1) submit_analise_pele        — paciente não consegue enviar a análise de pele.
--   2) get_skincare_rotina_by_token — paciente não consegue ver a rotina liberada.
-- Cole no SQL Editor do Supabase e rode uma vez. Pode rodar de novo sem problema.

-- 2) Rotina de skincare no portal (só aparece se a clínica liberou).
DROP FUNCTION IF EXISTS public.get_skincare_rotina_by_token(text);

CREATE FUNCTION public.get_skincare_rotina_by_token(p_token text)
RETURNS TABLE (id uuid, conteudo text, liberado_em timestamptz, updated_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $func$
#variable_conflict use_column
DECLARE
  v_client_id uuid;
  v_org_id uuid;
BEGIN
  SELECT s.client_id, s.org_id INTO v_client_id, v_org_id
  FROM public.get_client_session_by_token(p_token) AS s
  LIMIT 1;
  IF v_client_id IS NULL OR v_org_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;
  RETURN QUERY
  SELECT r.id::uuid, r.conteudo::text, r.liberado_em::timestamptz, r.updated_at::timestamptz
  FROM public.skincare_rotinas r
  WHERE r.client_id = v_client_id
    AND r.org_id = v_org_id
    AND r.liberado_em IS NOT NULL
  LIMIT 1;
END;
$func$;

COMMENT ON FUNCTION public.get_skincare_rotina_by_token(text) IS 'Portal: cliente vê sua rotina de skincare somente se a clínica tiver liberado.';
REVOKE ALL ON FUNCTION public.get_skincare_rotina_by_token(text) FROM PUBLIC;
-- O portal chama direto do navegador (anon) com o token do link.
GRANT EXECUTE ON FUNCTION public.get_skincare_rotina_by_token(text) TO anon, authenticated, service_role;

-- 1) Envio da análise de pele pelo portal.

CREATE OR REPLACE FUNCTION public.submit_analise_pele(
  p_token text,
  p_consentimento_imagens boolean,
  p_menor_responsavel text,
  p_imagens jsonb,
  p_respostas jsonb,
  p_ia_preliminar text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $func$
DECLARE
  v_client_id uuid;
  v_org_id uuid;
  v_id uuid;
BEGIN
  SELECT s.client_id, s.org_id INTO v_client_id, v_org_id
  FROM public.get_client_session_by_token(p_token) AS s
  LIMIT 1;
  IF v_client_id IS NULL OR v_org_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;
  IF NOT COALESCE(p_consentimento_imagens, false) THEN
    RAISE EXCEPTION 'É necessário autorizar o uso das imagens para análise';
  END IF;
  INSERT INTO public.analise_pele (org_id, client_id, consentimento_imagens, menor_responsavel, imagens, respostas, ia_preliminar)
  VALUES (
    v_org_id,
    v_client_id,
    p_consentimento_imagens,
    NULLIF(trim(p_menor_responsavel), ''),
    COALESCE(p_imagens, '[]'::jsonb),
    COALESCE(p_respostas, '{}'::jsonb),
    p_ia_preliminar
  )
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'org_id', v_org_id, 'client_id', v_client_id);
END;
$func$;

REVOKE ALL ON FUNCTION public.submit_analise_pele(text, boolean, text, jsonb, jsonb, text) FROM PUBLIC;
-- O Supabase dá EXECUTE direto a anon/authenticated; tirar de PUBLIC não basta.
REVOKE ALL ON FUNCTION public.submit_analise_pele(text, boolean, text, jsonb, jsonb, text) FROM anon, authenticated;
-- Só o servidor (/api/analise-pele, com a service key) chama esta função.
GRANT EXECUTE ON FUNCTION public.submit_analise_pele(text, boolean, text, jsonb, jsonb, text) TO service_role;
