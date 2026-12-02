-- Migration gerada a partir de supabase/supabase-contratos-colar.sql (entrou no projeto em 2026-12-01).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Conferido no banco em 02/12/2026: tabelas, colunas e funções já existem (o script já tinha sido colado).
-- ============================================================
-- Contratos com assinatura eletrônica pela paciente (portal).
-- Cole no SQL Editor do Supabase e rode uma vez. Pode rodar de novo.
--
-- Prova guardada em cada assinatura: texto exato (com hash SHA-256),
-- nome digitado, desenho da assinatura, data/hora do servidor, IP e aparelho.
-- Regras no banco (não dependem da tela):
--   * o texto do contrato não muda depois de enviado;
--   * só a paciente, pelo portal, marca como assinado;
--   * contrato assinado não pode ser alterado nem apagado.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- 1) Modelos editáveis pela clínica
CREATE TABLE IF NOT EXISTS public.contrato_modelos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  nome text NOT NULL,
  corpo text NOT NULL,
  versao integer NOT NULL DEFAULT 1,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contrato_modelos_org ON public.contrato_modelos(org_id);

ALTER TABLE public.contrato_modelos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "org members contrato_modelos" ON public.contrato_modelos;
CREATE POLICY "org members contrato_modelos" ON public.contrato_modelos
  FOR ALL
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()))
  WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

-- 2) Contratos enviados às pacientes
CREATE TABLE IF NOT EXISTS public.contratos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  modelo_id uuid REFERENCES public.contrato_modelos(id) ON DELETE SET NULL,
  modelo_versao integer,
  titulo text NOT NULL,
  corpo text NOT NULL,
  corpo_hash text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'enviado' CHECK (status IN ('enviado', 'assinado', 'cancelado')),
  criado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  assinado_em timestamptz,
  assinado_nome text,
  assinatura_img text,
  assinatura_ip text,
  assinatura_user_agent text,
  cancelado_em timestamptz
);
CREATE INDEX IF NOT EXISTS idx_contratos_org ON public.contratos(org_id);
CREATE INDEX IF NOT EXISTS idx_contratos_client ON public.contratos(client_id, created_at DESC);

ALTER TABLE public.contratos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "org members contratos" ON public.contratos;
DROP POLICY IF EXISTS "org members contratos select" ON public.contratos;
DROP POLICY IF EXISTS "org members contratos insert" ON public.contratos;
DROP POLICY IF EXISTS "org members contratos update" ON public.contratos;
DROP POLICY IF EXISTS "org members contratos delete" ON public.contratos;
CREATE POLICY "org members contratos select" ON public.contratos
  FOR SELECT USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
CREATE POLICY "org members contratos insert" ON public.contratos
  FOR INSERT WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
CREATE POLICY "org members contratos update" ON public.contratos
  FOR UPDATE USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()))
  WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
-- Apagar só o que ainda não foi assinado.
CREATE POLICY "org members contratos delete" ON public.contratos
  FOR DELETE USING (
    status <> 'assinado'
    AND org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid())
  );

-- 3) Regras de integridade
CREATE OR REPLACE FUNCTION public.contratos_integridade()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, extensions
AS $func$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'enviado';
    NEW.assinado_em := NULL;
    NEW.assinado_nome := NULL;
    NEW.assinatura_img := NULL;
    NEW.assinatura_ip := NULL;
    NEW.assinatura_user_agent := NULL;
    NEW.corpo_hash := encode(extensions.digest(convert_to(NEW.corpo, 'UTF8'), 'sha256'), 'hex');
    RETURN NEW;
  END IF;

  -- UPDATE
  IF OLD.status = 'assinado' THEN
    RAISE EXCEPTION 'Contrato assinado não pode ser alterado.';
  END IF;
  IF NEW.corpo IS DISTINCT FROM OLD.corpo OR NEW.corpo_hash IS DISTINCT FROM OLD.corpo_hash
     OR NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'O texto e a paciente do contrato não mudam depois de enviado. Cancele e envie outro.';
  END IF;
  IF NEW.status = 'assinado' AND current_setting('app.contrato_assinando', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Só a paciente assina o contrato, pelo portal.';
  END IF;
  IF NEW.status = 'cancelado' AND OLD.status <> 'cancelado' THEN
    NEW.cancelado_em := now();
  END IF;
  RETURN NEW;
END;
$func$;

DROP TRIGGER IF EXISTS trg_contratos_integridade ON public.contratos;
CREATE TRIGGER trg_contratos_integridade
  BEFORE INSERT OR UPDATE ON public.contratos
  FOR EACH ROW EXECUTE FUNCTION public.contratos_integridade();

-- 4) Portal: listar contratos da paciente (pelo token do link)
DROP FUNCTION IF EXISTS public.list_contratos_by_token(text);
CREATE FUNCTION public.list_contratos_by_token(p_token text)
RETURNS TABLE (id uuid, titulo text, status text, created_at timestamptz, assinado_em timestamptz)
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
  SELECT c.id::uuid, c.titulo::text, c.status::text, c.created_at::timestamptz, c.assinado_em::timestamptz
  FROM public.contratos c
  WHERE c.client_id = v_client_id AND c.org_id = v_org_id AND c.status <> 'cancelado'
  ORDER BY (c.status = 'enviado') DESC, c.created_at DESC;
END;
$func$;

-- 5) Portal: abrir um contrato
DROP FUNCTION IF EXISTS public.get_contrato_by_token(text, uuid);
CREATE FUNCTION public.get_contrato_by_token(p_token text, p_contrato_id uuid)
RETURNS TABLE (
  id uuid, titulo text, corpo text, corpo_hash text, status text,
  created_at timestamptz, assinado_em timestamptz, assinado_nome text,
  assinatura_img text, clinica text
)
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
  SELECT c.id::uuid, c.titulo::text, c.corpo::text, c.corpo_hash::text, c.status::text,
         c.created_at::timestamptz, c.assinado_em::timestamptz, c.assinado_nome::text,
         c.assinatura_img::text, o.name::text
  FROM public.contratos c
  LEFT JOIN public.organizations o ON o.id = c.org_id
  WHERE c.id = p_contrato_id AND c.client_id = v_client_id AND c.org_id = v_org_id
    AND c.status <> 'cancelado'
  LIMIT 1;
END;
$func$;

-- 6) Portal: assinar
DROP FUNCTION IF EXISTS public.sign_contrato_by_token(text, uuid, text, text, text, text);
CREATE FUNCTION public.sign_contrato_by_token(
  p_token text,
  p_contrato_id uuid,
  p_nome text,
  p_assinatura text,
  p_hash text,
  p_user_agent text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $func$
DECLARE
  v_client_id uuid;
  v_org_id uuid;
  v_status text;
  v_hash text;
  v_ip text;
  v_quando timestamptz := now();
BEGIN
  SELECT s.client_id, s.org_id INTO v_client_id, v_org_id
  FROM public.get_client_session_by_token(p_token) AS s
  LIMIT 1;
  IF v_client_id IS NULL OR v_org_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;
  IF p_nome IS NULL OR length(trim(p_nome)) < 5 OR position(' ' IN trim(p_nome)) = 0 THEN
    RAISE EXCEPTION 'Informe seu nome completo, como no documento.';
  END IF;
  IF p_assinatura IS NULL OR p_assinatura NOT LIKE 'data:image/png;base64,%' OR length(p_assinatura) < 200 THEN
    RAISE EXCEPTION 'Desenhe sua assinatura no quadro.';
  END IF;
  IF length(p_assinatura) > 400000 THEN
    RAISE EXCEPTION 'A imagem da assinatura ficou grande demais. Limpe e assine de novo.';
  END IF;

  SELECT c.status, c.corpo_hash INTO v_status, v_hash
  FROM public.contratos c
  WHERE c.id = p_contrato_id AND c.client_id = v_client_id AND c.org_id = v_org_id
  FOR UPDATE;
  IF v_status IS NULL THEN
    RAISE EXCEPTION 'Contrato não encontrado.';
  END IF;
  IF v_status = 'assinado' THEN
    RAISE EXCEPTION 'Este contrato já foi assinado.';
  END IF;
  IF v_status <> 'enviado' THEN
    RAISE EXCEPTION 'Este contrato não está mais disponível para assinatura.';
  END IF;
  -- O texto que a paciente leu tem de ser exatamente o texto guardado.
  IF p_hash IS NULL OR lower(p_hash) <> v_hash THEN
    RAISE EXCEPTION 'O texto do contrato não confere. Recarregue a página e leia de novo.';
  END IF;

  BEGIN
    v_ip := split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1);
  EXCEPTION WHEN others THEN
    v_ip := NULL;
  END;

  PERFORM set_config('app.contrato_assinando', '1', true);
  UPDATE public.contratos
  SET status = 'assinado',
      assinado_em = v_quando,
      assinado_nome = trim(p_nome),
      assinatura_img = p_assinatura,
      assinatura_ip = nullif(trim(v_ip), ''),
      assinatura_user_agent = left(coalesce(p_user_agent, ''), 400)
  WHERE id = p_contrato_id;
  PERFORM set_config('app.contrato_assinando', '0', true);

  BEGIN
    INSERT INTO public.audit_logs (org_id, user_id, user_email, role_technical, action, table_name, record_id, metadata)
    VALUES (v_org_id, NULL, NULL, 'client', 'cliente.assinou_contrato', 'contratos', p_contrato_id,
            jsonb_build_object('client_id', v_client_id, 'nome', trim(p_nome), 'hash', v_hash));
  EXCEPTION WHEN others THEN
    NULL; -- auditoria não pode impedir a assinatura já validada
  END;

  RETURN jsonb_build_object('id', p_contrato_id, 'assinado_em', v_quando, 'hash', v_hash);
END;
$func$;

REVOKE ALL ON FUNCTION public.list_contratos_by_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_contrato_by_token(text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.sign_contrato_by_token(text, uuid, text, text, text, text) FROM PUBLIC;
-- O portal chama direto do navegador (anon) com o token do link; cada função valida o token.
GRANT EXECUTE ON FUNCTION public.list_contratos_by_token(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_contrato_by_token(text, uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sign_contrato_by_token(text, uuid, text, text, text, text) TO anon, authenticated, service_role;
