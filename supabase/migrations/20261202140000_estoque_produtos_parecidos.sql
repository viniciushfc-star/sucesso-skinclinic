-- Migration gerada a partir de supabase/supabase-estoque-produtos-parecidos-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- Estoque: produtos parecidos, apelidos e pendências de validade.
--   apelidos         nomes que o gestor confirmou serem este produto
--                    (ex.: como vem escrito na nota). Entram sozinhos depois.
--   distintos        nomes que o gestor disse serem OUTRO produto (não pergunta de novo).
--   controla_validade  false = produto sem validade (não fica pendente).
--   estoque_juntar_produtos  junta dois produtos do cadastro num só: entradas,
--                    baixas, fichas de procedimento, protocolos e avaliações passam
--                    para o produto que fica; o outro vira apelido.
-- Depende de supabase-estoque-baixa-unica-colar.sql (função estoque_chave_produto).
-- Rodar este script só acrescenta ao cadastro os produtos que já têm entrada
-- (não muda entradas nem baixas). Ao juntar dois produtos (botão no app),
-- se a mesma sessão tiver baixado os dois nomes, as duas linhas viram uma só com a
-- quantidade somada — nada de quantidade se perde. Tudo numa transação: se algo
-- falhar, nada muda. Cole no SQL Editor e rode. Pode rodar de novo.
-- ============================================================

ALTER TABLE public.estoque_produtos ADD COLUMN IF NOT EXISTS apelidos text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.estoque_produtos ADD COLUMN IF NOT EXISTS distintos text[] NOT NULL DEFAULT '{}';
ALTER TABLE public.estoque_produtos ADD COLUMN IF NOT EXISTS controla_validade boolean NOT NULL DEFAULT true;

-- Um cadastro por produto na clínica, comparando o nome pela chave.
DO $$
DECLARE
  v integer;
BEGIN
  SELECT count(*) INTO v FROM (
    SELECT 1 FROM public.estoque_produtos
    GROUP BY org_id, public.estoque_chave_produto(nome)
    HAVING count(*) > 1
  ) x;
  IF v > 0 THEN
    RAISE EXCEPTION 'Há % produtos cadastrados em dobro (mesmo nome com grafia diferente). Junte-os pela tela de Estoque antes; nada foi alterado.', v;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_produtos_org_chave
  ON public.estoque_produtos (org_id, public.estoque_chave_produto(nome));

-- Produtos que só existiam nas entradas (lançadas antes do cadastro automático)
-- entram no cadastro, um por nome. Não mexe nas entradas.
INSERT INTO public.estoque_produtos (org_id, nome)
SELECT DISTINCT ON (e.org_id, public.estoque_chave_produto(e.produto_nome))
  e.org_id, btrim(e.produto_nome)
FROM public.estoque_entradas e
WHERE btrim(coalesce(e.produto_nome, '')) <> ''
ORDER BY e.org_id, public.estoque_chave_produto(e.produto_nome), e.created_at
ON CONFLICT DO NOTHING;

-- Junta p_juntar em p_manter. Roda com as permissões de quem chama (RLS vale).
DROP FUNCTION IF EXISTS public.estoque_juntar_produtos(uuid, uuid);
CREATE FUNCTION public.estoque_juntar_produtos(p_manter uuid, p_juntar uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $func$
DECLARE
  v_m public.estoque_produtos%ROWTYPE;
  v_j public.estoque_produtos%ROWTYPE;
  v_chaves text[];
  v_entradas integer := 0;
  v_baixas integer := 0;
  v_fichas integer := 0;
  r record;
BEGIN
  IF p_manter IS NULL OR p_juntar IS NULL OR p_manter = p_juntar THEN
    RAISE EXCEPTION 'Escolha dois produtos diferentes para juntar.';
  END IF;
  SELECT * INTO v_m FROM public.estoque_produtos WHERE id = p_manter FOR UPDATE;
  SELECT * INTO v_j FROM public.estoque_produtos WHERE id = p_juntar FOR UPDATE;
  IF v_m.id IS NULL OR v_j.id IS NULL THEN
    RAISE EXCEPTION 'Produto não encontrado nesta clínica.';
  END IF;
  IF v_m.org_id <> v_j.org_id THEN
    RAISE EXCEPTION 'Os produtos são de clínicas diferentes.';
  END IF;

  -- Todos os nomes que passam a ser o produto que fica.
  SELECT array_agg(DISTINCT k) INTO v_chaves FROM (
    SELECT public.estoque_chave_produto(v_j.nome) AS k
    UNION SELECT public.estoque_chave_produto(a) FROM unnest(v_j.apelidos) a
  ) x WHERE k <> '';

  -- Entradas: só troca o nome.
  UPDATE public.estoque_entradas SET produto_nome = v_m.nome
  WHERE org_id = v_m.org_id AND public.estoque_chave_produto(produto_nome) = ANY (v_chaves);
  GET DIAGNOSTICS v_entradas = ROW_COUNT;

  -- Baixas: se a mesma sessão baixou os dois nomes, soma na linha que fica.
  FOR r IN
    SELECT j.id AS id_j, j.quantidade AS qtd_j, m.id AS id_m
    FROM public.estoque_consumo j
    JOIN public.estoque_consumo m
      ON m.org_id = j.org_id AND m.tipo = j.tipo AND m.tipo = 'estimado'
     AND public.estoque_chave_produto(m.produto_nome) = public.estoque_chave_produto(v_m.nome)
     AND (
       (j.protocolo_aplicado_id IS NOT NULL AND m.protocolo_aplicado_id = j.protocolo_aplicado_id)
       OR (j.protocolo_aplicado_id IS NULL AND m.protocolo_aplicado_id IS NULL AND j.agenda_id IS NOT NULL AND m.agenda_id = j.agenda_id)
     )
    WHERE j.org_id = v_m.org_id AND public.estoque_chave_produto(j.produto_nome) = ANY (v_chaves)
  LOOP
    UPDATE public.estoque_consumo SET quantidade = quantidade + r.qtd_j WHERE id = r.id_m;
    DELETE FROM public.estoque_consumo WHERE id = r.id_j;
  END LOOP;
  UPDATE public.estoque_consumo SET produto_nome = v_m.nome
  WHERE org_id = v_m.org_id AND public.estoque_chave_produto(produto_nome) = ANY (v_chaves);
  GET DIAGNOSTICS v_baixas = ROW_COUNT;

  -- Materiais da ficha do procedimento: mesmo procedimento com os dois nomes → soma.
  FOR r IN
    SELECT j.id AS id_j, j.quantity_used AS qtd_j, m.id AS id_m
    FROM public.procedure_stock_usage j
    JOIN public.procedure_stock_usage m
      ON m.procedure_id = j.procedure_id
     AND public.estoque_chave_produto(m.item_ref) = public.estoque_chave_produto(v_m.nome)
    WHERE j.org_id = v_m.org_id AND public.estoque_chave_produto(j.item_ref) = ANY (v_chaves)
  LOOP
    UPDATE public.procedure_stock_usage SET quantity_used = quantity_used + r.qtd_j WHERE id = r.id_m;
    DELETE FROM public.procedure_stock_usage WHERE id = r.id_j;
  END LOOP;
  UPDATE public.procedure_stock_usage SET item_ref = v_m.nome
  WHERE org_id = v_m.org_id AND public.estoque_chave_produto(item_ref) = ANY (v_chaves);
  GET DIAGNOSTICS v_fichas = ROW_COUNT;

  -- Descartáveis do protocolo: mesmo protocolo com os dois nomes → soma.
  IF to_regclass('public.protocolos_descartaveis') IS NOT NULL THEN
    FOR r IN
      SELECT j.id AS id_j, j.quantidade AS qtd_j, m.id AS id_m
      FROM public.protocolos_descartaveis j
      JOIN public.protocolos p ON p.id = j.protocolo_id AND p.org_id = v_m.org_id
      JOIN public.protocolos_descartaveis m
        ON m.protocolo_id = j.protocolo_id
       AND public.estoque_chave_produto(m.produto_nome) = public.estoque_chave_produto(v_m.nome)
      WHERE public.estoque_chave_produto(j.produto_nome) = ANY (v_chaves)
    LOOP
      UPDATE public.protocolos_descartaveis SET quantidade = quantidade + r.qtd_j WHERE id = r.id_m;
      DELETE FROM public.protocolos_descartaveis WHERE id = r.id_j;
    END LOOP;
    UPDATE public.protocolos_descartaveis d SET produto_nome = v_m.nome
    FROM public.protocolos p
    WHERE p.id = d.protocolo_id AND p.org_id = v_m.org_id
      AND public.estoque_chave_produto(d.produto_nome) = ANY (v_chaves);
  END IF;

  -- Avaliações do produto.
  IF to_regclass('public.produto_avaliacoes') IS NOT NULL THEN
    UPDATE public.produto_avaliacoes SET produto_nome = v_m.nome
    WHERE org_id = v_m.org_id AND public.estoque_chave_produto(produto_nome) = ANY (v_chaves);
  END IF;

  -- O produto que fica guarda os nomes do outro como apelido; o outro sai do cadastro.
  UPDATE public.estoque_produtos SET
    apelidos = ARRAY(SELECT DISTINCT unnest(v_m.apelidos || v_j.apelidos || ARRAY[v_j.nome])),
    distintos = ARRAY(SELECT DISTINCT unnest(v_m.distintos || v_j.distintos)),
    quantidade_minima = coalesce(v_m.quantidade_minima, v_j.quantidade_minima),
    updated_at = now()
  WHERE id = v_m.id;
  DELETE FROM public.estoque_produtos WHERE id = v_j.id;

  RETURN jsonb_build_object('entradas', v_entradas, 'baixas', v_baixas, 'fichas', v_fichas, 'produto', v_m.nome);
END;
$func$;

REVOKE ALL ON FUNCTION public.estoque_juntar_produtos(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.estoque_juntar_produtos(uuid, uuid) TO authenticated;
