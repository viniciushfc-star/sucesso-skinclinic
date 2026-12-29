-- Migration gerada a partir de supabase/supabase-estoque-nota-completa-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration estoque_nota_completa).
-- ============================================================
-- Estoque: entrada por nota completa (lote 170).
--   1) estoque_notas_entrada: cada nota que já entrou. A mesma chave de acesso
--      não entra duas vezes; nota sem chave parecida com outra pede confirmação.
--   2) estoque_produto_codigos: código de barras e código do fornecedor de cada
--      produto, para reconhecer sozinho na próxima nota.
--   3) estoque_produto_embalagens: "1 caixa = 100 unidades", por produto e fornecedor.
--   4) estoque_entrada_nota: grava a nota inteira ou nada.
-- O contador não vê nem grava (mesma trava dos lotes 161 e 166).
-- Depende de supabase-estoque-produtos-parecidos-colar.sql, supabase-estoque-validade.sql,
-- supabase-contador-permissoes-colar.sql.
-- Não muda entradas antigas. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'estoque_produtos' AND column_name = 'apelidos') THEN
    RAISE EXCEPTION 'Rode antes o supabase-estoque-produtos-parecidos-colar.sql. Nada foi alterado.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'estoque_entradas' AND column_name = 'data_validade') THEN
    RAISE EXCEPTION 'Rode antes o supabase-estoque-validade.sql. Nada foi alterado.';
  END IF;
END $$;

-- ---------- Notas que já entraram ----------
CREATE TABLE IF NOT EXISTS public.estoque_notas_entrada (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  chave_acesso text CHECK (chave_acesso IS NULL OR chave_acesso ~ '^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$'),
  numero text,
  fornecedor text,
  fornecedor_doc text,
  data_nota date,
  valor_total numeric,
  origem text NOT NULL CHECK (origem IN ('ocr', 'xml')),
  itens_chave text NOT NULL,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_notas_entrada_chave
  ON public.estoque_notas_entrada (org_id, chave_acesso) WHERE chave_acesso IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_estoque_notas_entrada_itens
  ON public.estoque_notas_entrada (org_id, itens_chave);
COMMENT ON TABLE public.estoque_notas_entrada IS 'Notas que já entraram no estoque. Serve para a mesma nota não entrar duas vezes.';

ALTER TABLE public.estoque_entradas ADD COLUMN IF NOT EXISTS nota_id uuid
  REFERENCES public.estoque_notas_entrada(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_estoque_entradas_nota ON public.estoque_entradas (nota_id) WHERE nota_id IS NOT NULL;

-- ---------- Códigos do produto ----------
CREATE TABLE IF NOT EXISTS public.estoque_produto_codigos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  produto_id uuid NOT NULL REFERENCES public.estoque_produtos(id) ON DELETE CASCADE,
  tipo text NOT NULL CHECK (tipo IN ('barras', 'fornecedor')),
  fornecedor_chave text NOT NULL DEFAULT '',
  fornecedor_nome text NOT NULL DEFAULT '',
  codigo text NOT NULL CHECK (btrim(codigo) <> ''),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, tipo, fornecedor_chave, codigo)
);
CREATE INDEX IF NOT EXISTS idx_estoque_produto_codigos_prod ON public.estoque_produto_codigos (produto_id);
COMMENT ON COLUMN public.estoque_produto_codigos.fornecedor_chave IS 'CNPJ/CPF do fornecedor; sem documento, o nome pela chave. Vazio no código de barras.';

-- ---------- Conversão de embalagem ----------
CREATE TABLE IF NOT EXISTS public.estoque_produto_embalagens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  produto_id uuid NOT NULL REFERENCES public.estoque_produtos(id) ON DELETE CASCADE,
  fornecedor_chave text NOT NULL DEFAULT '',
  fornecedor_nome text NOT NULL DEFAULT '',
  codigo text NOT NULL DEFAULT '',
  unidade_nota text NOT NULL DEFAULT '',
  fator numeric NOT NULL CHECK (fator > 0 AND fator <= 100000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, produto_id, fornecedor_chave, codigo, unidade_nota)
);
CREATE INDEX IF NOT EXISTS idx_estoque_produto_embalagens_prod ON public.estoque_produto_embalagens (produto_id);
COMMENT ON COLUMN public.estoque_produto_embalagens.fator IS 'Quantas unidades do estoque vêm em 1 unidade da nota (caixa com 100 = 100).';

-- ---------- Quem pode ----------
ALTER TABLE public.estoque_notas_entrada ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estoque_produto_codigos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estoque_produto_embalagens ENABLE ROW LEVEL SECURITY;

-- Nota registrada não se altera nem se apaga pelo app (só leitura e inclusão).
DROP POLICY IF EXISTS "org le estoque_notas_entrada" ON public.estoque_notas_entrada;
CREATE POLICY "org le estoque_notas_entrada" ON public.estoque_notas_entrada
  FOR SELECT TO authenticated
  USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));
DROP POLICY IF EXISTS "org inclui estoque_notas_entrada" ON public.estoque_notas_entrada;
CREATE POLICY "org inclui estoque_notas_entrada" ON public.estoque_notas_entrada
  FOR INSERT TO authenticated
  WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()));

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['estoque_produto_codigos', 'estoque_produto_embalagens'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "org members" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "org members" ON public.%I FOR ALL TO authenticated '
      'USING (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid())) '
      'WITH CHECK (org_id IN (SELECT org_id FROM public.organization_users WHERE user_id = auth.uid()))', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['estoque_notas_entrada', 'estoque_produto_codigos', 'estoque_produto_embalagens'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "contador sem nota de estoque" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "contador sem nota de estoque" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated '
      'USING (NOT public.eh_contador_na_org(org_id)) WITH CHECK (NOT public.eh_contador_na_org(org_id))', t);
  END LOOP;
END $$;

-- ---------- Juntar produtos leva os códigos e as embalagens junto ----------
-- estoque_juntar_produtos guarda o nome do produto que sai como apelido do que fica
-- e só depois apaga; aqui os códigos passam para quem ficou com o apelido.
CREATE OR REPLACE FUNCTION public.estoque_produto_leva_codigos()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_novo uuid;
BEGIN
  SELECT p.id INTO v_novo FROM public.estoque_produtos p
  WHERE p.org_id = OLD.org_id AND p.id <> OLD.id
    AND EXISTS (SELECT 1 FROM unnest(p.apelidos) a
      WHERE public.estoque_chave_produto(a) = public.estoque_chave_produto(OLD.nome))
  LIMIT 1;
  IF v_novo IS NOT NULL THEN
    UPDATE public.estoque_produto_codigos SET produto_id = v_novo WHERE produto_id = OLD.id;
    DELETE FROM public.estoque_produto_embalagens x USING public.estoque_produto_embalagens y
    WHERE x.produto_id = OLD.id AND y.produto_id = v_novo AND y.org_id = x.org_id
      AND y.fornecedor_chave = x.fornecedor_chave AND y.codigo = x.codigo AND y.unidade_nota = x.unidade_nota;
    UPDATE public.estoque_produto_embalagens SET produto_id = v_novo WHERE produto_id = OLD.id;
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS trg_estoque_produto_leva_codigos ON public.estoque_produtos;
CREATE TRIGGER trg_estoque_produto_leva_codigos BEFORE DELETE ON public.estoque_produtos
  FOR EACH ROW EXECUTE FUNCTION public.estoque_produto_leva_codigos();

-- ---------- Entrada da nota inteira: tudo ou nada ----------
-- Roda com as permissões de quem chama (RLS vale). Qualquer erro desfaz tudo.
-- Erros para o app: estoque_nota:repetida, estoque_nota:parecida (DETAIL traz a nota anterior),
-- estoque_nota:item_invalido, estoque_nota:sem_itens, estoque_nota:sem_permissao.
CREATE OR REPLACE FUNCTION public.estoque_entrada_nota(
  p_org uuid, p_nota jsonb, p_itens jsonb, p_confirmar_parecida boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $func$
DECLARE
  v_chave text := nullif(upper(regexp_replace(coalesce(p_nota->>'chave_acesso', ''), '[^0-9A-Za-z]', '', 'g')), '');
  v_numero text := nullif(ltrim(regexp_replace(coalesce(p_nota->>'numero', ''), '[^0-9]', '', 'g'), '0'), '');
  v_forn text := nullif(btrim(coalesce(p_nota->>'fornecedor', '')), '');
  v_doc text := nullif(upper(regexp_replace(coalesce(p_nota->>'fornecedor_doc', ''), '[^0-9A-Za-z]', '', 'g')), '');
  v_data date := nullif(p_nota->>'data', '')::date;
  v_origem text := CASE WHEN p_nota->>'origem' = 'xml' THEN 'xml' ELSE 'ocr' END;
  v_forn_nome text;
  v_forn_chave text;
  v_ant public.estoque_notas_entrada%ROWTYPE;
  v_itens jsonb := '[]'::jsonb;
  v_itens_chave text;
  v_nota uuid;
  v_ocr uuid;
  v_prod public.estoque_produtos%ROWTYPE;
  v_nome text;
  v_qtd numeric;
  v_fator numeric;
  v_unid text;
  v_cod text;
  v_entradas jsonb := '[]'::jsonb;
  v_linha public.estoque_entradas%ROWTYPE;
  x jsonb;
BEGIN
  IF p_org IS NULL OR public.eh_contador_na_org(p_org) OR NOT EXISTS (
    SELECT 1 FROM public.organization_users WHERE org_id = p_org AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'estoque_nota:sem_permissao';
  END IF;
  IF jsonb_typeof(p_itens) IS DISTINCT FROM 'array' OR jsonb_array_length(p_itens) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'estoque_nota:sem_itens';
  END IF;

  v_forn_nome := public.estoque_chave_produto(v_forn);
  v_forn_chave := coalesce(v_doc, v_forn_nome);

  -- Duas pessoas confirmando ao mesmo tempo: uma espera a outra.
  PERFORM pg_advisory_xact_lock(hashtextextended('estoque_nota:' || p_org::text, 0));

  IF v_chave IS NOT NULL THEN
    SELECT * INTO v_ant FROM public.estoque_notas_entrada WHERE org_id = p_org AND chave_acesso = v_chave;
    IF FOUND THEN
      RAISE EXCEPTION 'estoque_nota:repetida' USING DETAIL = jsonb_build_object(
        'numero', v_ant.numero, 'fornecedor', v_ant.fornecedor, 'entrou_em', v_ant.created_at)::text;
    END IF;
  END IF;

  -- Confere cada item e acha (ou cadastra) o produto.
  FOR x IN SELECT value FROM jsonb_array_elements(p_itens) LOOP
    v_nome := btrim(coalesce(x->>'produto_nome', ''));
    v_qtd := round(nullif(x->>'quantidade', '')::numeric, 4);
    v_fator := coalesce(nullif(x->>'fator', '')::numeric, 1);
    IF v_nome = '' OR v_qtd IS NULL OR NOT (v_qtd > 0 AND v_qtd < 100000000)
      OR NOT (v_fator > 0 AND v_fator <= 100000) THEN
      RAISE EXCEPTION 'estoque_nota:item_invalido' USING DETAIL = v_nome;
    END IF;
    INSERT INTO public.estoque_produtos (org_id, nome, created_by)
    SELECT p_org, v_nome, auth.uid()
    WHERE NOT EXISTS (
      SELECT 1 FROM public.estoque_produtos p WHERE p.org_id = p_org
        AND (public.estoque_chave_produto(p.nome) = public.estoque_chave_produto(v_nome)
          OR EXISTS (SELECT 1 FROM unnest(p.apelidos) a WHERE public.estoque_chave_produto(a) = public.estoque_chave_produto(v_nome))))
    ON CONFLICT DO NOTHING;
    SELECT * INTO v_prod FROM public.estoque_produtos p WHERE p.org_id = p_org
      AND (public.estoque_chave_produto(p.nome) = public.estoque_chave_produto(v_nome)
        OR EXISTS (SELECT 1 FROM unnest(p.apelidos) a WHERE public.estoque_chave_produto(a) = public.estoque_chave_produto(v_nome)))
    ORDER BY (public.estoque_chave_produto(p.nome) = public.estoque_chave_produto(v_nome)) DESC
    LIMIT 1;
    IF v_prod.id IS NULL THEN
      RAISE EXCEPTION 'estoque_nota:item_invalido' USING DETAIL = v_nome;
    END IF;
    IF v_prod.ativo IS FALSE THEN
      UPDATE public.estoque_produtos SET ativo = true, updated_at = now() WHERE id = v_prod.id;
    END IF;
    v_itens := v_itens || jsonb_build_array(x || jsonb_build_object(
      'produto_id', v_prod.id, 'produto_nome', v_prod.nome, 'quantidade', v_qtd, 'fator', v_fator));
  END LOOP;

  -- Mesmos produtos e quantidades (somando os lotes), do mesmo fornecedor, com o mesmo número ou data.
  -- Duas chaves diferentes são duas notas diferentes: aí não pergunta.
  SELECT md5(string_agg(k || ':' || trim_scale(q)::text, '|' ORDER BY k)) INTO v_itens_chave
  FROM (
    SELECT public.estoque_chave_produto(i->>'produto_nome') AS k, sum((i->>'quantidade')::numeric) AS q
    FROM jsonb_array_elements(v_itens) i GROUP BY 1
  ) s;
  IF NOT coalesce(p_confirmar_parecida, false) THEN
    SELECT * INTO v_ant FROM public.estoque_notas_entrada n
    WHERE n.org_id = p_org AND n.itens_chave = v_itens_chave
      AND (n.chave_acesso IS NULL OR v_chave IS NULL)
      AND (
        ((n.fornecedor_doc = v_doc OR public.estoque_chave_produto(n.fornecedor) = v_forn_nome)
          AND (n.numero = v_numero OR n.data_nota = v_data))
        OR (n.numero = v_numero AND n.data_nota = v_data)
      )
    ORDER BY n.created_at DESC LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION 'estoque_nota:parecida' USING DETAIL = jsonb_build_object(
        'numero', v_ant.numero, 'fornecedor', v_ant.fornecedor, 'entrou_em', v_ant.created_at)::text;
    END IF;
  END IF;

  INSERT INTO public.estoque_notas_entrada
    (org_id, chave_acesso, numero, fornecedor, fornecedor_doc, data_nota, valor_total, origem, itens_chave, created_by)
  VALUES (p_org, v_chave, v_numero, v_forn, v_doc, v_data, nullif(p_nota->>'valor_total', '')::numeric, v_origem, v_itens_chave, auth.uid())
  RETURNING id INTO v_nota;

  -- Texto lido da foto fica guardado para consulta, como antes.
  IF v_origem = 'ocr' THEN
    INSERT INTO public.ocr_notas (org_id, raw_text, parsed, created_by)
    VALUES (p_org, left(p_nota->>'texto', 20000), (p_nota - 'texto') || jsonb_build_object('itens', p_itens), auth.uid())
    RETURNING id INTO v_ocr;
  END IF;

  FOR x IN SELECT value FROM jsonb_array_elements(v_itens) LOOP
    INSERT INTO public.estoque_entradas
      (org_id, produto_nome, quantidade, valor_unitario, valor_total, fornecedor, data_entrada,
       data_validade, lote, origem, ocr_nota_id, nota_id, created_by)
    VALUES (
      p_org, x->>'produto_nome', (x->>'quantidade')::numeric,
      nullif(x->>'valor_unitario', '')::numeric, nullif(x->>'valor_total', '')::numeric,
      v_forn, coalesce(v_data, current_date),
      nullif(x->>'data_validade', '')::date, nullif(btrim(coalesce(x->>'lote', '')), ''),
      v_origem, v_ocr, v_nota, auth.uid())
    RETURNING * INTO v_linha;
    v_entradas := v_entradas || jsonb_build_array(to_jsonb(v_linha));

    -- Lembra os códigos: na próxima nota o produto é reconhecido sozinho.
    v_cod := nullif(btrim(coalesce(x->>'codigo_barras', '')), '');
    IF v_cod IS NOT NULL THEN
      INSERT INTO public.estoque_produto_codigos (org_id, produto_id, tipo, codigo)
      VALUES (p_org, (x->>'produto_id')::uuid, 'barras', v_cod)
      ON CONFLICT (org_id, tipo, fornecedor_chave, codigo)
        DO UPDATE SET produto_id = EXCLUDED.produto_id, updated_at = now();
    END IF;
    v_cod := nullif(btrim(coalesce(x->>'codigo_fornecedor', '')), '');
    IF v_cod IS NOT NULL AND v_forn_chave <> '' THEN
      INSERT INTO public.estoque_produto_codigos (org_id, produto_id, tipo, fornecedor_chave, fornecedor_nome, codigo)
      VALUES (p_org, (x->>'produto_id')::uuid, 'fornecedor', v_forn_chave, v_forn_nome, v_cod)
      ON CONFLICT (org_id, tipo, fornecedor_chave, codigo)
        DO UPDATE SET produto_id = EXCLUDED.produto_id, fornecedor_nome = EXCLUDED.fornecedor_nome, updated_at = now();
    END IF;

    -- Lembra a embalagem só quando a pessoa respondeu quantas unidades vêm.
    v_unid := upper(btrim(coalesce(x->>'unidade_nota', '')));
    IF (x->>'lembrar_embalagem')::boolean IS TRUE THEN
      INSERT INTO public.estoque_produto_embalagens
        (org_id, produto_id, fornecedor_chave, fornecedor_nome, codigo, unidade_nota, fator)
      VALUES (p_org, (x->>'produto_id')::uuid, v_forn_chave, v_forn_nome, coalesce(v_cod, ''), v_unid, (x->>'fator')::numeric)
      ON CONFLICT (org_id, produto_id, fornecedor_chave, codigo, unidade_nota)
        DO UPDATE SET fator = EXCLUDED.fator, fornecedor_nome = EXCLUDED.fornecedor_nome, updated_at = now();
    END IF;
  END LOOP;

  RETURN jsonb_build_object('nota_id', v_nota, 'entradas', v_entradas);
END;
$func$;

REVOKE ALL ON FUNCTION public.estoque_entrada_nota(uuid, jsonb, jsonb, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.estoque_entrada_nota(uuid, jsonb, jsonb, boolean) TO authenticated;
