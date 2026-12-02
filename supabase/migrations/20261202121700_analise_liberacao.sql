-- Migration gerada a partir de supabase/supabase-analise-liberacao-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Conferido no banco em 02/12/2026: tabelas, colunas e funções já existem (o script já tinha sido colado).
-- ============================================================
-- Análise de pele só quando a clínica liberar (controle de custo da IA).
-- Cada liberação vale um envio pelo portal. O servidor gasta a liberação
-- ANTES de chamar a IA; sem liberação, a IA não roda.
-- Cole no SQL Editor do Supabase e rode uma vez. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.analise_pele_liberacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  liberado_por uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  usada_em timestamptz,
  analise_id uuid,
  cancelada_em timestamptz
);
CREATE INDEX IF NOT EXISTS idx_analise_lib_pendente
  ON public.analise_pele_liberacoes(client_id, created_at)
  WHERE usada_em IS NULL AND cancelada_em IS NULL;
CREATE INDEX IF NOT EXISTS idx_analise_lib_org ON public.analise_pele_liberacoes(org_id);

ALTER TABLE public.analise_pele_liberacoes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "org members analise_pele_liberacoes" ON public.analise_pele_liberacoes;
CREATE POLICY "org members analise_pele_liberacoes" ON public.analise_pele_liberacoes
  FOR ALL
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()))
  WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

-- Portal: quantas análises a clínica liberou e ainda não foram usadas.
DROP FUNCTION IF EXISTS public.get_analise_liberada_by_token(text);
CREATE FUNCTION public.get_analise_liberada_by_token(p_token text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $func$
DECLARE
  v_client_id uuid;
  v_org_id uuid;
  v_qtd integer;
BEGIN
  SELECT s.client_id, s.org_id INTO v_client_id, v_org_id
  FROM public.get_client_session_by_token(p_token) AS s
  LIMIT 1;
  IF v_client_id IS NULL OR v_org_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;
  SELECT count(*)::integer INTO v_qtd
  FROM public.analise_pele_liberacoes l
  WHERE l.client_id = v_client_id AND l.org_id = v_org_id
    AND l.usada_em IS NULL AND l.cancelada_em IS NULL;
  RETURN coalesce(v_qtd, 0);
END;
$func$;

-- Servidor: gasta uma liberação (a mais antiga) de forma atômica. Sem liberação → erro.
DROP FUNCTION IF EXISTS public.consumir_liberacao_analise(text);
CREATE FUNCTION public.consumir_liberacao_analise(p_token text)
RETURNS uuid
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
  UPDATE public.analise_pele_liberacoes
  SET usada_em = now()
  WHERE id = (
    SELECT l.id FROM public.analise_pele_liberacoes l
    WHERE l.client_id = v_client_id AND l.org_id = v_org_id
      AND l.usada_em IS NULL AND l.cancelada_em IS NULL
    ORDER BY l.created_at
    LIMIT 1
    FOR UPDATE SKIP LOCKED
  )
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'ANALISE_NAO_LIBERADA';
  END IF;
  RETURN v_id;
END;
$func$;

-- Servidor: devolve a liberação se a análise não chegou a ser salva.
DROP FUNCTION IF EXISTS public.devolver_liberacao_analise(uuid);
CREATE FUNCTION public.devolver_liberacao_analise(p_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $func$
  UPDATE public.analise_pele_liberacoes SET usada_em = NULL WHERE id = p_id AND analise_id IS NULL;
$func$;

REVOKE ALL ON FUNCTION public.get_analise_liberada_by_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consumir_liberacao_analise(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.devolver_liberacao_analise(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consumir_liberacao_analise(text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.devolver_liberacao_analise(uuid) FROM anon, authenticated;
-- Portal (navegador) só consulta; gastar e devolver é só do servidor.
GRANT EXECUTE ON FUNCTION public.get_analise_liberada_by_token(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.consumir_liberacao_analise(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.devolver_liberacao_analise(uuid) TO service_role;
