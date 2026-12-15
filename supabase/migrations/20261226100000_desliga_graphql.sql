-- Aplicado no banco em 2026-12-15 (pelo MCP do Supabase, migration desliga_graphql).
-- O app não usa GraphQL: tudo passa pela API REST (supabase-js) e pelas rotas do servidor.
-- Com a extensão ligada, o endpoint /graphql/v1 mostrava o desenho de todas as tabelas
-- para qualquer um com a chave pública (aviso pg_graphql_*_table_exposed do Advisor).
-- Para religar: Database → Extensions → pg_graphql, ou CREATE EXTENSION pg_graphql;
DROP EXTENSION IF EXISTS pg_graphql;
