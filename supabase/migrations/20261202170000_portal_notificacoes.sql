-- Migration gerada a partir de supabase/supabase-portal-notificacoes-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- Notificações do portal da paciente (Web Push, de graça).
--   portal_push_inscricoes  o aparelho da paciente que aceitou receber avisos.
--   Só o servidor lê e grava (RLS sem política): o endereço do aparelho não
--   aparece para a clínica nem para outra paciente.
--   agenda.reminder_push_at  marca quando o lembrete foi pelo celular.
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.portal_push_inscricoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  aparelho text,
  falhas integer NOT NULL DEFAULT 0,
  ultimo_envio_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_portal_push_cliente ON public.portal_push_inscricoes (org_id, client_id);

ALTER TABLE public.portal_push_inscricoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.portal_push_inscricoes FROM anon, authenticated;

ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS reminder_push_at timestamptz;
