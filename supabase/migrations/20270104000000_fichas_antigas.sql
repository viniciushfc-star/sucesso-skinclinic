-- Migration gerada a partir de supabase/supabase-fichas-antigas-colar.sql
-- Conteúdo idêntico ao arquivo colar; não editar em separado.
-- Aplicado no banco em 2027-01-01 (pelo MCP do Supabase, migration fichas_antigas).
-- ============================================================
-- Fichas antigas (lote 183): foto ou PDF da ficha de papel ou de outro sistema, guardado na paciente.
--   Os arquivos ficam no balde privado "anamnese-fotos"; aqui fica a lista, com data, quem guardou e se a parte de saúde já foi lida.
--   É prontuário: não se reescreve nem se apaga. Arquivo na paciente errada é retirado, com motivo.
--   Mesmo acesso das fichas de anamnese (contador não vê). Entra na cópia completa e na restauração.
-- Depende de supabase-restaurar-copia-colar.sql (se rodar aquele de novo, rode este depois).
-- Não muda dados. Pode rodar de novo.
-- ============================================================
CREATE TABLE IF NOT EXISTS public.fichas_antigas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  titulo text NOT NULL CHECK (length(trim(titulo)) BETWEEN 2 AND 120),
  data_ficha date,
  arquivos jsonb NOT NULL CHECK (jsonb_typeof(arquivos) = 'array' AND jsonb_array_length(arquivos) BETWEEN 1 AND 20),
  criado_por uuid DEFAULT auth.uid(),
  criado_por_nome text,
  criado_em timestamptz NOT NULL DEFAULT now(),
  saude_lida_em timestamptz,
  saude_lida_por uuid,
  saude_lida_por_nome text,
  retirado_em timestamptz,
  retirado_por uuid,
  retirado_por_nome text,
  retirado_motivo text,
  restaurado_em timestamptz,
  CONSTRAINT fichas_antigas_retirar_check CHECK (retirado_em IS NULL OR length(trim(coalesce(retirado_motivo, ''))) >= 2)
);
CREATE INDEX IF NOT EXISTS fichas_antigas_paciente_idx ON public.fichas_antigas (org_id, client_id, criado_em DESC);
CREATE INDEX IF NOT EXISTS fichas_antigas_client_idx ON public.fichas_antigas (client_id);

CREATE OR REPLACE FUNCTION public.fichas_antigas_trava()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_volta boolean := TG_OP = 'INSERT' AND public.restaurando_copia();
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Só arquivo da pasta desta clínica (e desta paciente, se não for volta de uma cópia).
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(NEW.arquivos) a
      WHERE jsonb_typeof(a.value) <> 'string'
         OR position('..' IN a.value #>> '{}') > 0
         OR NOT starts_with(a.value #>> '{}', CASE WHEN v_volta THEN NEW.org_id || '/' ELSE NEW.org_id || '/' || NEW.client_id || '/ficha-antiga/' END)
    ) THEN
      RAISE EXCEPTION 'Arquivo fora da pasta da paciente.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.clients c WHERE c.id = NEW.client_id AND c.org_id = NEW.org_id) THEN
      RAISE EXCEPTION 'A paciente não é desta clínica.';
    END IF;
    IF v_volta THEN RETURN NEW; END IF;
    NEW.criado_por := coalesce(auth.uid(), NEW.criado_por);
    NEW.criado_em := now();
    NEW.saude_lida_em := NULL;
    NEW.saude_lida_por := NULL;
    NEW.saude_lida_por_nome := NULL;
    NEW.retirado_em := NULL;
    NEW.retirado_por := NULL;
    NEW.retirado_por_nome := NULL;
    NEW.retirado_motivo := NULL;
    NEW.restaurado_em := NULL;
    RETURN NEW;
  END IF;

  IF OLD.retirado_em IS NOT NULL THEN
    RAISE EXCEPTION 'Esta ficha antiga já foi retirada.';
  END IF;
  IF (to_jsonb(NEW) - '{saude_lida_em,saude_lida_por,saude_lida_por_nome,retirado_em,retirado_por,retirado_por_nome,retirado_motivo}'::text[])
     IS DISTINCT FROM (to_jsonb(OLD) - '{saude_lida_em,saude_lida_por,saude_lida_por_nome,retirado_em,retirado_por,retirado_por_nome,retirado_motivo}'::text[]) THEN
    RAISE EXCEPTION 'Ficha antiga não pode ser reescrita. Retire e guarde de novo.';
  END IF;
  IF OLD.saude_lida_em IS NOT NULL THEN
    NEW.saude_lida_em := OLD.saude_lida_em;
    NEW.saude_lida_por := OLD.saude_lida_por;
    NEW.saude_lida_por_nome := OLD.saude_lida_por_nome;
  ELSIF NEW.saude_lida_em IS NOT NULL THEN
    NEW.saude_lida_em := now();
    NEW.saude_lida_por := auth.uid();
  END IF;
  IF NEW.retirado_em IS NOT NULL THEN
    NEW.retirado_em := now();
    NEW.retirado_por := auth.uid();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.fichas_antigas_trava() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_fichas_antigas_trava ON public.fichas_antigas;
CREATE TRIGGER trg_fichas_antigas_trava
  BEFORE INSERT OR UPDATE ON public.fichas_antigas
  FOR EACH ROW EXECUTE FUNCTION public.fichas_antigas_trava();

ALTER TABLE public.fichas_antigas ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fichas_antigas FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.fichas_antigas TO authenticated;
GRANT ALL ON public.fichas_antigas TO service_role;

DROP POLICY IF EXISTS "org le fichas_antigas" ON public.fichas_antigas;
CREATE POLICY "org le fichas_antigas" ON public.fichas_antigas FOR SELECT TO authenticated
  USING (org_id IN (SELECT ou.org_id FROM public.organization_users ou WHERE ou.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS "org guarda fichas_antigas" ON public.fichas_antigas;
CREATE POLICY "org guarda fichas_antigas" ON public.fichas_antigas FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT ou.org_id FROM public.organization_users ou WHERE ou.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS "org confere fichas_antigas" ON public.fichas_antigas;
CREATE POLICY "org confere fichas_antigas" ON public.fichas_antigas FOR UPDATE TO authenticated
  USING (org_id IN (SELECT ou.org_id FROM public.organization_users ou WHERE ou.user_id = (SELECT auth.uid())))
  WITH CHECK (org_id IN (SELECT ou.org_id FROM public.organization_users ou WHERE ou.user_id = (SELECT auth.uid())));
DROP POLICY IF EXISTS "contador sem prontuario" ON public.fichas_antigas;
CREATE POLICY "contador sem prontuario" ON public.fichas_antigas AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.eh_contador_na_org(org_id)) WITH CHECK (NOT public.eh_contador_na_org(org_id));

-- Restaurar a cópia completa passa a aceitar as fichas antigas (o resto da função fica igual).
DO $mudar$
DECLARE
  v_antes text := pg_get_functiondef('public.restaurar_copia(uuid,text,jsonb)'::regprocedure);
  v_novo text;
BEGIN
  IF position('"fichas_antigas"' IN v_antes) > 0 THEN RETURN; END IF;
  v_novo := replace(v_antes, '"paciente_alertas": {', '"fichas_antigas": {"liga": {"client_id": "!clients"}, "gente": ["criado_por", "saude_lida_por", "retirado_por"], "marca": true},
    "paciente_alertas": {');
  IF v_novo = v_antes THEN RAISE EXCEPTION 'Rode antes o supabase-restaurar-copia-colar.sql.'; END IF;
  EXECUTE v_novo;
END;
$mudar$;

NOTIFY pgrst, 'reload schema';
