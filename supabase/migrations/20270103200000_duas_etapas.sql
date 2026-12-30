-- Migration gerada a partir de supabase/supabase-duas-etapas-colar.sql
-- Conteúdo idêntico ao arquivo colar; não editar em separado.
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration duas_etapas).
-- ============================================================
-- Duas etapas valendo no banco (lote 177): quem ligou o código no celular só lê ou grava dados
--   depois de digitar o código. Só com a senha, o banco recusa tudo, inclusive as fotos.
-- Quem não ligou as duas etapas continua entrando como hoje. Não muda dados. Pode rodar de novo.
-- Para desfazer: ALTER ROLE authenticator RESET pgrst.db_pre_request; NOTIFY pgrst, 'reload config';
--   DROP POLICY "duas etapas nas fotos" ON storage.objects;
-- ============================================================
CREATE OR REPLACE FUNCTION public.falta_segunda_etapa()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT coalesce(c.j ->> 'role', '') = 'authenticated'
     AND coalesce(c.j ->> 'aal', '') <> 'aal2'
     AND EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = (c.j ->> 'sub')::uuid AND f.status = 'verified')
  FROM (SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb AS j) c;
$$;

-- Roda antes de cada pedido à API do banco.
CREATE OR REPLACE FUNCTION public.exigir_duas_etapas()
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  IF public.falta_segunda_etapa() THEN
    RAISE insufficient_privilege USING MESSAGE = 'Falta o código de segurança. Entre de novo.';
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.falta_segunda_etapa(), public.exigir_duas_etapas() TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "duas etapas nas fotos" ON storage.objects;
CREATE POLICY "duas etapas nas fotos" ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT (SELECT public.falta_segunda_etapa()))
  WITH CHECK (NOT (SELECT public.falta_segunda_etapa()));

ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.exigir_duas_etapas';
NOTIFY pgrst, 'reload config';
