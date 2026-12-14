-- Migration gerada a partir de supabase/supabase-whatsapp-logs-colunas-colar.sql (entrou no projeto em 2026-12-14).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-14 (rodado no SQL Editor).
-- ============================================================
-- Registro do WhatsApp: colunas que bancos antigos não têm (achado ao juntar os itens 21–23).
--   Sem elas, abrir "Chamar de volta" dava erro 400 antes de mostrar as últimas mensagens.
--   whatsapp_logs.destino   telefone de destino (bancos novos)
--   whatsapp_logs.detalhe   detalhe do envio
-- ============================================================
alter table public.whatsapp_logs add column if not exists destino text;
alter table public.whatsapp_logs add column if not exists detalhe text;

notify pgrst, 'reload schema';
