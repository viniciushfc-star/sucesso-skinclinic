-- Migration gerada a partir de supabase/supabase-aluguel-equipamento-colar.sql (entrou no projeto em 2026-12-13).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-14 (rodado no SQL Editor).
-- ============================================================
-- Aluguel de equipamento por dia nos procedimentos (achado do tour no navegador).
--   O app já lê e grava estas colunas (utils/aluguel-dia.js, Procedimentos);
--   sem elas cada tela dava erro 400 ao listar procedimentos.
--   procedures.aluguel_equipamento_dia   valor do aluguel da diária (R$)
--   procedures.aluguel_horas_dia         horas de atendimento que a diária cobre
--   procedures.aluguel_equipamento_nome  nome do equipamento alugado
-- ============================================================
alter table public.procedures add column if not exists aluguel_equipamento_dia numeric(12,2);
alter table public.procedures add column if not exists aluguel_horas_dia numeric(6,2);
alter table public.procedures add column if not exists aluguel_equipamento_nome text;

notify pgrst, 'reload schema';
