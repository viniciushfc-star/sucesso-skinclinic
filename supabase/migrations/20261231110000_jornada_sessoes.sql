-- Migration gerada a partir de supabase/supabase-jornada-sessoes-colar.sql (entrou no projeto em 2026-12-26).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-26 (pelo MCP do Supabase, migration jornada_sessoes).
-- ============================================================
-- Jornada do tratamento: assinatura da paciente em cada sessão (lote 164).
--   sessao_assinaturas: a "tabela de controle de sessões" do termo da clínica
--   (Nº, data, área tratada e assinatura da cliente), assinada na tela com o dedo.
--   É prontuário: ninguém apaga nem reescreve. Uma assinatura por sessão.
--   Fica gravado quem colheu a assinatura e quando.
--   O contador não vê (mesma trava do prontuário, lote 161).
-- Não apaga nada. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.sessao_assinaturas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  package_id uuid,
  consumo_id uuid,
  agenda_id uuid,
  sessao_n integer,
  data_sessao date,
  area_tratada text,
  nome_assinante text NOT NULL,
  assinatura_img text NOT NULL,
  assinado_em timestamptz NOT NULL DEFAULT now(),
  registrado_por uuid DEFAULT auth.uid(),
  registrado_por_nome text
);

ALTER TABLE public.sessao_assinaturas DROP CONSTRAINT IF EXISTS sessao_assinaturas_nome_check;
ALTER TABLE public.sessao_assinaturas ADD CONSTRAINT sessao_assinaturas_nome_check
  CHECK (length(trim(nome_assinante)) BETWEEN 3 AND 200);
ALTER TABLE public.sessao_assinaturas DROP CONSTRAINT IF EXISTS sessao_assinaturas_img_check;
ALTER TABLE public.sessao_assinaturas ADD CONSTRAINT sessao_assinaturas_img_check
  CHECK (assinatura_img LIKE 'data:image/png;base64,%' AND length(assinatura_img) <= 600000);
ALTER TABLE public.sessao_assinaturas DROP CONSTRAINT IF EXISTS sessao_assinaturas_area_check;
ALTER TABLE public.sessao_assinaturas ADD CONSTRAINT sessao_assinaturas_area_check
  CHECK (area_tratada IS NULL OR length(area_tratada) <= 300);

COMMENT ON TABLE public.sessao_assinaturas IS 'Assinatura da paciente em cada sessão do pacote (controle de sessões do termo). Não se apaga nem se reescreve.';

CREATE INDEX IF NOT EXISTS idx_sessao_assinaturas_cliente
  ON public.sessao_assinaturas (org_id, client_id, assinado_em DESC);
-- Uma assinatura por sessão descontada do pacote.
CREATE UNIQUE INDEX IF NOT EXISTS uq_sessao_assinaturas_consumo
  ON public.sessao_assinaturas (consumo_id) WHERE consumo_id IS NOT NULL;

-- Quem colheu é sempre quem está logado, e a hora é a do banco.
CREATE OR REPLACE FUNCTION public.sessao_assinaturas_trava()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.registrado_por := coalesce(auth.uid(), NEW.registrado_por);
    NEW.assinado_em := now();
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Assinatura de sessão não pode ser alterada.';
END;
$$;

DROP TRIGGER IF EXISTS trg_sessao_assinaturas_trava ON public.sessao_assinaturas;
CREATE TRIGGER trg_sessao_assinaturas_trava
  BEFORE INSERT OR UPDATE ON public.sessao_assinaturas
  FOR EACH ROW EXECUTE FUNCTION public.sessao_assinaturas_trava();

ALTER TABLE public.sessao_assinaturas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org le sessao_assinaturas" ON public.sessao_assinaturas;
CREATE POLICY "org le sessao_assinaturas" ON public.sessao_assinaturas
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DROP POLICY IF EXISTS "org colhe sessao_assinaturas" ON public.sessao_assinaturas;
CREATE POLICY "org colhe sessao_assinaturas" ON public.sessao_assinaturas
  FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

-- Sem política de UPDATE nem de DELETE: assinatura não muda nem some pelo app.

DROP POLICY IF EXISTS "contador sem prontuario" ON public.sessao_assinaturas;
CREATE POLICY "contador sem prontuario" ON public.sessao_assinaturas AS RESTRICTIVE FOR ALL TO authenticated
  USING (NOT public.eh_contador_na_org(org_id)) WITH CHECK (NOT public.eh_contador_na_org(org_id));
