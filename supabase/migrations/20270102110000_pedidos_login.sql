-- Migration gerada a partir de supabase/supabase-pedidos-login-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration pedidos_login).
-- ============================================================
-- Pedidos de profissionais: login próprio da compradora (lote 170).
--   O link passa a ser só de primeiro acesso: vale poucos dias e uma vez. Com ele a
--   profissional cria a senha e depois entra pelo app, sem prazo para acabar.
--   1) Senha (só o hash) por cadastro: cada clínica continua separada.
--   2) Aparelhos conectados (só o hash do código).
--   3) acessos_desde: link novo ou bloqueio desconecta todos os aparelhos na hora.
-- Acesso: ninguém lê nem grava direto; tudo passa pelo servidor.
-- Depende de supabase-pedidos-profissionais-colar.sql. Não muda dados. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.compradoras_profissionais ADD COLUMN IF NOT EXISTS acessos_desde timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.compradora_logins (
  compradora_id uuid PRIMARY KEY REFERENCES public.compradoras_profissionais(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  email_norm text NOT NULL CHECK (email_norm = lower(btrim(email_norm)) AND email_norm LIKE '%@%'),
  senha_hash text NOT NULL CHECK (senha_hash LIKE 'scrypt$%'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_compradora_logins_org_email UNIQUE (org_id, email_norm)
);
CREATE INDEX IF NOT EXISTS idx_compradora_logins_email ON public.compradora_logins (email_norm);

-- contas = cadastros (de uma ou mais clínicas) em que a senha digitada conferiu neste aparelho.
CREATE TABLE IF NOT EXISTS public.compradora_sessoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  compradora_id uuid NOT NULL REFERENCES public.compradoras_profissionais(id) ON DELETE CASCADE,
  contas uuid[] NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_compradora_sessoes_comp ON public.compradora_sessoes (compradora_id);

ALTER TABLE public.compradora_logins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compradora_sessoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.compradora_logins, public.compradora_sessoes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compradora_logins, public.compradora_sessoes TO service_role;

-- Gasta o link, grava a senha e conecta o aparelho, tudo ou nada.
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
  IF v_comp.id IS NULL OR v_comp.status <> 'aprovada' THEN RAISE EXCEPTION 'pedprof:nao_autorizada'; END IF;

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

NOTIFY pgrst, 'reload schema';
