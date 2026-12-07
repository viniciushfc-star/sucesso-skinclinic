-- Migration gerada a partir de supabase/supabase-cadastro-link-foto-visto-colar.sql (entrou no projeto em 2026-12-07).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: cole o script colar no SQL Editor e rode.
-- ============================================================
-- Link de cadastro: foto do rosto, cadastro "novo" e observações separadas.
--   1) cadastro_visto_em: fica vazio até alguém da clínica abrir a ficha que
--      chegou pelo link. Enquanto vazio, a lista mostra o selo "Novo".
--   2) Foto do rosto (opcional): a paciente envia pelo link, o servidor guarda
--      em client-photos/<clínica>/cadastro-link/ e a ficha nova já nasce com ela.
--      Ficha que já existe continua intocada.
--   3) "Como conheceu" passa a ir em linha própria nas observações.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS cadastro_visto_em timestamptz;

COMMENT ON COLUMN public.clients.cadastro_visto_em IS 'Primeira vez que alguém da clínica abriu a ficha que chegou pelo link de cadastro. Vazio = ninguém abriu ainda.';

CREATE OR REPLACE FUNCTION public.create_public_pre_cadastro(p_org_id uuid, p_dados jsonb)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_nome text;
  v_tel text;
  v_email text;
  v_nasc date;
  v_cpf text;
  v_cep text;
  v_uf text;
  v_como text;
  v_hoje int;
  v_existe uuid;
  v_foto text;
BEGIN
  IF p_org_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_org_id) THEN
    RAISE EXCEPTION 'Link inválido. Peça um novo link para a clínica.';
  END IF;
  IF coalesce((p_dados->>'aceite')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'Para enviar, aceite o uso dos seus dados pela clínica.';
  END IF;

  v_nome := left(regexp_replace(trim(coalesce(p_dados->>'nome', '')), '\s+', ' ', 'g'), 120);
  v_tel := regexp_replace(coalesce(p_dados->>'telefone', ''), '[^0-9]', '', 'g');
  IF length(v_nome) < 3 OR length(v_tel) < 10 OR length(v_tel) > 13 THEN
    RAISE EXCEPTION 'Informe nome e WhatsApp válidos.';
  END IF;

  v_email := nullif(lower(trim(coalesce(p_dados->>'email', ''))), '');
  IF v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'E-mail inválido.';
  END IF;

  BEGIN
    v_nasc := nullif(p_dados->>'nascimento', '')::date;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Data de nascimento inválida.';
  END;
  IF v_nasc IS NOT NULL AND (v_nasc < date '1900-01-01' OR v_nasc > current_date) THEN
    RAISE EXCEPTION 'Data de nascimento inválida.';
  END IF;

  v_cpf := nullif(regexp_replace(coalesce(p_dados->>'cpf', ''), '[^0-9]', '', 'g'), '');
  IF v_cpf IS NOT NULL AND length(v_cpf) <> 11 THEN
    RAISE EXCEPTION 'CPF inválido.';
  END IF;
  v_cep := nullif(regexp_replace(coalesce(p_dados->>'cep', ''), '[^0-9]', '', 'g'), '');
  IF v_cep IS NOT NULL AND length(v_cep) <> 8 THEN
    RAISE EXCEPTION 'CEP inválido.';
  END IF;
  v_uf := nullif(upper(left(trim(coalesce(p_dados->>'estado', '')), 2)), '');
  v_como := left(nullif(trim(coalesce(p_dados->>'como_conheceu', '')), ''), 40);

  SELECT count(*) INTO v_hoje
  FROM public.clients
  WHERE org_id = p_org_id AND cadastro_origem = 'link' AND created_at > now() - interval '1 day';
  IF v_hoje >= 100 THEN
    RAISE EXCEPTION 'Muitos cadastros hoje. Tente amanhã ou fale com a clínica.';
  END IF;

  -- Já é paciente (mesmo WhatsApp ou e-mail): não mexe na ficha e responde igual.
  SELECT c.id INTO v_existe
  FROM public.clients c
  WHERE c.org_id = p_org_id
    AND (
      regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') = v_tel
      OR (v_email IS NOT NULL AND lower(coalesce(c.email, '')) = v_email)
    )
  LIMIT 1;
  IF v_existe IS NOT NULL THEN
    -- Só marca a hora (no máximo 1 vez por dia por ficha). Nenhum dado da paciente muda.
    UPDATE public.clients
    SET cadastro_link_reenviado_em = now()
    WHERE id = v_existe
      AND (cadastro_link_reenviado_em IS NULL OR cadastro_link_reenviado_em < now() - interval '1 day');
    RETURN 'ok';
  END IF;

  -- Foto do rosto (opcional): só vale o código que o servidor devolveu e se o arquivo existe.
  v_foto := lower(coalesce(p_dados->>'foto_ref', ''));
  IF v_foto ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_foto := lower(p_org_id::text) || '/cadastro-link/' || v_foto || '.jpg';
    IF NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'client-photos' AND o.name = v_foto) THEN
      v_foto := NULL;
    END IF;
  ELSE
    v_foto := NULL;
  END IF;

  INSERT INTO public.clients (
    org_id, name, phone, email, birth_date, cpf, cep, endereco, complemento, cidade, estado,
    notes, state, consent_terms_accepted_at, consent_terms_version, cadastro_origem, avatar_url
  ) VALUES (
    p_org_id, v_nome, v_tel, v_email, v_nasc, v_cpf, v_cep,
    left(nullif(trim(coalesce(p_dados->>'endereco', '')), ''), 200),
    left(nullif(trim(coalesce(p_dados->>'complemento', '')), ''), 100),
    left(nullif(trim(coalesce(p_dados->>'cidade', '')), ''), 100),
    v_uf,
    'Cadastro feito pela paciente no link.'
      || coalesce(E'\nComo conheceu: ' || v_como, '')
      || coalesce(E'\nQueixa principal: ' || left(nullif(trim(p_dados->>'queixa'), ''), 300), '')
      || coalesce(E'\nResultado esperado: ' || left(nullif(trim(p_dados->>'resultado_esperado'), ''), 300), '')
      || coalesce(E'\nMúsicas preferidas: ' || left(nullif(trim(p_dados->>'musicas'), ''), 200), ''),
    'pre_cadastro', now(), left(coalesce(p_dados->>'termo_versao', 'cadastro-link-1'), 40), 'link', v_foto
  );
  RETURN 'ok';
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_pre_cadastro(uuid, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.create_public_pre_cadastro(uuid, jsonb) TO anon, authenticated;
