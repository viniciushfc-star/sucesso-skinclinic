-- Migration gerada a partir de supabase/supabase-profissional-dados-colar.sql
-- Conteúdo idêntico ao arquivo colar; não editar em separado.
-- Aplicado no banco em 2026-12-30 (pelo MCP do Supabase, migration profissional_dados).
-- ============================================================
-- Profissional que compra: RG, data de nascimento e horário de entrega no cadastro.
-- Os mesmos dados que a clínica já pedia por mensagem.
-- Depende de supabase-profissional-certificado-colar.sql. Não muda dados. Pode rodar de novo.
-- ============================================================
ALTER TABLE public.compradoras_profissionais ADD COLUMN IF NOT EXISTS rg text;
ALTER TABLE public.compradoras_profissionais ADD COLUMN IF NOT EXISTS data_nascimento date;
ALTER TABLE public.compradoras_profissionais ADD COLUMN IF NOT EXISTS horario_entrega text;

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
         rg = p_dados->>'rg', data_nascimento = (p_dados->>'data_nascimento')::date,
         horario_entrega = p_dados->>'horario_entrega',
         declarou_em = now(), updated_at = now()
   WHERE id = v_comp.id;
  INSERT INTO public.compradora_documentos (org_id, compradora_id, caminho, nome_arquivo)
  VALUES (v_comp.org_id, v_comp.id, p_caminho, p_nome_arquivo);
END;
$$;
REVOKE ALL ON FUNCTION public.pedprof_autocadastro(text, text, text, text, timestamptz, jsonb, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pedprof_autocadastro(text, text, text, text, timestamptz, jsonb, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
