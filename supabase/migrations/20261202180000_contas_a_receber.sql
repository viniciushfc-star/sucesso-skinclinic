-- Migration gerada a partir de supabase/supabase-contas-a-receber-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- Contas a receber: parcelas, vencimentos e inadimplência.
--   contas_a_receber  uma linha por parcela (venda à vista = 1 parcela).
--   grupo_id junta as parcelas da mesma venda.
--   "Atrasada" não é gravada: é aberta com vencimento antes de hoje.
--   receber_dar_baixa  marca como paga e lança a entrada no Financeiro
--   uma vez só (clique duplo ou duas telas não duplicam).
-- Equipe da clínica vê e dá baixa; apagar só o dono (master).
-- Não muda dados existentes. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.contas_a_receber (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  descricao text NOT NULL,
  valor numeric(12,2) NOT NULL CHECK (valor > 0),
  vencimento date NOT NULL,
  status text NOT NULL DEFAULT 'aberto' CHECK (status IN ('aberto', 'pago', 'cancelado')),
  pago_em date,
  valor_pago numeric(12,2),
  forma_pagamento text,
  grupo_id uuid,
  parcela_num integer NOT NULL DEFAULT 1 CHECK (parcela_num >= 1),
  parcelas_total integer NOT NULL DEFAULT 1 CHECK (parcelas_total >= 1),
  financeiro_id uuid,
  agenda_id uuid,
  observacao text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contas_receber_org_venc ON public.contas_a_receber (org_id, status, vencimento);
CREATE INDEX IF NOT EXISTS idx_contas_receber_cliente ON public.contas_a_receber (org_id, client_id);
CREATE INDEX IF NOT EXISTS idx_contas_receber_grupo ON public.contas_a_receber (grupo_id);

ALTER TABLE public.contas_a_receber ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "membros leem contas_a_receber" ON public.contas_a_receber;
CREATE POLICY "membros leem contas_a_receber" ON public.contas_a_receber FOR SELECT TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "membros criam contas_a_receber" ON public.contas_a_receber;
CREATE POLICY "membros criam contas_a_receber" ON public.contas_a_receber FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "membros atualizam contas_a_receber" ON public.contas_a_receber;
CREATE POLICY "membros atualizam contas_a_receber" ON public.contas_a_receber FOR UPDATE TO authenticated
  USING (org_id IN (SELECT public.org_ids_of_uid()))
  WITH CHECK (org_id IN (SELECT public.org_ids_of_uid()));

DROP POLICY IF EXISTS "master apaga contas_a_receber" ON public.contas_a_receber;
CREATE POLICY "master apaga contas_a_receber" ON public.contas_a_receber FOR DELETE TO authenticated
  USING (public.is_master_for_org(org_id));

-- Baixa de uma parcela: só a primeira chamada lança no Financeiro.
CREATE OR REPLACE FUNCTION public.receber_dar_baixa(
  p_id uuid,
  p_valor numeric DEFAULT NULL,
  p_forma text DEFAULT NULL,
  p_data date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v public.contas_a_receber%ROWTYPE;
  v_fin uuid;
  v_data date := COALESCE(p_data, (now() AT TIME ZONE 'America/Sao_Paulo')::date);
BEGIN
  UPDATE public.contas_a_receber
     SET status = 'pago',
         pago_em = v_data,
         valor_pago = COALESCE(p_valor, valor),
         forma_pagamento = NULLIF(trim(COALESCE(p_forma, '')), ''),
         updated_at = now()
   WHERE id = p_id AND status = 'aberto'
  RETURNING * INTO v;

  IF NOT FOUND THEN
    SELECT * INTO v FROM public.contas_a_receber WHERE id = p_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Parcela não encontrada.';
    END IF;
    RETURN jsonb_build_object('ok', true, 'ja_pago', v.status = 'pago', 'status', v.status, 'financeiro_id', v.financeiro_id);
  END IF;

  INSERT INTO public.financeiro (org_id, user_id, tipo, descricao, valor, valor_recebido, data, forma_pagamento, categoria, agenda_id, webhook_event_id)
  VALUES (
    v.org_id,
    auth.uid(),
    'entrada',
    v.descricao || CASE WHEN v.parcelas_total > 1 THEN ' (' || v.parcela_num || '/' || v.parcelas_total || ')' ELSE '' END,
    v.valor_pago,
    v.valor_pago,
    v_data,
    v.forma_pagamento,
    'Contas a receber',
    v.agenda_id,
    'receber:' || v.id::text
  )
  RETURNING id INTO v_fin;

  UPDATE public.contas_a_receber SET financeiro_id = v_fin WHERE id = v.id;
  RETURN jsonb_build_object('ok', true, 'ja_pago', false, 'status', 'pago', 'financeiro_id', v_fin);
END;
$$;

REVOKE ALL ON FUNCTION public.receber_dar_baixa(uuid, numeric, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receber_dar_baixa(uuid, numeric, text, date) TO authenticated;
