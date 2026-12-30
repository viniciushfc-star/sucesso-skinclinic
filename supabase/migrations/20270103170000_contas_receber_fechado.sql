-- Migration gerada a partir de supabase/supabase-contas-receber-fechado-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration contas_receber_fechado).
-- ============================================================
-- Contas a receber fechadas (lote 174): a mesma regra do financeiro.
--   Lê: administradora, gestor, contador e quem recebeu financeiro:view ou financeiro:manage na Equipe.
--   Cria, dá baixa e cancela: administradora, gestor e quem recebeu financeiro:manage.
--   Apagar continua só com a administradora. O servidor (pedidos, notas) não muda.
-- Não muda dados. Depende de supabase-financeiro-fechado-colar.sql. Pode rodar de novo.
-- ============================================================
ALTER TABLE public.contas_a_receber ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "membros leem contas_a_receber" ON public.contas_a_receber;
DROP POLICY IF EXISTS "membros criam contas_a_receber" ON public.contas_a_receber;
DROP POLICY IF EXISTS "membros atualizam contas_a_receber" ON public.contas_a_receber;

DROP POLICY IF EXISTS "receber le quem pode" ON public.contas_a_receber;
CREATE POLICY "receber le quem pode" ON public.contas_a_receber
  FOR SELECT TO authenticated USING (public.pode_no_financeiro(org_id, false));
DROP POLICY IF EXISTS "receber cria quem pode" ON public.contas_a_receber;
CREATE POLICY "receber cria quem pode" ON public.contas_a_receber
  FOR INSERT TO authenticated WITH CHECK (public.pode_no_financeiro(org_id, true));
DROP POLICY IF EXISTS "receber altera quem pode" ON public.contas_a_receber;
CREATE POLICY "receber altera quem pode" ON public.contas_a_receber
  FOR UPDATE TO authenticated
  USING (public.pode_no_financeiro(org_id, true)) WITH CHECK (public.pode_no_financeiro(org_id, true));
