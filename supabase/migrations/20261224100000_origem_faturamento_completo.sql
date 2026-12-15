-- Migration gerada a partir de supabase/supabase-origem-faturamento-colar.sql (entrou no projeto em 2026-12-14).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-15 (rodado no SQL Editor).
-- ============================================================
-- De onde vêm as pacientes: faturamento completo de cada paciente.
-- Antes só contavam as entradas do financeiro ligadas a um agendamento.
-- Agora conta tudo o que ela pagou desde que chegou:
--   a) atendimentos: entrada do financeiro com agenda_id → agenda.cliente_id;
--   b) clube: mensalidade paga (cobrancas_app tipo 'clube' → financeiro_id),
--      paciente pela cobrança ou pela assinatura;
--   c) entradas com o nome dela: Pix/cobrança avulsa (cobrancas_app.client_id),
--      parcela recebida (contas_a_receber.client_id) e, se o financeiro tiver
--      coluna de paciente (cliente_id/client_id), o lançamento à mão;
--   d) pacotes: client_packages.valor_pago (a venda do pacote não lança entrada);
--   e) vale-presente usado por ela (vale_usos.client_id): a baixa lança só o resto,
--      e a venda do vale entra no financeiro sem paciente, então não repete.
-- Sem contar duas vezes:
--   - cada entrada do financeiro vai para uma paciente só (atendimento > cobrança
--     > parcela > coluna própria); o sinal do agendamento cai uma vez;
--   - pacote e entradas com o nome dela fora de atendimento costumam ser o mesmo
--     dinheiro (o pacote é pago em parcelas ou Pix): conta o maior dos dois;
--   - sessão do pacote na baixa já sai descontada (lança só o acréscimo).
-- Mesma assinatura e mesmo retorno; SECURITY INVOKER (só vê o que o RLS deixa).
-- Não apaga nada. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE OR REPLACE FUNCTION public.relatorio_origem_pacientes(p_org_id uuid, p_desde timestamptz, p_ate timestamptz)
RETURNS TABLE (origem text, pacientes integer, voltaram integer, pagantes integer, faturado numeric)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH novas AS (
    SELECT c.id, coalesce(c.origem, 'nao_informado') AS origem
      FROM public.clients c
     WHERE c.org_id = p_org_id
       AND c.created_at >= p_desde
       AND c.created_at < p_ate
  ),
  atend AS (
    SELECT a.cliente_id AS id, count(*) AS n
      FROM public.agenda a
      JOIN novas n ON n.id = a.cliente_id
     WHERE a.org_id = p_org_id
       AND a.cancelled_at IS NULL
       AND a.data <= current_date
     GROUP BY a.cliente_id
  ),
  -- Cada entrada do financeiro ganha no máximo uma paciente (vale a primeira regra: atendimento, cobrança, parcela, coluna própria).
  ligadas AS (
    SELECT DISTINCT ON (x.fin_id) x.fin_id, x.client_id, x.tipo
      FROM (
        SELECT f.id AS fin_id, a.cliente_id AS client_id, 'atendimento'::text AS tipo, 1 AS prioridade
          FROM public.financeiro f
          JOIN public.agenda a ON a.id = f.agenda_id
         WHERE f.org_id = p_org_id
           AND f.tipo = 'entrada'
        UNION ALL
        SELECT ca.financeiro_id, coalesce(ca.client_id, cs.client_id),
               CASE WHEN ca.tipo = 'clube' THEN 'clube' ELSE 'avulsa' END, 2
          FROM public.cobrancas_app ca
          LEFT JOIN public.clube_assinaturas cs ON cs.id = ca.assinatura_id
         WHERE ca.org_id = p_org_id
           AND ca.financeiro_id IS NOT NULL
           AND coalesce(ca.tipo, '') <> 'vale'
        UNION ALL
        SELECT r.financeiro_id, r.client_id, 'avulsa', 3
          FROM public.contas_a_receber r
         WHERE r.org_id = p_org_id
           AND r.financeiro_id IS NOT NULL
        UNION ALL
        SELECT f.id, nullif(coalesce(to_jsonb(f)->>'cliente_id', to_jsonb(f)->>'client_id'), '')::uuid, 'avulsa', 4
          FROM public.financeiro f
         WHERE f.org_id = p_org_id
           AND f.tipo = 'entrada'
           AND f.agenda_id IS NULL
      ) x
     WHERE x.client_id IS NOT NULL
     ORDER BY x.fin_id, x.prioridade
  ),
  dinheiro AS (
    SELECT l.client_id AS id,
           coalesce(sum(f.valor) FILTER (WHERE l.tipo IN ('atendimento', 'clube')), 0) AS fixo,
           coalesce(sum(f.valor) FILTER (WHERE l.tipo = 'avulsa'), 0) AS avulsas
      FROM ligadas l
      JOIN public.financeiro f ON f.id = l.fin_id
      JOIN novas n ON n.id = l.client_id
     WHERE f.org_id = p_org_id
       AND f.tipo = 'entrada'
     GROUP BY l.client_id
  ),
  pacotes AS (
    SELECT p.client_id AS id, sum(coalesce(p.valor_pago, 0)) AS total
      FROM public.client_packages p
      JOIN novas n ON n.id = p.client_id
     WHERE p.org_id = p_org_id
     GROUP BY p.client_id
  ),
  vales AS (
    SELECT u.client_id AS id, sum(coalesce(u.valor, 0)) AS total
      FROM public.vale_usos u
      JOIN novas n ON n.id = u.client_id
     WHERE u.org_id = p_org_id
     GROUP BY u.client_id
  ),
  fin AS (
    SELECT n.id,
           coalesce(d.fixo, 0)
           + greatest(coalesce(d.avulsas, 0), coalesce(pk.total, 0))
           + coalesce(v.total, 0) AS total
      FROM novas n
      LEFT JOIN dinheiro d ON d.id = n.id
      LEFT JOIN pacotes pk ON pk.id = n.id
      LEFT JOIN vales v ON v.id = n.id
  )
  SELECT n.origem,
         count(*)::integer AS pacientes,
         count(*) FILTER (WHERE coalesce(at.n, 0) >= 2)::integer AS voltaram,
         count(*) FILTER (WHERE coalesce(fi.total, 0) > 0)::integer AS pagantes,
         coalesce(sum(fi.total), 0)::numeric AS faturado
    FROM novas n
    LEFT JOIN atend at ON at.id = n.id
    LEFT JOIN fin fi ON fi.id = n.id
   GROUP BY n.origem;
$$;

REVOKE ALL ON FUNCTION public.relatorio_origem_pacientes(uuid, timestamptz, timestamptz) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.relatorio_origem_pacientes(uuid, timestamptz, timestamptz) TO authenticated;

CREATE INDEX IF NOT EXISTS idx_cobrancas_app_financeiro ON public.cobrancas_app (financeiro_id) WHERE financeiro_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_contas_receber_financeiro ON public.contas_a_receber (financeiro_id) WHERE financeiro_id IS NOT NULL;
