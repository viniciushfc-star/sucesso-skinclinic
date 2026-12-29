-- Migration gerada a partir de supabase/supabase-mais-de-uma-clinica-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration mais_de_uma_clinica).
-- ============================================================
-- Quem está em mais de uma clínica (lote 170).
--   1) listar_meus_convites: a pessoa logada vê os convites do próprio e-mail, com o nome da clínica,
--      mesmo já fazendo parte de outra.
--   2) login_portal_clinicas: a paciente entra com e-mail e senha; se a senha confere em mais de uma
--      clínica, recebe só o nome e o logo dessas clínicas para escolher.
--   3) minhas_clinicas_portal / trocar_clinica_portal: trocar depois, sem digitar a senha de novo.
--      Só vale para as clínicas em que a senha conferiu no login, por no máximo 7 dias, e deixa de
--      valer se a senha daquela clínica mudar. Quem entra por link não troca de clínica.
--   4) login_client_portal (nome antigo) continua valendo e usa a mesma regra.
-- Fichas, fotos e dados continuam separados: cada sessão é de uma clínica só.
-- Não muda dados. Pode rodar de novo.
-- ============================================================

-- ---------------------------------------------------------------
-- 1) Convites da pessoa logada
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.listar_meus_convites()
RETURNS TABLE (
  id uuid, org_id uuid, email text, role text, status text, created_at timestamptz,
  organization_name text, logo_url text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT x.id, x.org_id, x.email, x.role, x.status, x.created_at, x.name, x.logo_url
  FROM (
    SELECT DISTINCT ON (i.org_id)
      i.id, i.org_id, i.email, i.role, i.status, i.created_at, o.name, o.logo_url
    FROM public.organization_invites i
    JOIN public.organizations o ON o.id = i.org_id
    WHERE auth.uid() IS NOT NULL
      AND i.status = 'pending'
      AND coalesce(auth.jwt() ->> 'email', '') <> ''
      AND lower(trim(i.email)) = lower(auth.jwt() ->> 'email')
      AND NOT EXISTS (
        SELECT 1 FROM public.organization_users u
        WHERE u.org_id = i.org_id AND u.user_id = auth.uid()
      )
    ORDER BY i.org_id, i.created_at DESC
  ) x
  ORDER BY x.created_at DESC;
$$;

REVOKE ALL ON FUNCTION public.listar_meus_convites() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_meus_convites() TO authenticated;

-- ---------------------------------------------------------------
-- 2) Portal: clínicas em que a senha conferiu neste login
-- ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.portal_login_clinicas (
  token_hash text NOT NULL,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (token_hash, client_id)
);
CREATE INDEX IF NOT EXISTS portal_login_clinicas_expira_idx ON public.portal_login_clinicas (expires_at);
CREATE INDEX IF NOT EXISTS portal_login_clinicas_client_idx ON public.portal_login_clinicas (client_id);
CREATE INDEX IF NOT EXISTS portal_login_clinicas_org_idx ON public.portal_login_clinicas (org_id);
ALTER TABLE public.portal_login_clinicas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_login_clinicas FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.portal_login_clinicas IS 'Portal: clínicas em que a senha conferiu no login (só o hash do token). Ninguém lê direto; só as funções do portal.';

-- Uso interno: abre a sessão de uma paciente e devolve o token (no banco fica só o hash).
CREATE OR REPLACE FUNCTION public.portal_abrir_sessao(p_org uuid, p_client uuid, p_expira timestamptz)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_token text;
  v_hash text;
BEGIN
  v_token := gen_random_uuid()::text || '-' || encode(extensions.gen_random_bytes(12), 'hex');
  v_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'::text), 'hex');
  INSERT INTO public.client_sessions (org_id, client_id, token, token_hash, expires_at)
  VALUES (p_org, p_client, v_hash, v_hash, p_expira);
  RETURN v_token;
END;
$$;
REVOKE ALL ON FUNCTION public.portal_abrir_sessao(uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;

-- Resposta: {"token", "varias"} quando entrou; {"clinicas": [...]} quando precisa escolher;
-- {"clinicas": []} quando e-mail ou senha não conferem.
CREATE OR REPLACE FUNCTION public.login_portal_clinicas(p_email text, p_password text, p_org uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_email text := lower(trim(coalesce(p_email, '')));
  v_pass text := coalesce(p_password, '');
  v_erros int;
  v_total int := 0;
  v_clients uuid[] := '{}';
  v_client uuid;
  v_org uuid;
  v_expira timestamptz := now() + interval '7 days';
  v_token text;
  r record;
BEGIN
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
    v_total := v_total + 1;
    IF r.password_hash = extensions.crypt(v_pass, r.password_hash) THEN
      v_clients := v_clients || r.client_id;
      IF p_org IS NULL OR r.org_id = p_org THEN
        v_client := r.client_id;
        v_org := r.org_id;
      END IF;
    END IF;
  END LOOP;

  -- Senha errada (ou clínica em que esta senha não confere): conta a tentativa e não diz nada além disso.
  -- Não usa RAISE aqui: o erro desfaria o registro da tentativa.
  IF v_client IS NULL THEN
    DELETE FROM public.portal_login_tentativas WHERE created_at < now() - interval '1 day';
    INSERT INTO public.portal_login_tentativas (email_norm) VALUES (v_email);
    RETURN jsonb_build_object('clinicas', '[]'::jsonb);
  END IF;

  -- Só zera as tentativas se a senha confere em todas as clínicas deste e-mail: acertar a senha de
  -- uma não pode dar tentativas ilimitadas para adivinhar a senha das outras.
  IF cardinality(v_clients) = v_total THEN
    DELETE FROM public.portal_login_tentativas WHERE email_norm = v_email;
  END IF;

  IF cardinality(v_clients) > 1 AND p_org IS NULL THEN
    RETURN jsonb_build_object('clinicas', (
      SELECT jsonb_agg(jsonb_build_object('id', o.id, 'nome', o.name, 'logo_url', o.logo_url) ORDER BY o.name)
      FROM public.clients c
      JOIN public.organizations o ON o.id = c.org_id
      WHERE c.id = ANY (v_clients)
    ));
  END IF;

  UPDATE public.client_sessions
  SET expires_at = now()
  WHERE org_id = v_org AND client_id = v_client AND expires_at > now();

  v_token := public.portal_abrir_sessao(v_org, v_client, v_expira);

  IF cardinality(v_clients) > 1 THEN
    DELETE FROM public.portal_login_clinicas WHERE expires_at < now();
    INSERT INTO public.portal_login_clinicas (token_hash, client_id, org_id, expires_at)
    SELECT encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'::text), 'hex'), c.id, c.org_id, v_expira
    FROM public.clients c
    WHERE c.id = ANY (v_clients);
  END IF;

  RETURN jsonb_build_object('token', v_token, 'varias', cardinality(v_clients) > 1);
END;
$$;

REVOKE ALL ON FUNCTION public.login_portal_clinicas(text, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.login_portal_clinicas(text, text, uuid) TO anon, authenticated;

-- ---------------------------------------------------------------
-- 3) Trocar de clínica depois de entrar
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.minhas_clinicas_portal(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_org uuid;
  v_hash text;
BEGIN
  SELECT s.org_id INTO v_org FROM public.get_client_session_by_token(p_token) AS s LIMIT 1;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;
  v_hash := encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'::text), 'hex');

  RETURN coalesce((
    SELECT jsonb_agg(
      jsonb_build_object('id', o.id, 'nome', o.name, 'logo_url', o.logo_url, 'atual', o.id = v_org)
      ORDER BY o.name
    )
    FROM public.portal_login_clinicas g
    JOIN public.client_portal_logins l
      ON l.client_id = g.client_id AND l.org_id = g.org_id AND l.updated_at <= g.created_at
    JOIN public.organizations o ON o.id = g.org_id
    WHERE g.token_hash = v_hash AND g.expires_at > now()
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.trocar_clinica_portal(p_token text, p_org uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_atual uuid;
  v_client uuid;
  v_expira timestamptz;
  v_hash text;
  v_novo text;
BEGIN
  SELECT s.org_id INTO v_atual FROM public.get_client_session_by_token(p_token) AS s LIMIT 1;
  IF v_atual IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;
  v_hash := encode(extensions.digest(convert_to(p_token, 'UTF8'), 'sha256'::text), 'hex');

  SELECT g.client_id, g.expires_at INTO v_client, v_expira
  FROM public.portal_login_clinicas g
  JOIN public.client_portal_logins l
    ON l.client_id = g.client_id AND l.org_id = g.org_id AND l.updated_at <= g.created_at
  JOIN public.clients c ON c.id = g.client_id AND c.org_id = g.org_id
  WHERE g.token_hash = v_hash AND g.org_id = p_org AND g.expires_at > now()
  LIMIT 1;
  IF v_client IS NULL THEN
    RAISE EXCEPTION 'Para abrir esta clínica, entre de novo com e-mail e senha.';
  END IF;

  v_novo := public.portal_abrir_sessao(p_org, v_client, v_expira);
  -- A permissão de trocar passa para a sessão nova; a sessão da clínica anterior acaba aqui.
  UPDATE public.portal_login_clinicas
  SET token_hash = encode(extensions.digest(convert_to(v_novo, 'UTF8'), 'sha256'::text), 'hex')
  WHERE token_hash = v_hash;
  UPDATE public.client_sessions SET expires_at = now() WHERE token_hash = v_hash AND expires_at > now();

  RETURN v_novo;
END;
$$;

REVOKE ALL ON FUNCTION public.minhas_clinicas_portal(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.trocar_clinica_portal(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.minhas_clinicas_portal(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trocar_clinica_portal(text, uuid) TO anon, authenticated;

-- ---------------------------------------------------------------
-- 4) Nome antigo: páginas abertas antes da atualização continuam entrando
-- ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.login_client_portal(p_email text, p_password text)
RETURNS TABLE (token text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v jsonb;
BEGIN
  v := public.login_portal_clinicas(p_email, p_password, NULL);
  IF v ? 'token' THEN
    token := v ->> 'token';
    RETURN NEXT;
  ELSIF jsonb_array_length(v -> 'clinicas') > 1 THEN
    RAISE EXCEPTION 'Este e-mail esta em mais de uma clinica. Use o link que voce recebeu.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.login_client_portal(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.login_client_portal(text, text) TO anon, authenticated;
