-- Migration gerada a partir de supabase/supabase-idioma-moeda-colar.sql (entrou no projeto em 2026-12-10).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o script colar no SQL Editor.
-- ============================================================
-- Idioma, país, moeda e fuso da clínica (base para vender fora do Brasil).
--   organizations.idioma   pt-BR (padrão), es ou en
--   organizations.pais     código de 2 letras (BR, MX, US, PT…); padrão BR
--   organizations.moeda    código de 3 letras (BRL, USD, EUR, MXN…); padrão BRL
--   organizations.fuso     fuso horário (ex.: America/Mexico_City); vazio = o do aparelho
--   profiles.idioma        idioma escolhido pela pessoa; vazio = segue a clínica
-- Clínicas que já existem ficam em pt-BR / Brasil / R$: nada muda para elas.
-- O portal da paciente passa a receber idioma, país e moeda da clínica.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS idioma text NOT NULL DEFAULT 'pt-BR';
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS pais text NOT NULL DEFAULT 'BR';
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS moeda text NOT NULL DEFAULT 'BRL';
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS fuso text;

ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS organizations_idioma_check;
ALTER TABLE public.organizations ADD CONSTRAINT organizations_idioma_check CHECK (idioma IN ('pt-BR', 'es', 'en'));
ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS organizations_pais_check;
ALTER TABLE public.organizations ADD CONSTRAINT organizations_pais_check CHECK (pais ~ '^[A-Z]{2}$');
ALTER TABLE public.organizations DROP CONSTRAINT IF EXISTS organizations_moeda_check;
ALTER TABLE public.organizations ADD CONSTRAINT organizations_moeda_check CHECK (moeda ~ '^[A-Z]{3}$');

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS idioma text;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_idioma_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_idioma_check CHECK (idioma IS NULL OR idioma IN ('pt-BR', 'es', 'en'));

-- Portal da paciente: mesmos dados de antes + idioma, país e moeda da clínica.
CREATE OR REPLACE FUNCTION public.get_portal_clinica_by_token(p_token text)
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
    'cidade', v_org->>'cidade',
    'idioma', COALESCE(v_org->>'idioma', 'pt-BR'),
    'pais', COALESCE(v_org->>'pais', 'BR'),
    'moeda', COALESCE(v_org->>'moeda', 'BRL'),
    'fuso', v_org->>'fuso'
  );
END;
$func$;

REVOKE ALL ON FUNCTION public.get_portal_clinica_by_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_portal_clinica_by_token(text) TO anon, authenticated, service_role;
