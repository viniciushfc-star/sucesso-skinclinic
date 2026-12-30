-- Migration gerada a partir de supabase/supabase-historico-fichas-gravar-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration historico_fichas_gravar).
-- ============================================================
-- Histórico das fichas gravado sozinho (lote 175): o banco anota cada ficha criada, alterada ou apagada,
--   com quem fez, quando e o que estava escrito antes (só os campos que mudaram).
--   Pessoa vazia = ficha enviada pela paciente no portal ou pelo servidor.
-- Guarda cópia de dados de saúde, com o mesmo acesso das fichas. Depende de supabase-historico-fichas-trava-colar.sql.
-- Não muda dados. Pode rodar de novo.
-- ============================================================
CREATE OR REPLACE FUNCTION public.anotar_historico_ficha()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_antes jsonb;
  v_org uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.org_id ELSE OLD.org_id END;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(a.key, a.value) INTO v_antes
    FROM jsonb_each(to_jsonb(OLD)) a
    WHERE a.value IS DISTINCT FROM to_jsonb(NEW) -> a.key;
    IF v_antes IS NULL THEN RETURN NULL; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    v_antes := to_jsonb(OLD);
  END IF;
  -- Clínica inteira sendo apagada: não há onde guardar.
  IF EXISTS (SELECT 1 FROM public.organizations WHERE id = v_org) THEN
    INSERT INTO public.anamnesis_audit_log (org_id, registro_id, action, author_id, payload)
    VALUES (
      v_org,
      CASE WHEN TG_OP = 'INSERT' THEN NEW.id ELSE OLD.id END,
      CASE TG_OP WHEN 'INSERT' THEN 'criada' WHEN 'UPDATE' THEN 'alterada' ELSE 'apagada' END,
      auth.uid(),
      CASE WHEN v_antes IS NULL THEN NULL ELSE jsonb_build_object('antes', v_antes) END
    );
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.anotar_historico_ficha() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_historico_ficha ON public.anamnesis_registros;
CREATE TRIGGER trg_historico_ficha
  AFTER INSERT OR UPDATE OR DELETE ON public.anamnesis_registros
  FOR EACH ROW EXECUTE FUNCTION public.anotar_historico_ficha();
