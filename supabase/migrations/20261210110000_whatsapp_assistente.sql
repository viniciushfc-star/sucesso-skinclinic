-- Migration gerada a partir de supabase/supabase-whatsapp-assistente-colar.sql (entrou no projeto em 2026-12-10).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- WhatsApp da clínica: assistente de conexão e cadastro embutido da Meta.
--   whatsapp_conexoes.origem              "manual" (colou a chave) ou "embutido" (botão da Meta)
--   whatsapp_conexoes.pin_cifrado         PIN de duas etapas criado no cadastro embutido (cifrado)
--   whatsapp_conexoes.inscrito_mensagens  o app recebe as mensagens das pacientes (robô)
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.whatsapp_conexoes ADD COLUMN IF NOT EXISTS origem text;
ALTER TABLE public.whatsapp_conexoes ADD COLUMN IF NOT EXISTS pin_cifrado text;
ALTER TABLE public.whatsapp_conexoes ADD COLUMN IF NOT EXISTS inscrito_mensagens boolean NOT NULL DEFAULT false;

-- O aviso da Meta chega pelo ID do número: acha a clínica rápido.
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_conexoes_phone
  ON public.whatsapp_conexoes (phone_number_id);
