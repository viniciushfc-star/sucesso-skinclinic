-- Migration gerada a partir de supabase/supabase-importacoes-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration importacoes).
-- ============================================================
-- Importações com número de lote e desfazer (lote 170).
--   importacoes        uma linha por importação (número por clínica, tipo, arquivo, quantos entraram).
--   importacao_itens   o que cada importação criou. Não guarda dados da paciente: só a ligação
--                      e uma "impressão" (md5) para saber se o registro mudou depois.
--   importacao_abrir / gravar / fechar      gravam em partes; repetir a mesma parte não duplica.
--   importacao_conferir / desfazer          mostram o que pode sair e tiram só o que não foi usado.
-- Gravar usa as permissões de quem está logado (RLS vale). Desfazer: dona, gestor ou quem importou.
-- Contador não vê nem usa. Depende de supabase-estoque-baixa-unica-colar.sql (estoque_chave_produto)
-- e de supabase-contador-permissoes-colar.sql (eh_contador_na_org).
-- Não muda dados que já existem. Pode rodar de novo.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.importacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  numero integer NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('clientes', 'procedimentos', 'estoque', 'agenda', 'financeiro', 'custo_fixo')),
  arquivo text,
  total integer NOT NULL DEFAULT 0,
  inseridos integer NOT NULL DEFAULT 0,
  ignorados integer NOT NULL DEFAULT 0,
  nao_entraram integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'gravando' CHECK (status IN ('gravando', 'concluida', 'desfazendo', 'desfeita', 'desfeita_em_parte')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  desfeita_por uuid,
  desfeita_em timestamptz,
  UNIQUE (org_id, numero)
);

CREATE TABLE IF NOT EXISTS public.importacao_itens (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  importacao_id uuid NOT NULL REFERENCES public.importacoes(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  tabela text NOT NULL CHECK (tabela IN ('clients', 'procedures', 'estoque_produtos', 'estoque_entradas', 'agenda', 'financeiro')),
  linha integer NOT NULL,
  registro_id uuid NOT NULL,
  colunas text[] NOT NULL,
  impressao text NOT NULL,
  motivo text,
  created_at timestamptz NOT NULL DEFAULT now(),
  desfeito_em timestamptz,
  UNIQUE (importacao_id, tabela, linha)
);
CREATE INDEX IF NOT EXISTS idx_importacao_itens_registro ON public.importacao_itens (tabela, registro_id);
CREATE INDEX IF NOT EXISTS idx_importacao_itens_org ON public.importacao_itens (org_id);

COMMENT ON TABLE public.importacoes IS 'Cada importação de planilha, com número por clínica. Pode ser desfeita.';
COMMENT ON COLUMN public.importacao_itens.impressao IS 'md5 do registro como entrou; se mudou depois, não sai no desfazer.';

-- Só leitura para a equipe; quem grava são as funções abaixo.
ALTER TABLE public.importacoes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.importacao_itens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.importacoes, public.importacao_itens FROM anon, authenticated;
GRANT SELECT ON public.importacoes, public.importacao_itens TO authenticated;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['importacoes', 'importacao_itens'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "equipe le importacoes" ON public.%I', t);
    EXECUTE format('CREATE POLICY "equipe le importacoes" ON public.%I FOR SELECT TO authenticated USING (org_id IN (SELECT ou.org_id FROM public.organization_users ou WHERE ou.user_id = auth.uid()))', t);
    EXECUTE format('DROP POLICY IF EXISTS "contador sem importacoes" ON public.%I', t);
    EXECUTE format('CREATE POLICY "contador sem importacoes" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (NOT public.eh_contador_na_org(org_id)) WITH CHECK (NOT public.eh_contador_na_org(org_id))', t);
  END LOOP;
END $$;

-- Entrada de estoque que veio de planilha fica marcada como tal.
ALTER TABLE public.estoque_entradas DROP CONSTRAINT IF EXISTS estoque_entradas_origem_check;
ALTER TABLE public.estoque_entradas ADD CONSTRAINT estoque_entradas_origem_check
  CHECK (origem IN ('ocr', 'manual', 'xml', 'importacao'));

-- ---------- Ajudantes ----------
CREATE OR REPLACE FUNCTION public.importacao_impressao(p_linha jsonb, p_colunas text[])
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT md5(coalesce(jsonb_object_agg(k, p_linha -> k)::text, '')) FROM unnest(p_colunas) k;
$$;

-- Dona, gestor ou quem fez a importação (e continua na clínica).
CREATE OR REPLACE FUNCTION public.importacao_pode_desfazer(p_importacao uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.importacoes i
    JOIN public.organization_users ou ON ou.org_id = i.org_id AND ou.user_id = auth.uid()
    WHERE i.id = p_importacao
      AND (ou.role IN ('master', 'gestor') OR (i.created_by = auth.uid() AND ou.role <> 'contador'))
  );
$$;

-- ---------- Abrir ----------
CREATE OR REPLACE FUNCTION public.importacao_abrir(p_org uuid, p_tipo text, p_arquivo text, p_total integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v public.importacoes%ROWTYPE;
BEGIN
  IF public.eh_contador_na_org(p_org) OR NOT EXISTS (
    SELECT 1 FROM public.organization_users WHERE org_id = p_org AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Você não tem permissão para importar nesta clínica.' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('importacoes:' || p_org::text, 0));
  INSERT INTO public.importacoes (org_id, numero, tipo, arquivo, total, created_by)
  VALUES (
    p_org,
    (SELECT coalesce(max(numero), 0) + 1 FROM public.importacoes WHERE org_id = p_org),
    p_tipo, left(nullif(btrim(p_arquivo), ''), 200), greatest(coalesce(p_total, 0), 0), auth.uid()
  ) RETURNING * INTO v;
  RETURN jsonb_build_object('id', v.id, 'numero', v.numero);
END;
$$;

-- ---------- Anotar o que entrou ----------
-- Só aceita registro criado nesta mesma transação (created_at = now()): ninguém consegue
-- anotar um registro antigo para depois apagá-lo pelo desfazer.
CREATE OR REPLACE FUNCTION public.importacao_anotar(p_importacao uuid, p_tabela text, p_linha integer, p_registro uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_imp public.importacoes%ROWTYPE;
  v_reg jsonb;
  v_cols text[];
BEGIN
  SELECT * INTO v_imp FROM public.importacoes WHERE id = p_importacao;
  IF v_imp.id IS NULL OR v_imp.created_by IS DISTINCT FROM auth.uid() OR v_imp.status <> 'gravando' THEN
    RAISE EXCEPTION 'Esta importação não está aberta.' USING ERRCODE = '42501';
  END IF;
  IF p_tabela NOT IN ('clients', 'procedures', 'estoque_produtos', 'estoque_entradas', 'agenda', 'financeiro') THEN
    RAISE EXCEPTION 'Tabela não aceita na importação.';
  END IF;
  EXECUTE format('SELECT to_jsonb(t) FROM public.%I t WHERE t.id = $1 AND t.org_id = $2', p_tabela)
    INTO v_reg USING p_registro, v_imp.org_id;
  IF v_reg IS NULL OR (v_reg ->> 'created_at')::timestamptz IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'Registro não é desta importação.' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(k ORDER BY k) INTO v_cols FROM jsonb_object_keys(v_reg) k
   WHERE k NOT IN ('updated_at', 'cadastro_visto_em', 'apelidos', 'distintos');
  INSERT INTO public.importacao_itens (importacao_id, org_id, tabela, linha, registro_id, colunas, impressao)
  VALUES (p_importacao, v_imp.org_id, p_tabela, p_linha, p_registro, v_cols, public.importacao_impressao(v_reg, v_cols));
END;
$$;

-- ---------- Gravar uma parte ----------
-- p_linhas: [{ "linha": 2, "dados": { coluna: valor } }]. Devolve [{ linha, ok, codigo, motivo }].
-- Uma linha com problema não derruba as outras. Linha já gravada (nova tentativa) volta como ok.
CREATE OR REPLACE FUNCTION public.importacao_gravar(p_importacao uuid, p_tabela text, p_linhas jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_imp public.importacoes%ROWTYPE;
  v_aceitas text[];
  v_cols text;
  v_item jsonb;
  v_dados jsonb;
  v_id uuid;
  v_ref uuid;
  v_out jsonb := '[]'::jsonb;
BEGIN
  SELECT * INTO v_imp FROM public.importacoes WHERE id = p_importacao;
  IF v_imp.id IS NULL OR v_imp.created_by IS DISTINCT FROM auth.uid() OR v_imp.status <> 'gravando' THEN
    RAISE EXCEPTION 'Esta importação não está aberta.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_array_length(p_linhas) > 500 THEN
    RAISE EXCEPTION 'Parte grande demais. Mande até 500 linhas por vez.';
  END IF;
  v_aceitas := CASE p_tabela
    WHEN 'clients' THEN ARRAY['name', 'email', 'phone', 'cpf', 'birth_date', 'sex', 'notes', 'state', 'status']
    WHEN 'procedures' THEN ARRAY['name', 'description', 'duration_minutes', 'active', 'valor_cobrado', 'codigo', 'custo_material_estimado', 'margem_minima_desejada', 'tipo_procedimento']
    WHEN 'estoque_produtos' THEN ARRAY['nome', 'custo_pago', 'preco_profissional', 'preco_cliente', 'unidade', 'quantidade_minima']
    WHEN 'estoque_entradas' THEN ARRAY['produto_nome', 'quantidade', 'valor_unitario', 'valor_total', 'fornecedor', 'data_entrada', 'data_validade', 'lote', 'origem']
    WHEN 'agenda' THEN ARRAY['data', 'hora', 'procedimento', 'duration_minutes', 'item_type', 'cliente_id', 'procedure_id']
    WHEN 'financeiro' THEN ARRAY['data', 'valor', 'tipo', 'descricao', 'importado', 'origem_importacao', 'conta_origem', 'categoria_saida']
  END;
  IF v_aceitas IS NULL THEN RAISE EXCEPTION 'Tabela não aceita na importação.'; END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_linhas) LOOP
    IF EXISTS (
      SELECT 1 FROM public.importacao_itens
      WHERE importacao_id = p_importacao AND tabela = p_tabela AND linha = (v_item ->> 'linha')::integer
    ) THEN
      v_out := v_out || jsonb_build_object('linha', (v_item ->> 'linha')::integer, 'ok', true);
      CONTINUE;
    END IF;
    BEGIN
      v_dados := (v_item -> 'dados') || CASE p_tabela
        WHEN 'clients' THEN jsonb_build_object('responsible_user_id', auth.uid())
        WHEN 'financeiro' THEN jsonb_build_object('user_id', auth.uid())
        WHEN 'estoque_produtos' THEN jsonb_build_object('created_by', auth.uid())
        WHEN 'estoque_entradas' THEN jsonb_build_object('created_by', auth.uid())
        ELSE '{}'::jsonb END;
      -- Paciente e procedimento precisam ser desta clínica.
      IF p_tabela = 'agenda' THEN
        v_ref := nullif(v_dados ->> 'cliente_id', '')::uuid;
        IF v_ref IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clients WHERE id = v_ref AND org_id = v_imp.org_id) THEN
          RAISE EXCEPTION 'Paciente não encontrada nesta clínica.';
        END IF;
        v_ref := nullif(v_dados ->> 'procedure_id', '')::uuid;
        IF v_ref IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.procedures WHERE id = v_ref AND org_id = v_imp.org_id) THEN
          RAISE EXCEPTION 'Procedimento não encontrado nesta clínica.';
        END IF;
      END IF;
      SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_cols
      FROM pg_attribute a
      WHERE a.attrelid = ('public.' || quote_ident(p_tabela))::regclass AND a.attnum > 0 AND NOT a.attisdropped
        AND (a.attname = ANY (v_aceitas) OR a.attname IN ('responsible_user_id', 'user_id', 'created_by'))
        AND v_dados ->> a.attname IS NOT NULL;
      EXECUTE format(
        'INSERT INTO public.%1$I (org_id, %2$s) SELECT $1, %2$s FROM jsonb_populate_record(NULL::public.%1$I, $2) RETURNING id',
        p_tabela, v_cols
      ) INTO v_id USING v_imp.org_id, v_dados;
      PERFORM public.importacao_anotar(p_importacao, p_tabela, (v_item ->> 'linha')::integer, v_id);
      v_out := v_out || jsonb_build_object('linha', (v_item ->> 'linha')::integer, 'ok', true);
    EXCEPTION WHEN OTHERS THEN
      v_out := v_out || jsonb_build_object('linha', (v_item ->> 'linha')::integer, 'ok', false, 'codigo', SQLSTATE, 'motivo', SQLERRM);
    END;
  END LOOP;
  RETURN v_out;
END;
$$;

-- ---------- Fechar ----------
CREATE OR REPLACE FUNCTION public.importacao_fechar(p_importacao uuid, p_ignorados integer, p_nao_entraram integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.importacoes i SET
    status = 'concluida',
    inseridos = (SELECT count(DISTINCT linha) FROM public.importacao_itens WHERE importacao_id = i.id),
    ignorados = greatest(coalesce(p_ignorados, 0), 0),
    nao_entraram = greatest(coalesce(p_nao_entraram, 0), 0)
  WHERE i.id = p_importacao AND i.created_by = auth.uid() AND i.status = 'gravando';
END;
$$;

-- ---------- O que não pode sair, e por quê ----------
-- Olha as ligações do próprio banco (chaves estrangeiras) e as colunas de mesmo nome sem chave,
-- então uma tela nova que use a paciente já é respeitada sem mudar esta função.
CREATE OR REPLACE FUNCTION public.importacao_avaliar(p_importacao uuid, p_ids bigint[])
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t text;
  r record;
BEGIN
  UPDATE public.importacao_itens SET motivo = NULL
  WHERE importacao_id = p_importacao AND desfeito_em IS NULL AND (p_ids IS NULL OR id = ANY (p_ids)) AND motivo IS NOT NULL;

  FOR t IN SELECT DISTINCT tabela FROM public.importacao_itens
           WHERE importacao_id = p_importacao AND desfeito_em IS NULL AND (p_ids IS NULL OR id = ANY (p_ids))
           ORDER BY tabela
  LOOP
    -- 'estoque_entradas' vem antes de 'estoque_produtos' na ordem: o produto depende das entradas.
    FOR r IN
      SELECT c.relname AS tab, a.attname AS col
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
      WHERE c.relnamespace = 'public'::regnamespace AND a.attnum > 0 AND NOT a.attisdropped
        AND a.atttypid = 'uuid'::regtype AND c.relname <> 'importacao_itens'
        AND (
          EXISTS (
            SELECT 1 FROM pg_constraint k
            WHERE k.contype = 'f' AND k.conrelid = c.oid AND k.conkey = ARRAY[a.attnum]
              AND k.confrelid = ('public.' || quote_ident(t))::regclass
          )
          OR a.attname = ANY (CASE t
            WHEN 'clients' THEN ARRAY['client_id', 'cliente_id', 'paciente_id', 'indicador_client_id', 'indicada_client_id']
            WHEN 'procedures' THEN ARRAY['procedure_id', 'procedimento_id']
            WHEN 'agenda' THEN ARRAY['agenda_id', 'agendamento_id', 'appointment_id']
            WHEN 'financeiro' THEN ARRAY['financeiro_id']
            WHEN 'estoque_produtos' THEN ARRAY['produto_id', 'estoque_produto_id']
            WHEN 'estoque_entradas' THEN ARRAY['entrada_id', 'estoque_entrada_id']
          END)
        )
    LOOP
      EXECUTE format(
        'UPDATE public.importacao_itens i SET motivo = $3 WHERE i.importacao_id = $1 AND i.tabela = $4 AND i.desfeito_em IS NULL
           AND i.motivo IS NULL AND ($2 IS NULL OR i.id = ANY ($2)) AND EXISTS (SELECT 1 FROM public.%I r WHERE r.%I = i.registro_id)',
        r.tab, r.col
      ) USING p_importacao, p_ids, CASE
          WHEN r.tab = 'agenda' THEN 'já tem horário na agenda'
          WHEN r.tab = 'financeiro' THEN 'já tem lançamento no financeiro'
          WHEN r.tab LIKE 'anamne%' THEN 'já tem ficha preenchida'
          WHEN r.tab LIKE '%photo%' OR r.tab LIKE '%foto%' THEN 'já tem foto'
          WHEN r.tab LIKE 'protocolo%' OR r.tab LIKE 'plano%' OR r.tab LIKE 'pacote%' THEN 'já tem tratamento registrado'
          WHEN r.tab LIKE 'estoque%' OR r.tab = 'procedure_stock_usage' THEN 'já está ligado ao estoque'
          WHEN r.tab LIKE 'pedido%' THEN 'já está em um pedido'
          ELSE 'já foi usado em outra parte do sistema'
        END, t;
    END LOOP;

    -- Alguém editou depois de importar.
    EXECUTE format(
      'UPDATE public.importacao_itens i SET motivo = ''foi alterado depois da importação'' FROM public.%I x
        WHERE i.importacao_id = $1 AND i.tabela = $3 AND i.desfeito_em IS NULL AND i.motivo IS NULL AND ($2 IS NULL OR i.id = ANY ($2))
          AND x.id = i.registro_id AND public.importacao_impressao(to_jsonb(x), i.colunas) <> i.impressao', t
    ) USING p_importacao, p_ids, t;

    IF t = 'estoque_entradas' THEN
      UPDATE public.importacao_itens i SET motivo = 'o produto já teve saída depois da importação'
      FROM public.estoque_entradas e
      WHERE i.importacao_id = p_importacao AND i.tabela = t AND i.desfeito_em IS NULL AND i.motivo IS NULL
        AND (p_ids IS NULL OR i.id = ANY (p_ids)) AND e.id = i.registro_id
        AND EXISTS (
          SELECT 1 FROM public.estoque_consumo c
          WHERE c.org_id = i.org_id AND c.created_at >= i.created_at
            AND public.estoque_chave_produto(c.produto_nome) = public.estoque_chave_produto(e.produto_nome)
        );
    ELSIF t = 'estoque_produtos' THEN
      UPDATE public.importacao_itens i SET motivo = 'o produto ainda tem entrada ou saída no estoque'
      FROM public.estoque_produtos p
      WHERE i.importacao_id = p_importacao AND i.tabela = t AND i.desfeito_em IS NULL AND i.motivo IS NULL
        AND (p_ids IS NULL OR i.id = ANY (p_ids)) AND p.id = i.registro_id
        AND (
          EXISTS (
            SELECT 1 FROM public.estoque_entradas e
            WHERE e.org_id = i.org_id AND public.estoque_chave_produto(e.produto_nome) = public.estoque_chave_produto(p.nome)
              AND NOT EXISTS (
                SELECT 1 FROM public.importacao_itens j
                WHERE j.importacao_id = p_importacao AND j.tabela = 'estoque_entradas' AND j.registro_id = e.id
                  AND j.motivo IS NULL AND j.desfeito_em IS NULL
              )
          )
          OR EXISTS (
            SELECT 1 FROM public.estoque_consumo c
            WHERE c.org_id = i.org_id AND public.estoque_chave_produto(c.produto_nome) = public.estoque_chave_produto(p.nome)
          )
        );
      -- Material usado na ficha do procedimento ou no protocolo (ligação pelo nome).
      IF to_regclass('public.procedure_stock_usage') IS NOT NULL THEN
        EXECUTE 'UPDATE public.importacao_itens i SET motivo = ''está na lista de materiais de um procedimento'' FROM public.estoque_produtos p
          WHERE i.importacao_id = $1 AND i.tabela = ''estoque_produtos'' AND i.desfeito_em IS NULL AND i.motivo IS NULL
            AND ($2 IS NULL OR i.id = ANY ($2)) AND p.id = i.registro_id
            AND EXISTS (SELECT 1 FROM public.procedure_stock_usage u WHERE u.org_id = i.org_id
              AND public.estoque_chave_produto(u.item_ref) = public.estoque_chave_produto(p.nome))' USING p_importacao, p_ids;
      END IF;
      IF to_regclass('public.protocolos_descartaveis') IS NOT NULL THEN
        EXECUTE 'UPDATE public.importacao_itens i SET motivo = ''está na lista de materiais de um protocolo'' FROM public.estoque_produtos p
          WHERE i.importacao_id = $1 AND i.tabela = ''estoque_produtos'' AND i.desfeito_em IS NULL AND i.motivo IS NULL
            AND ($2 IS NULL OR i.id = ANY ($2)) AND p.id = i.registro_id
            AND EXISTS (SELECT 1 FROM public.protocolos_descartaveis d JOIN public.protocolos q ON q.id = d.protocolo_id
              WHERE q.org_id = i.org_id AND public.estoque_chave_produto(d.produto_nome) = public.estoque_chave_produto(p.nome))' USING p_importacao, p_ids;
      END IF;
    END IF;
  END LOOP;
END;
$$;

-- ---------- Conferir antes de desfazer (não apaga nada) ----------
CREATE OR REPLACE FUNCTION public.importacao_conferir(p_importacao uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.importacao_pode_desfazer(p_importacao) THEN
    RAISE EXCEPTION 'Só a dona, o gestor ou quem importou pode desfazer.' USING ERRCODE = '42501';
  END IF;
  PERFORM public.importacao_avaliar(p_importacao, NULL);
  RETURN (
    SELECT jsonb_build_object(
      'saem', count(*) FILTER (WHERE motivo IS NULL),
      'ficam', count(*) FILTER (WHERE motivo IS NOT NULL),
      'motivos', coalesce((
        SELECT jsonb_agg(jsonb_build_object('motivo', m.motivo, 'total', m.n, 'linhas', m.linhas) ORDER BY m.n DESC)
        FROM (
          SELECT motivo, count(*) AS n, (array_agg(linha ORDER BY linha))[1:10] AS linhas FROM public.importacao_itens
          WHERE importacao_id = p_importacao AND desfeito_em IS NULL AND motivo IS NOT NULL GROUP BY motivo
        ) m
      ), '[]'::jsonb)
    )
    FROM public.importacao_itens WHERE importacao_id = p_importacao AND desfeito_em IS NULL
  );
END;
$$;

-- ---------- Desfazer uma parte ----------
-- Vai do último para o primeiro (entradas saem antes dos produtos). Chame de novo com
-- p_antes = proximo até fim = true. Cada parte confere tudo outra vez antes de apagar.
CREATE OR REPLACE FUNCTION public.importacao_desfazer(p_importacao uuid, p_antes bigint DEFAULT NULL, p_limite integer DEFAULT 200)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_ids bigint[];
  v_saiu integer := 0;
  v_ficou integer := 0;
  v_fim boolean;
  t text;
  r record;
BEGIN
  IF NOT public.importacao_pode_desfazer(p_importacao) THEN
    RAISE EXCEPTION 'Só a dona, o gestor ou quem importou pode desfazer.' USING ERRCODE = '42501';
  END IF;
  -- Trava a importação: dois cliques ao mesmo tempo não se atropelam.
  PERFORM 1 FROM public.importacoes WHERE id = p_importacao FOR UPDATE;
  UPDATE public.importacoes SET status = 'desfazendo', desfeita_por = auth.uid(), desfeita_em = now() WHERE id = p_importacao;

  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT id FROM public.importacao_itens
    WHERE importacao_id = p_importacao AND desfeito_em IS NULL AND (p_antes IS NULL OR id < p_antes)
    ORDER BY id DESC LIMIT least(greatest(coalesce(p_limite, 200), 1), 500)
  ) x;

  IF v_ids IS NOT NULL THEN
    -- Trava os registros antes de conferir: nada novo se liga a eles no meio do caminho.
    FOR t IN SELECT DISTINCT tabela FROM public.importacao_itens WHERE id = ANY (v_ids) LOOP
      EXECUTE format('SELECT 1 FROM public.%I x WHERE x.id IN (SELECT registro_id FROM public.importacao_itens WHERE id = ANY ($1) AND tabela = $2) ORDER BY x.id FOR UPDATE', t)
        USING v_ids, t;
    END LOOP;
    PERFORM public.importacao_avaliar(p_importacao, v_ids);
    FOR r IN SELECT id, tabela, registro_id, org_id, motivo FROM public.importacao_itens WHERE id = ANY (v_ids) ORDER BY id DESC LOOP
      IF r.motivo IS NOT NULL THEN
        v_ficou := v_ficou + 1;
        CONTINUE;
      END IF;
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE id = $1 AND org_id = $2', r.tabela) USING r.registro_id, r.org_id;
        UPDATE public.importacao_itens SET desfeito_em = now() WHERE id = r.id;
        v_saiu := v_saiu + 1;
      EXCEPTION WHEN OTHERS THEN
        UPDATE public.importacao_itens SET motivo = 'já foi usado em outra parte do sistema' WHERE id = r.id;
        v_ficou := v_ficou + 1;
      END;
    END LOOP;
  END IF;

  v_fim := v_ids IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.importacao_itens
    WHERE importacao_id = p_importacao AND desfeito_em IS NULL AND id < (SELECT min(u) FROM unnest(v_ids) u)
  );
  IF v_fim THEN
    UPDATE public.importacoes SET status = CASE
      WHEN EXISTS (SELECT 1 FROM public.importacao_itens WHERE importacao_id = p_importacao AND desfeito_em IS NULL) THEN 'desfeita_em_parte'
      ELSE 'desfeita' END
    WHERE id = p_importacao;
  END IF;
  RETURN jsonb_build_object('saiu', v_saiu, 'ficou', v_ficou, 'fim', v_fim, 'proximo', (SELECT min(u) FROM unnest(v_ids) u));
END;
$$;

-- ---------- Quem pode chamar ----------
REVOKE ALL ON FUNCTION public.importacao_avaliar(uuid, bigint[]) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.importacao_impressao(jsonb, text[]) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.importacao_pode_desfazer(uuid) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.importacao_abrir(uuid, text, text, integer) FROM public, anon;
REVOKE ALL ON FUNCTION public.importacao_anotar(uuid, text, integer, uuid) FROM public, anon;
REVOKE ALL ON FUNCTION public.importacao_gravar(uuid, text, jsonb) FROM public, anon;
REVOKE ALL ON FUNCTION public.importacao_fechar(uuid, integer, integer) FROM public, anon;
REVOKE ALL ON FUNCTION public.importacao_conferir(uuid) FROM public, anon;
REVOKE ALL ON FUNCTION public.importacao_desfazer(uuid, bigint, integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.importacao_abrir(uuid, text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.importacao_anotar(uuid, text, integer, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.importacao_gravar(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.importacao_fechar(uuid, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.importacao_conferir(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.importacao_desfazer(uuid, bigint, integer) TO authenticated;
