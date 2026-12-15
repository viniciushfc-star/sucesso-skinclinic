-- Aplicado no banco em 2026-12-14 (pelo MCP do Supabase, migration seguranca_funcoes_advisor).
-- Avisos do Security Advisor do Supabase (2026-12-14).
-- 1) search_path fixo nas funções que estavam sem.
-- 2) Visitante sem login (anon) não chama mais funções internas.
--    As funções do portal por token continuam abertas de propósito.

-- 1) search_path fixo
ALTER FUNCTION public.handle_new_user() SET search_path = public;
ALTER FUNCTION public.log_update() SET search_path = public;
ALTER FUNCTION public.approve_invite(uuid, uuid) SET search_path = public;
ALTER FUNCTION public.audit_logs_protect() SET search_path = public;
ALTER FUNCTION public.estoque_chave_produto(text) SET search_path = public;

-- 2a) Funções de gatilho: o gatilho dispara sem precisar de EXECUTE.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.agenda_origem_paciente_nova() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.estoque_consumo_ao_aplicar_protocolo() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.indicacao_origem_paciente() FROM PUBLIC, anon, authenticated;

-- 2b) Limpeza do robô: só o servidor (service_role) chama, em routes/nfse-auto.js.
--     Antes qualquer visitante podia apagar mensagens antigas.
REVOKE EXECUTE ON FUNCTION public.robo_limpar_antigas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.robo_limpar_antigas() TO service_role;

-- 2c) Funções que exigem login: tira do anon, mantém para quem está logado.
REVOKE EXECUTE ON FUNCTION public.create_clinic(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_clinic(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.create_client_portal_session(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_client_portal_session(uuid, uuid) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.is_master_for_org(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_master_for_org(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.org_ids_of_uid() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.org_ids_of_uid() TO authenticated;
