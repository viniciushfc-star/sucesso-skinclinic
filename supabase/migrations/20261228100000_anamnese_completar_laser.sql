-- Migration gerada a partir de supabase/supabase-anamnese-completar-laser-colar.sql (entrou no projeto em 2026-12-19).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-19 (pelo MCP do Supabase, migration anamnese_completar_laser).
-- ============================================================
-- Anamnese: terminar a ficha depois + ficha de depilação a laser (lote 160).
-- 1) agenda_config.anamnese_prazo_horas: prazo da clínica para completar ou corrigir
--    uma ficha salva (padrão 72 h = 3 dias). Completar não sobrescreve: o app grava
--    uma versão nova ligada à anterior, com quem mudou, quando e o quê.
-- 2) submit_anamnese_by_token aceita a área depilacao_laser (ficha pelo portal).
--    Mesmos limites de antes (20 por dia por paciente, ficha até 200 KB).
-- Pode rodar de novo.
-- ============================================================

-- 1) Prazo para completar a ficha
ALTER TABLE IF EXISTS public.agenda_config
  ADD COLUMN IF NOT EXISTS anamnese_prazo_horas integer NOT NULL DEFAULT 72;

DO $$
BEGIN
  IF to_regclass('public.agenda_config') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'agenda_config_anamnese_prazo_horas_chk'
  ) THEN
    ALTER TABLE public.agenda_config
      ADD CONSTRAINT agenda_config_anamnese_prazo_horas_chk CHECK (anamnese_prazo_horas BETWEEN 1 AND 720);
  END IF;
END $$;

COMMENT ON COLUMN public.agenda_config.anamnese_prazo_horas IS 'Horas, depois de salvar, em que a ficha de anamnese ainda pode ser completada ou corrigida (vira versão nova).';

-- 2) Portal: ficha de depilação a laser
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
  IF v_slug NOT IN ('capilar', 'rosto_pele', 'corporal', 'depilacao_laser') THEN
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
        WHEN 'depilacao_laser' THEN 'Depilação a laser'
        ELSE 'Rosto — Pele'
      END,
      v_slug,
      CASE v_slug WHEN 'capilar' THEN 1 WHEN 'rosto_pele' THEN 2 WHEN 'depilacao_laser' THEN 5 ELSE 4 END,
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
