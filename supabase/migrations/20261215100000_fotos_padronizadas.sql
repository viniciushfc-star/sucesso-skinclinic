-- Migration gerada a partir de supabase/supabase-fotos-padronizadas-colar.sql (entrou no projeto em 2026-12-12).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o colar no SQL Editor.
-- ============================================================
-- Fotos padronizadas e autorização de uso da imagem.
--   client_evolution_photos.angulo  ângulo da foto (frente, 45_direita, perfil_esquerdo…),
--                                   para repetir o mesmo enquadramento e montar o par certo.
--   consentimentos_imagem           autorização de uso da imagem, SEPARADA do prontuário (LGPD).
--                                   Cada linha é um registro: quem autorizou o quê e quando.
--                                   Nada é apagado nem alterado; revogar é um registro novo.
--     nivel: prontuario        só no prontuário (padrão de quem nunca autorizou)
--            interno           uso interno e educativo (aula, caso clínico, sem divulgar)
--            publicar_rosto    divulgação com o rosto
--            publicar_sem_rosto divulgação sem o rosto ou com os olhos cobertos
--   Portal: a paciente vê o histórico, autoriza com assinatura ou revoga (funções *_by_token).
-- Antes e depois em divulgação: caráter educativo, sem promessa de resultado e sem filtro
-- (Resolução CFM 2.336/2023). O app não aplica filtro nem retoque.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.client_evolution_photos ADD COLUMN IF NOT EXISTS angulo text;
COMMENT ON COLUMN public.client_evolution_photos.angulo IS 'Ângulo padronizado da foto (frente, 45_direita, 45_esquerda, perfil_direito, perfil_esquerdo, corpo_*). Vazio = foto antiga sem ângulo.';

CREATE TABLE IF NOT EXISTS public.consentimentos_imagem (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  nivel text NOT NULL,
  acao text NOT NULL DEFAULT 'autorizou',
  origem text NOT NULL DEFAULT 'clinica',
  texto_versao text,
  texto_hash text,
  assinado_nome text,
  assinatura_img text,
  registrado_por uuid,
  registrado_por_nome text,
  ip text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.consentimentos_imagem DROP CONSTRAINT IF EXISTS consentimentos_imagem_nivel_check;
ALTER TABLE public.consentimentos_imagem ADD CONSTRAINT consentimentos_imagem_nivel_check
  CHECK (nivel IN ('prontuario', 'interno', 'publicar_rosto', 'publicar_sem_rosto'));
ALTER TABLE public.consentimentos_imagem DROP CONSTRAINT IF EXISTS consentimentos_imagem_acao_check;
ALTER TABLE public.consentimentos_imagem ADD CONSTRAINT consentimentos_imagem_acao_check
  CHECK (acao IN ('autorizou', 'revogou'));
ALTER TABLE public.consentimentos_imagem DROP CONSTRAINT IF EXISTS consentimentos_imagem_origem_check;
ALTER TABLE public.consentimentos_imagem ADD CONSTRAINT consentimentos_imagem_origem_check
  CHECK (origem IN ('clinica', 'portal'));

COMMENT ON TABLE public.consentimentos_imagem IS 'Autorização de uso da imagem (separada do prontuário). Histórico: só insere, nunca altera.';
COMMENT ON COLUMN public.consentimentos_imagem.acao IS 'autorizou = passou a valer este nível; revogou = voltou para só prontuário.';

CREATE INDEX IF NOT EXISTS idx_consentimentos_imagem_cliente
  ON public.consentimentos_imagem (org_id, client_id, created_at DESC);

ALTER TABLE public.consentimentos_imagem ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org le consentimentos_imagem" ON public.consentimentos_imagem;
CREATE POLICY "org le consentimentos_imagem" ON public.consentimentos_imagem
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

-- A equipe registra (autorização colhida na clínica). Sem política de UPDATE/DELETE: o histórico não muda.
DROP POLICY IF EXISTS "org registra consentimentos_imagem" ON public.consentimentos_imagem;
CREATE POLICY "org registra consentimentos_imagem" ON public.consentimentos_imagem
  FOR INSERT TO authenticated
  WITH CHECK (
    org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid())
    AND origem = 'clinica'
    AND registrado_por = auth.uid()
  );

-- Portal: histórico da paciente (pelo token do link)
DROP FUNCTION IF EXISTS public.list_consentimento_imagem_by_token(text);
CREATE FUNCTION public.list_consentimento_imagem_by_token(p_token text)
RETURNS TABLE (id uuid, nivel text, acao text, origem text, assinado_nome text,
               registrado_por_nome text, created_at timestamptz, clinica text)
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
  SELECT c.id::uuid, c.nivel::text, c.acao::text, c.origem::text, c.assinado_nome::text,
         c.registrado_por_nome::text, c.created_at::timestamptz, o.name::text
  FROM public.consentimentos_imagem c
  LEFT JOIN public.organizations o ON o.id = c.org_id
  WHERE c.client_id = v_client_id AND c.org_id = v_org_id
  ORDER BY c.created_at DESC
  LIMIT 50;
END;
$func$;

-- Portal: autorizar (com nome e assinatura) ou revogar
DROP FUNCTION IF EXISTS public.set_consentimento_imagem_by_token(text, text, text, text, text, text, text);
CREATE FUNCTION public.set_consentimento_imagem_by_token(
  p_token text,
  p_nivel text,
  p_nome text,
  p_assinatura text,
  p_texto_versao text,
  p_texto_hash text,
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
  v_ip text;
  v_acao text;
  v_id uuid;
  v_quando timestamptz := now();
BEGIN
  SELECT s.client_id, s.org_id INTO v_client_id, v_org_id
  FROM public.get_client_session_by_token(p_token) AS s
  LIMIT 1;
  IF v_client_id IS NULL OR v_org_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inválida ou expirada';
  END IF;
  IF p_nivel IS NULL OR p_nivel NOT IN ('prontuario', 'interno', 'publicar_rosto', 'publicar_sem_rosto') THEN
    RAISE EXCEPTION 'Escolha uma opção de uso da imagem.';
  END IF;
  IF p_nome IS NULL OR length(trim(p_nome)) < 5 OR position(' ' IN trim(p_nome)) = 0 THEN
    RAISE EXCEPTION 'Informe seu nome completo, como no documento.';
  END IF;
  v_acao := CASE WHEN p_nivel = 'prontuario' THEN 'revogou' ELSE 'autorizou' END;
  -- Para autorizar uso além do prontuário, a assinatura é obrigatória. Para revogar, basta o nome.
  IF v_acao = 'autorizou' THEN
    IF p_assinatura IS NULL OR p_assinatura NOT LIKE 'data:image/png;base64,%' OR length(p_assinatura) < 200 THEN
      RAISE EXCEPTION 'Desenhe sua assinatura no quadro.';
    END IF;
  END IF;
  IF p_assinatura IS NOT NULL AND length(p_assinatura) > 400000 THEN
    RAISE EXCEPTION 'A imagem da assinatura ficou grande demais. Limpe e assine de novo.';
  END IF;

  BEGIN
    v_ip := split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1);
  EXCEPTION WHEN others THEN
    v_ip := NULL;
  END;

  INSERT INTO public.consentimentos_imagem
    (org_id, client_id, nivel, acao, origem, texto_versao, texto_hash, assinado_nome, assinatura_img, ip, user_agent, created_at)
  VALUES
    (v_org_id, v_client_id, p_nivel, v_acao, 'portal', left(p_texto_versao, 40), left(lower(p_texto_hash), 80),
     trim(p_nome), CASE WHEN v_acao = 'autorizou' THEN p_assinatura ELSE NULL END,
     nullif(trim(v_ip), ''), left(coalesce(p_user_agent, ''), 400), v_quando)
  RETURNING id INTO v_id;

  BEGIN
    INSERT INTO public.audit_logs (org_id, user_id, user_email, role_technical, action, table_name, record_id, metadata)
    VALUES (v_org_id, NULL, NULL, 'client', 'cliente.consentimento_imagem', 'consentimentos_imagem', v_id,
            jsonb_build_object('client_id', v_client_id, 'nivel', p_nivel, 'acao', v_acao));
  EXCEPTION WHEN others THEN
    NULL; -- auditoria não pode impedir o registro já validado
  END;

  RETURN jsonb_build_object('id', v_id, 'nivel', p_nivel, 'acao', v_acao, 'created_at', v_quando);
END;
$func$;

REVOKE ALL ON FUNCTION public.list_consentimento_imagem_by_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_consentimento_imagem_by_token(text, text, text, text, text, text, text) FROM PUBLIC;
-- O portal chama direto do navegador (anon) com o token do link; cada função valida o token.
GRANT EXECUTE ON FUNCTION public.list_consentimento_imagem_by_token(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_consentimento_imagem_by_token(text, text, text, text, text, text, text) TO anon, authenticated, service_role;
