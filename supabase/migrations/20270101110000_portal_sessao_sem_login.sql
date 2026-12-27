-- Migration gerada a partir de supabase/supabase-portal-sessao-sem-login-colar.sql (entrou no projeto em 2026-12-27).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-27 (pelo MCP do Supabase, migration portal_sessao_sem_login).
-- ============================================================
-- Portal da paciente: ninguém cria sessão sem login (lote 167).
-- A regra antiga "client_session_insert_internal" (INSERT, WITH CHECK true) valia
-- para visitante. Os links do app saem pelo servidor (service role) ou por
-- funções SECURITY DEFINER e não dependem dela.
-- Não muda dados. Pode rodar de novo.
-- ============================================================

DROP POLICY IF EXISTS "client_session_insert_internal" ON public.client_sessions;
