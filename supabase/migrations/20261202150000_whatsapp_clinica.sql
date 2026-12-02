-- Migration gerada a partir de supabase/supabase-whatsapp-clinica-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- WhatsApp oficial com o número de cada clínica (lembrete automático).
--   whatsapp_conexoes   um número por clínica. A chave de acesso fica cifrada
--                       e esta tabela NÃO é lida pelo navegador: só o servidor
--                       (service role) lê e grava. A tela vê o status pela API.
--   agenda.reminder_dia_sent_at   marca o lembrete do próprio dia
--                       (o da véspera continua em reminder_sent_at).
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.whatsapp_conexoes (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  phone_number_id text NOT NULL,
  waba_id text,
  token_cifrado text NOT NULL,
  display_phone text,
  verified_name text,
  ativo boolean NOT NULL DEFAULT true,
  limite_mensal integer NOT NULL DEFAULT 300,
  modelos_status jsonb NOT NULL DEFAULT '{}'::jsonb,
  conectado_por uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Sem nenhuma política: com RLS ligado, ninguém do navegador lê nem grava.
ALTER TABLE public.whatsapp_conexoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_conexoes FROM anon, authenticated;

ALTER TABLE public.agenda ADD COLUMN IF NOT EXISTS reminder_dia_sent_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_whatsapp_logs_org_mes ON public.whatsapp_logs (org_id, created_at);
