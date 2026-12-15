-- Aplicado no banco em 2026-12-15 (pelo MCP do Supabase, migration portal_funcoes_limites).
-- Revisão das funções abertas do portal e do agendamento público (2026-12-15).
-- 1) create_public_appointment: limite diário conta o que foi CRIADO nas últimas 24h
--    (antes contava horários marcados para hoje) e o horário confere sobreposição.
-- 2) login_client_portal: 5 senhas erradas no mesmo e-mail bloqueiam por 15 minutos.
-- 3) create_client_portal_session: link gravado só em hash e válido por 7 dias,
--    igual à rota do servidor (routes/create-portal-session.js).
-- 4) report_client_event e submit_anamnese_by_token: até 20 por dia por paciente;
--    ficha de anamnese até 200 KB.
-- Pode rodar de novo.

-- ---------------------------------------------------------------
-- 1) Agendamento público
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_public_appointment(p_org_id uuid, p_name text, p_phone text, p_data date, p_hora time without time zone, p_procedure_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_client uuid;
  v_name text;
  v_dur int;
  v_id uuid;
  v_today int;
  v_org_today int;
  v_digits text;
  v_clinic int;
BEGIN
  SELECT count(*) INTO v_clinic FROM public.organizations WHERE id = p_org_id;
  IF v_clinic = 0 THEN
    RAISE EXCEPTION 'Clínica não encontrada';
  END IF;
  IF p_data IS NULL OR p_hora IS NULL OR p_data < current_date THEN
    RAISE EXCEPTION 'Data ou horário inválido';
  END IF;
  v_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  IF length(v_digits) < 10 OR length(trim(coalesce(p_name, ''))) < 2 THEN
    RAISE EXCEPTION 'Informe nome e telefone válidos';
  END IF;

  -- Criados nas últimas 24h pelo link público ou pelo robô (que troca a origem depois).
  SELECT count(*) INTO v_org_today
  FROM public.agenda
  WHERE org_id = p_org_id
    AND origem IN ('publico', 'robo')
    AND created_at > now() - interval '1 day';
  IF v_org_today >= 80 THEN
    RAISE EXCEPTION 'Agenda pública lotada hoje. Tente pelo WhatsApp da clínica.';
  END IF;

  SELECT p.name, coalesce(p.duration_minutes, 60) INTO v_name, v_dur
  FROM public.procedures p
  WHERE p.id = p_procedure_id AND p.org_id = p_org_id AND coalesce(p.active, true) = true;
  IF v_name IS NULL THEN
    RAISE EXCEPTION 'Procedimento inválido';
  END IF;

  -- Mesmo cálculo do portal: barra qualquer horário que encosta em outro.
  IF EXISTS (
    SELECT 1
    FROM public.agenda a
    WHERE a.org_id = p_org_id
      AND a.data = p_data
      AND a.cancelled_at IS NULL
      AND a.hora IS NOT NULL
      AND a.hora < (p_hora + make_interval(mins => v_dur))
      AND (a.hora + make_interval(mins => coalesce(a.duration_minutes, 60))) > p_hora
  ) THEN
    RAISE EXCEPTION 'Horário indisponível. Escolha outro.';
  END IF;

  SELECT c.id INTO v_client
  FROM public.clients c
  WHERE c.org_id = p_org_id
    AND regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') = v_digits
  LIMIT 1;

  IF v_client IS NULL THEN
    INSERT INTO public.clients (org_id, name, phone)
    VALUES (p_org_id, trim(p_name), v_digits)
    RETURNING id INTO v_client;
  END IF;

  SELECT count(*) INTO v_today
  FROM public.agenda
  WHERE org_id = p_org_id AND cliente_id = v_client AND origem = 'publico'
    AND data >= current_date;
  IF v_today >= 4 THEN
    RAISE EXCEPTION 'Limite de agendamentos por hoje. Fale com a clínica.';
  END IF;

  INSERT INTO public.agenda (
    org_id, cliente_id, data, hora, procedimento, procedure_id, duration_minutes, origem
  ) VALUES (
    p_org_id, v_client, p_data, p_hora, v_name, p_procedure_id, v_dur, 'publico'
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

-- ---------------------------------------------------------------
-- 2) Login do portal com limite de tentativas
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.portal_login_tentativas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email_norm text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS portal_login_tentativas_email_idx
  ON public.portal_login_tentativas (email_norm, created_at);
ALTER TABLE public.portal_login_tentativas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_login_tentativas FROM anon, authenticated;
COMMENT ON TABLE public.portal_login_tentativas IS 'Senhas erradas no login do portal. Só a função login_client_portal lê e grava.';

CREATE OR REPLACE FUNCTION public.login_client_portal(p_email text, p_password text)
 RETURNS TABLE(token text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_email text;
  v_pass text;
  v_client uuid;
  v_org uuid;
  v_hits int := 0;
  v_erros int;
  v_token text;
  v_hash text;
  r record;
BEGIN
  v_email := lower(trim(coalesce(p_email, '')));
  v_pass := coalesce(p_password, '');
  IF v_email = '' OR v_email NOT LIKE '%@%' OR length(v_pass) < 8 THEN
    RAISE EXCEPTION 'E-mail ou senha nao conferem.';
  END IF;

  SELECT count(*) INTO v_erros
  FROM public.portal_login_tentativas t
  WHERE t.email_norm = v_email AND t.created_at > now() - interval '15 minutes';
  IF v_erros >= 5 THEN
    RAISE EXCEPTION 'Muitas tentativas com este e-mail. Espere 15 minutos e tente de novo.';
  END IF;

  FOR r IN
    SELECT l.client_id, l.org_id, l.password_hash
    FROM public.client_portal_logins l
    JOIN public.clients c ON c.id = l.client_id AND c.org_id = l.org_id
    WHERE l.email_norm = v_email
  LOOP
    IF r.password_hash = extensions.crypt(v_pass, r.password_hash) THEN
      v_hits := v_hits + 1;
      v_client := r.client_id;
      v_org := r.org_id;
    END IF;
  END LOOP;

  IF v_hits = 0 THEN
    -- Grava a tentativa e volta sem token (o app mostra "E-mail ou senha não conferem").
    -- Não usa RAISE aqui: o erro desfaria o registro da tentativa.
    DELETE FROM public.portal_login_tentativas WHERE created_at < now() - interval '1 day';
    INSERT INTO public.portal_login_tentativas (email_norm) VALUES (v_email);
    RETURN;
  END IF;
  IF v_hits > 1 THEN
    RAISE EXCEPTION 'Este e-mail esta em mais de uma clinica. Use o link que voce recebeu.';
  END IF;

  DELETE FROM public.portal_login_tentativas WHERE email_norm = v_email;

  UPDATE public.client_sessions
  SET expires_at = now()
  WHERE org_id = v_org AND client_id = v_client AND expires_at > now();

  v_token := gen_random_uuid()::text || '-' || encode(extensions.gen_random_bytes(12), 'hex');
  v_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'::text), 'hex');

  INSERT INTO public.client_sessions (org_id, client_id, token, token_hash, expires_at)
  VALUES (v_org, v_client, v_hash, v_hash, now() + interval '7 days');

  token := v_token;
  RETURN NEXT;
END;
$function$;

-- ---------------------------------------------------------------
-- 3) Link do portal criado pela clínica: só hash, 7 dias
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_client_portal_session(p_org_id uuid, p_client_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_token text;
  v_hash text;
  v_uid uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Nao autenticado';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.organization_users
    WHERE org_id = p_org_id AND user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Sem permissao nesta organizacao';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.clients
    WHERE id = p_client_id AND org_id = p_org_id
  ) THEN
    RAISE EXCEPTION 'Cliente nao encontrado';
  END IF;

  UPDATE public.client_sessions
  SET expires_at = now()
  WHERE org_id = p_org_id AND client_id = p_client_id AND expires_at > now();

  v_token := gen_random_uuid()::text || '-' || encode(extensions.gen_random_bytes(12), 'hex');
  v_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'::text), 'hex');

  INSERT INTO public.client_sessions (org_id, client_id, token, token_hash, expires_at)
  VALUES (p_org_id, p_client_id, v_hash, v_hash, now() + interval '7 days');

  RETURN v_token;
END;
$function$;

-- ---------------------------------------------------------------
-- 4) Recados e fichas: até 20 por dia; ficha até 200 KB
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_client_event(p_token text, p_event_type text, p_description text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_client_id uuid;
  v_org_id uuid;
  v_event_id uuid;
  v_hoje int;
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

  SELECT count(*) INTO v_hoje
  FROM public.client_events e
  WHERE e.client_id = v_client_id AND e.org_id = v_org_id
    AND e.created_by_client = true
    AND e.created_at > now() - interval '1 day';
  IF v_hoje >= 20 THEN
    RAISE EXCEPTION 'Muitos recados hoje. Fale com a clínica pelo WhatsApp.';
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
$function$;

CREATE OR REPLACE FUNCTION public.submit_anamnese_by_token(p_token text, p_funcao_slug text, p_ficha jsonb, p_observacoes text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_client_id uuid;
  v_org_id uuid;
  v_funcao_id uuid;
  v_id uuid;
  v_slug text;
  v_hoje int;
BEGIN
  IF p_token IS NULL OR trim(p_token) = '' THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;

  v_slug := lower(trim(coalesce(p_funcao_slug, 'rosto_pele')));
  IF v_slug NOT IN ('capilar', 'rosto_pele', 'corporal') THEN
    RAISE EXCEPTION 'Área de anamnese inválida';
  END IF;

  IF p_ficha IS NULL OR jsonb_typeof(p_ficha) <> 'object' OR p_ficha = '{}'::jsonb THEN
    RAISE EXCEPTION 'Preencha a ficha antes de enviar';
  END IF;
  IF octet_length(p_ficha::text) > 200000 OR length(coalesce(p_observacoes, '')) > 20000 THEN
    RAISE EXCEPTION 'A ficha ficou grande demais. Encurte as respostas e envie de novo.';
  END IF;

  SELECT s.client_id, s.org_id INTO v_client_id, v_org_id
  FROM get_client_session_by_token(p_token) AS s
  LIMIT 1;

  IF v_client_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;

  SELECT count(*) INTO v_hoje
  FROM public.anamnesis_registros r
  WHERE r.client_id = v_client_id AND r.org_id = v_org_id
    AND r.origem = 'portal'
    AND r.created_at > now() - interval '1 day';
  IF v_hoje >= 20 THEN
    RAISE EXCEPTION 'Muitas fichas enviadas hoje. Fale com a clínica pelo WhatsApp.';
  END IF;

  SELECT id INTO v_funcao_id
  FROM public.anamnesis_funcoes
  WHERE org_id = v_org_id AND slug = v_slug AND active = true
  LIMIT 1;

  IF v_funcao_id IS NULL THEN
    INSERT INTO public.anamnesis_funcoes (org_id, nome, slug, ordem, active)
    VALUES (
      v_org_id,
      CASE v_slug
        WHEN 'capilar' THEN 'Capilar (cabelo)'
        WHEN 'corporal' THEN 'Corporal (corpo)'
        ELSE 'Rosto — Pele'
      END,
      v_slug,
      CASE v_slug WHEN 'capilar' THEN 1 WHEN 'rosto_pele' THEN 2 ELSE 4 END,
      true
    )
    ON CONFLICT (org_id, slug) DO UPDATE SET active = true
    RETURNING id INTO v_funcao_id;
  END IF;

  INSERT INTO public.anamnesis_registros (
    org_id, client_id, funcao_id, conteudo, ficha, fotos, origem
  ) VALUES (
    v_org_id,
    v_client_id,
    v_funcao_id,
    coalesce(trim(p_observacoes), ''),
    p_ficha,
    '[]'::jsonb,
    'portal'
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;
