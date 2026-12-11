-- Migration gerada a partir de supabase/supabase-transcricao-consulta-colar.sql (entrou no projeto em 2026-12-10).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda não aplicado no banco: rode o colar no SQL Editor.
-- ============================================================
-- Transcrição da consulta por IA.
--   consulta_transcricoes  uma linha por gravação pedida:
--     consentimento da paciente (aceito ou recusado, quando e quem gravou),
--     transcrição, rascunho da IA e o texto que a profissional aprovou.
-- O áudio NÃO é guardado: o servidor apaga depois de transcrever (LGPD).
-- Nada entra no prontuário sem a aprovação da profissional (CFM 2.454/2026).
-- A equipe só lê; quem grava é o servidor. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.consulta_transcricoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  agenda_id uuid,
  status text NOT NULL DEFAULT 'consentida',
  consentimento text NOT NULL,
  consentimento_em timestamptz NOT NULL DEFAULT now(),
  consentimento_versao text,
  gravado_por uuid,
  gravado_por_nome text,
  idioma text,
  duracao_seg int,
  transcricao text,
  rascunho jsonb,
  texto_aprovado text,
  aprovado_por uuid,
  aprovado_por_nome text,
  aprovado_em timestamptz,
  client_event_id uuid,
  audio_guardado boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.consulta_transcricoes DROP CONSTRAINT IF EXISTS consulta_transcricoes_status_check;
ALTER TABLE public.consulta_transcricoes ADD CONSTRAINT consulta_transcricoes_status_check
  CHECK (status IN ('consentida', 'recusada', 'transcrita', 'aprovada', 'descartada'));
ALTER TABLE public.consulta_transcricoes DROP CONSTRAINT IF EXISTS consulta_transcricoes_consentimento_check;
ALTER TABLE public.consulta_transcricoes ADD CONSTRAINT consulta_transcricoes_consentimento_check
  CHECK (consentimento IN ('aceito', 'recusado'));

COMMENT ON TABLE public.consulta_transcricoes IS 'Gravação da consulta por IA: consentimento, transcrição e evolução aprovada. Áudio nunca guardado.';
COMMENT ON COLUMN public.consulta_transcricoes.status IS 'consentida | recusada (paciente não quis IA) | transcrita (rascunho esperando revisão) | aprovada (foi para o prontuário) | descartada';
COMMENT ON COLUMN public.consulta_transcricoes.audio_guardado IS 'Sempre false: o áudio é apagado depois da transcrição.';

CREATE INDEX IF NOT EXISTS idx_consulta_transcricoes_cliente
  ON public.consulta_transcricoes (org_id, client_id, created_at DESC);

ALTER TABLE public.consulta_transcricoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "org le consulta_transcricoes" ON public.consulta_transcricoes;
CREATE POLICY "org le consulta_transcricoes" ON public.consulta_transcricoes
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

-- Tempo máximo de gravação escolhido pela clínica (minutos; vazio = 20).
ALTER TABLE public.organizations ADD COLUMN IF NOT EXISTS gravacao_minutos_max int;
COMMENT ON COLUMN public.organizations.gravacao_minutos_max IS 'Tempo máximo de gravação da consulta (1 a 30 min). Vazio = 20.';
