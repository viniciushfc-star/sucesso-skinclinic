-- Migration gerada a partir de supabase/supabase-fix-portal-token-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Conferido no banco em 02/12/2026: tabelas, colunas e funções já existem (o script já tinha sido colado).
-- ============================================================
-- Corrige duas funções do portal que ainda comparavam o token "puro".
-- Hoje o link guarda só a versão protegida (hash) do token; por isso estas
-- funções recusavam qualquer link válido ("Link inválido" / "Sessão inválida"):
--   1) client_sign_consent_only — paciente assinar o termo pelo link.
--   2) report_client_event      — paciente relatar reação, evento ou dúvida.
-- Agora as duas usam get_client_session_by_token (aceita o token protegido).
-- Cole no SQL Editor do Supabase e rode uma vez. Pode rodar de novo.
-- ============================================================

CREATE OR REPLACE FUNCTION public.client_sign_consent_only(
  p_token text,
  p_signed_name text,
  p_consent_image_use boolean DEFAULT false,
  p_consent_terms_version text DEFAULT 'v1'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $func$
DECLARE
  v_client_id uuid;
  v_org_id uuid;
BEGIN
  IF p_token IS NULL OR trim(p_token) = '' THEN
    RAISE EXCEPTION 'Token invalido';
  END IF;
  IF p_signed_name IS NULL OR length(trim(p_signed_name)) < 3 THEN
    RAISE EXCEPTION 'Informe o nome completo por extenso (como no documento)';
  END IF;

  SELECT s.client_id, s.org_id INTO v_client_id, v_org_id
  FROM public.get_client_session_by_token(p_token) AS s
  LIMIT 1;
  IF v_client_id IS NULL OR v_org_id IS NULL THEN
    RAISE EXCEPTION 'Link invalido ou expirado. Solicite um novo à clinica.';
  END IF;

  UPDATE public.clients
  SET
    consent_terms_accepted_at = now(),
    consent_image_use = COALESCE(p_consent_image_use, false),
    consent_terms_version = nullif(trim(p_consent_terms_version), ''),
    consent_signed_name = trim(p_signed_name),
    consent_signature_method = 'portal_link',
    updated_at = now()
  WHERE id = v_client_id AND org_id = v_org_id;

  BEGIN
    INSERT INTO public.audit_logs (org_id, user_id, user_email, role_technical, action, table_name, record_id, metadata)
    VALUES (v_org_id, NULL, NULL, 'client', 'cliente.assinou_termo_link', 'clients', v_client_id,
            jsonb_build_object('client_id', v_client_id, 'signed_name', trim(p_signed_name),
                               'consent_image_use', COALESCE(p_consent_image_use, false)));
  EXCEPTION WHEN others THEN
    NULL; -- auditoria não pode impedir a assinatura
  END;
END;
$func$;

CREATE OR REPLACE FUNCTION public.report_client_event(
  p_token text,
  p_event_type text,
  p_description text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $func$
DECLARE
  v_client_id uuid;
  v_org_id uuid;
  v_event_id uuid;
BEGIN
  IF p_token IS NULL OR p_token = '' OR p_event_type IS NULL OR trim(p_event_type) = '' THEN
    RAISE EXCEPTION 'Token e tipo do evento são obrigatórios';
  END IF;

  SELECT s.client_id, s.org_id INTO v_client_id, v_org_id
  FROM public.get_client_session_by_token(p_token) AS s
  LIMIT 1;
  IF v_client_id IS NULL OR v_org_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;

  INSERT INTO public.client_events (
    org_id, client_id, event_type, description,
    created_by_user_id, created_by_client, is_critical
  ) VALUES (
    v_org_id, v_client_id, left(trim(p_event_type), 120), left(p_description, 4000),
    NULL, true, false
  )
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$func$;

GRANT EXECUTE ON FUNCTION public.client_sign_consent_only(text, text, boolean, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.report_client_event(text, text, text) TO anon, authenticated, service_role;
