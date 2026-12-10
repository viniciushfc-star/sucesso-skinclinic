-- Migration gerada a partir de supabase/supabase-robo-atendimento-colar.sql (entrou no projeto em 2026-12-10).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- Robô de atendimento no WhatsApp (aprende com a atendente).
--   robo_config          liga/desliga, voz da clínica (revisada), limite do mês
--   whatsapp_conversas   uma conversa por telefone e clínica (quem está atendendo)
--   whatsapp_mensagens   mensagens recebidas e enviadas (paciente, robô, atendente)
--   robo_exemplos        pares pergunta/resposta da atendente, ANONIMIZADOS,
--                        que só entram no robô depois de aprovados pela clínica
-- A equipe da clínica lê; quem grava é o servidor (service role).
-- Mensagens com mais de 180 dias são apagadas pela função robo_limpar_antigas().
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.robo_config (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  ativo boolean NOT NULL DEFAULT false,
  horario text NOT NULL DEFAULT '24h',
  aprender boolean NOT NULL DEFAULT true,
  voz_clinica text,
  voz_aprovada boolean NOT NULL DEFAULT false,
  voz_atualizada_em timestamptz,
  info_extra text,
  limite_mensal integer NOT NULL DEFAULT 500,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.whatsapp_conversas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  telefone text NOT NULL,
  nome_contato text,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  estado text NOT NULL DEFAULT 'robo',
  humano_ate timestamptz,
  precisa_humano boolean NOT NULL DEFAULT false,
  motivo_humano text,
  sem_aprendizado boolean NOT NULL DEFAULT false,
  robo_apresentado boolean NOT NULL DEFAULT false,
  ultima_msg_em timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_conversas_org_tel ON public.whatsapp_conversas (org_id, telefone);
CREATE INDEX IF NOT EXISTS idx_whatsapp_conversas_recentes ON public.whatsapp_conversas (org_id, ultima_msg_em DESC);

CREATE TABLE IF NOT EXISTS public.whatsapp_mensagens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  conversa_id uuid NOT NULL REFERENCES public.whatsapp_conversas(id) ON DELETE CASCADE,
  direcao text NOT NULL,
  autor text NOT NULL,
  texto text,
  meta_id text,
  enviado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_mensagens_meta ON public.whatsapp_mensagens (meta_id) WHERE meta_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_whatsapp_mensagens_conversa ON public.whatsapp_mensagens (conversa_id, created_at);
CREATE INDEX IF NOT EXISTS idx_whatsapp_mensagens_uso ON public.whatsapp_mensagens (org_id, autor, created_at);

CREATE TABLE IF NOT EXISTS public.robo_exemplos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  pergunta text NOT NULL,
  resposta text NOT NULL,
  origem text NOT NULL DEFAULT 'aprendido',
  status text NOT NULL DEFAULT 'pendente',
  assinatura text,
  revisado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revisado_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_robo_exemplos_assinatura ON public.robo_exemplos (org_id, assinatura) WHERE assinatura IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_robo_exemplos_status ON public.robo_exemplos (org_id, status);

ALTER TABLE public.robo_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_conversas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_mensagens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.robo_exemplos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org members robo_config select" ON public.robo_config;
CREATE POLICY "org members robo_config select" ON public.robo_config
  FOR SELECT USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS "org members whatsapp_conversas select" ON public.whatsapp_conversas;
CREATE POLICY "org members whatsapp_conversas select" ON public.whatsapp_conversas
  FOR SELECT USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS "org members whatsapp_mensagens select" ON public.whatsapp_mensagens;
CREATE POLICY "org members whatsapp_mensagens select" ON public.whatsapp_mensagens
  FOR SELECT USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS "org members robo_exemplos select" ON public.robo_exemplos;
CREATE POLICY "org members robo_exemplos select" ON public.robo_exemplos
  FOR SELECT USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

REVOKE INSERT, UPDATE, DELETE ON public.robo_config, public.whatsapp_conversas, public.whatsapp_mensagens, public.robo_exemplos FROM anon, authenticated;

-- Guarda só o necessário: mensagens com mais de 180 dias saem (os exemplos aprovados, já anonimizados, ficam).
CREATE OR REPLACE FUNCTION public.robo_limpar_antigas()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v integer;
BEGIN
  DELETE FROM public.whatsapp_mensagens WHERE created_at < now() - interval '180 days';
  GET DIAGNOSTICS v = ROW_COUNT;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public.robo_limpar_antigas() FROM anon, authenticated;
