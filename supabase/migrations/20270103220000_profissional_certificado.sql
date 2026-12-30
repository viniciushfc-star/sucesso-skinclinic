-- Migration gerada a partir de supabase/supabase-profissional-certificado-colar.sql
-- Conteúdo idêntico ao arquivo colar; não editar em separado.
-- Aplicado no banco em 2026-12-30 (pelo MCP do Supabase, migration profissional_certificado).
-- ============================================================
-- Profissional que compra: cadastro feito por ela mesma e certificado (lote 180).
--   1) O link também serve para quem ainda não foi aprovada: ela preenche os dados, manda o
--      certificado e cria a senha. Continua sem ver produtos até a clínica aprovar.
--   2) Certificados ficam em lugar fechado: só o servidor lê e grava.
-- Depende de supabase-pedidos-login-colar.sql. Não muda dados. Pode rodar de novo.
-- ============================================================
ALTER TABLE public.compradoras_profissionais ADD COLUMN IF NOT EXISTS declarou_em timestamptz;

CREATE TABLE IF NOT EXISTS public.compradora_documentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  compradora_id uuid NOT NULL REFERENCES public.compradoras_profissionais(id) ON DELETE CASCADE,
  caminho text NOT NULL UNIQUE,
  nome_arquivo text,
  situacao text NOT NULL DEFAULT 'enviado' CHECK (situacao IN ('enviado', 'aceito', 'recusado')),
  motivo text,
  avaliado_por uuid,
  avaliado_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_compradora_documentos_comp ON public.compradora_documentos (org_id, compradora_id);
ALTER TABLE public.compradora_documentos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.compradora_documentos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compradora_documentos TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('profissionais-docs', 'profissionais-docs', false, 3145728, ARRAY['image/jpeg', 'application/pdf'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 3145728, allowed_mime_types = ARRAY['image/jpeg', 'application/pdf'];

-- Igual à versão anterior, mas aceita também quem ainda espera aprovação. Bloqueada continua fora.
CREATE OR REPLACE FUNCTION public.pedprof_primeiro_acesso(
  p_token_hash text, p_email text, p_senha_hash text, p_sessao_hash text, p_expira timestamptz)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_link public.compradora_links;
  v_comp public.compradoras_profissionais;
BEGIN
  UPDATE public.compradora_links SET revoked_at = now(), last_used_at = now()
   WHERE token_hash = p_token_hash AND revoked_at IS NULL AND expires_at > now()
  RETURNING * INTO v_link;
  IF v_link.id IS NULL THEN RAISE EXCEPTION 'pedprof:link_invalido'; END IF;
  SELECT * INTO v_comp FROM public.compradoras_profissionais
   WHERE id = v_link.compradora_id AND org_id = v_link.org_id FOR UPDATE;
  IF v_comp.id IS NULL OR v_comp.status = 'bloqueada' THEN RAISE EXCEPTION 'pedprof:nao_autorizada'; END IF;

  UPDATE public.compradoras_profissionais
     SET acessos_desde = now(), email = coalesce(nullif(btrim(email), ''), p_email), updated_at = now()
   WHERE id = v_comp.id;
  BEGIN
    INSERT INTO public.compradora_logins (compradora_id, org_id, email_norm, senha_hash)
    VALUES (v_comp.id, v_comp.org_id, p_email, p_senha_hash)
    ON CONFLICT (compradora_id) DO UPDATE
      SET email_norm = excluded.email_norm, senha_hash = excluded.senha_hash, updated_at = now();
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'pedprof:email_em_uso';
  END;
  INSERT INTO public.compradora_sessoes (org_id, compradora_id, contas, token_hash, expires_at)
  VALUES (v_comp.org_id, v_comp.id, ARRAY[v_comp.id], p_sessao_hash, p_expira);
END;
$$;
REVOKE ALL ON FUNCTION public.pedprof_primeiro_acesso(text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pedprof_primeiro_acesso(text, text, text, text, timestamptz) TO service_role;

-- Cadastro preenchido por ela: dados, certificado, senha e aparelho, tudo ou nada.
CREATE OR REPLACE FUNCTION public.pedprof_autocadastro(
  p_token_hash text, p_email text, p_senha_hash text, p_sessao_hash text, p_expira timestamptz,
  p_dados jsonb, p_caminho text, p_nome_arquivo text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_comp public.compradoras_profissionais;
BEGIN
  SELECT c.* INTO v_comp FROM public.compradora_links l
    JOIN public.compradoras_profissionais c ON c.id = l.compradora_id AND c.org_id = l.org_id
   WHERE l.token_hash = p_token_hash;
  PERFORM public.pedprof_primeiro_acesso(p_token_hash, p_email, p_senha_hash, p_sessao_hash, p_expira);
  -- O arquivo tem de estar na pasta deste cadastro.
  IF v_comp.status <> 'pendente' OR p_caminho NOT LIKE v_comp.org_id || '/' || v_comp.id || '/%' THEN
    RAISE EXCEPTION 'pedprof:link_invalido';
  END IF;
  UPDATE public.compradoras_profissionais
     SET nome = p_dados->>'nome', email = p_email, telefone = p_dados->>'telefone', documento = p_dados->>'documento',
         registro_profissional = p_dados->>'registro_profissional', endereco = p_dados->>'endereco',
         declarou_em = now(), updated_at = now()
   WHERE id = v_comp.id;
  INSERT INTO public.compradora_documentos (org_id, compradora_id, caminho, nome_arquivo)
  VALUES (v_comp.org_id, v_comp.id, p_caminho, p_nome_arquivo);
END;
$$;
REVOKE ALL ON FUNCTION public.pedprof_autocadastro(text, text, text, text, timestamptz, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pedprof_autocadastro(text, text, text, text, timestamptz, jsonb, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
