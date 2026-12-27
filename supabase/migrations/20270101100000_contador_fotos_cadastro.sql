-- Migration gerada a partir de supabase/supabase-contador-fotos-cadastro-colar.sql (entrou no projeto em 2026-12-27).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-27 (pelo MCP do Supabase, migration contador_fotos_cadastro).
-- ============================================================
-- Contador: fecha fotos, cadastro e histórico das pacientes (lote 166).
--   1) Arquivos de foto (client-photos, anamnese-fotos, analise-pele-fotos).
--   2) clients (queixa, observações, endereço), client_events e client_sessions.
--   3) Não gera link do portal da paciente.
--   4) O Financeiro continua com o mínimo: nome, contato e CPF, por função própria.
-- Não muda dados. Pode rodar de novo. Requer supabase-contador-permissoes-colar.sql.
-- ============================================================

-- Tabelas (soma às políticas que já existem).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['clients', 'client_events', 'client_sessions'] LOOP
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

-- A primeira pasta do arquivo é a clínica.
CREATE OR REPLACE FUNCTION public.eh_contador_da_pasta(p_pasta text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organization_users ou
    WHERE ou.org_id::text = p_pasta AND ou.user_id = auth.uid() AND ou.role = 'contador'
  );
$$;

REVOKE ALL ON FUNCTION public.eh_contador_da_pasta(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.eh_contador_da_pasta(text) TO authenticated;

DROP POLICY IF EXISTS "contador sem fotos de pacientes" ON storage.objects;
CREATE POLICY "contador sem fotos de pacientes" ON storage.objects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    bucket_id NOT IN ('client-photos', 'anamnese-fotos', 'analise-pele-fotos')
    OR NOT public.eh_contador_da_pasta(split_part(name, '/', 1))
  )
  WITH CHECK (
    bucket_id NOT IN ('client-photos', 'anamnese-fotos', 'analise-pele-fotos')
    OR NOT public.eh_contador_da_pasta(split_part(name, '/', 1))
  );

-- O mínimo para o Financeiro e o relatório do contador.
CREATE OR REPLACE FUNCTION public.clientes_basicos_contador(p_org_id uuid)
RETURNS TABLE (id uuid, name text, email text, phone text, cpf text, state text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.id, c.name::text, c.email::text, c.phone::text, c.cpf::text, c.state::text
  FROM public.clients c
  WHERE c.org_id = p_org_id AND public.eh_contador_na_org(p_org_id)
  ORDER BY c.name;
$$;

REVOKE ALL ON FUNCTION public.clientes_basicos_contador(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.clientes_basicos_contador(uuid) TO authenticated;

-- Link do portal: igual à versão atual, com a recusa ao contador.
CREATE OR REPLACE FUNCTION public.create_client_portal_session(p_org_id uuid, p_client_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_token text; v_hash text; v_uid uuid;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Nao autenticado'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organization_users WHERE org_id = p_org_id AND user_id = v_uid)
     OR public.eh_contador_na_org(p_org_id) THEN
    RAISE EXCEPTION 'Sem permissao nesta organizacao';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clients WHERE id = p_client_id AND org_id = p_org_id) THEN
    RAISE EXCEPTION 'Cliente nao encontrado';
  END IF;
  UPDATE public.client_sessions SET expires_at = now() WHERE org_id = p_org_id AND client_id = p_client_id AND expires_at > now();
  v_token := gen_random_uuid()::text || '-' || encode(extensions.gen_random_bytes(12), 'hex');
  v_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'::text), 'hex');
  INSERT INTO public.client_sessions (org_id, client_id, token, token_hash, expires_at)
  VALUES (p_org_id, p_client_id, v_hash, v_hash, now() + interval '7 days');
  RETURN v_token;
END;
$function$;
