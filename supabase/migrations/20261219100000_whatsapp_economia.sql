-- Migration gerada a partir de supabase/supabase-whatsapp-economia-colar.sql (entrou no projeto em 2026-12-13).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-13 (rodado no SQL Editor).
-- ============================================================
-- Economia no WhatsApp oficial: portal primeiro e janela de 24 horas.
--   whatsapp_conversas.ultima_msg_paciente_em  quando a paciente escreveu por último
--                                              (até 24h depois, a resposta da clínica não é cobrada pela Meta)
--   envios_canal                               cada aviso que saiu: por onde e se foi grátis ou pago
--                                              (base do cartão "Economia no WhatsApp")
--   campanhas.so_portal                        campanha só pelo portal (custo zero)
--   procedures.preparo                         orientações de preparo, que vão junto no lembrete
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.whatsapp_conversas ADD COLUMN IF NOT EXISTS ultima_msg_paciente_em timestamptz;
COMMENT ON COLUMN public.whatsapp_conversas.ultima_msg_paciente_em IS 'Última mensagem que a paciente mandou. Até 24h depois a clínica responde de graça (texto normal, sem modelo).';

CREATE TABLE IF NOT EXISTS public.envios_canal (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  agenda_id uuid,
  tipo text NOT NULL,
  canal text NOT NULL,
  gratis boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.envios_canal IS 'Cada aviso enviado à paciente: tipo (lembrete, pesquisa, campanha), canal (portal, whatsapp_janela, whatsapp_modelo) e se foi grátis.';
CREATE INDEX IF NOT EXISTS idx_envios_canal_org_mes ON public.envios_canal (org_id, created_at DESC);

ALTER TABLE public.envios_canal ENABLE ROW LEVEL SECURITY;
-- Só o servidor lê e grava (RLS sem política), como os aparelhos do portal.
REVOKE ALL ON public.envios_canal FROM anon, authenticated;

ALTER TABLE public.campanhas ADD COLUMN IF NOT EXISTS so_portal boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.campanhas.so_portal IS 'Só pelo aviso do portal: quem não tem o portal fica de fora (custo zero).';

ALTER TABLE public.procedures ADD COLUMN IF NOT EXISTS preparo text;
COMMENT ON COLUMN public.procedures.preparo IS 'Orientações de preparo para a paciente. Vão junto com o lembrete do horário.';
