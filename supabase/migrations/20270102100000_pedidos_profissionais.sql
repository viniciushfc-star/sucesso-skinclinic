-- Migration gerada a partir de supabase/supabase-pedidos-profissionais-colar.sql (entrou no projeto em 2026-12-29).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Aplicado no banco em 2026-12-29 (pelo MCP do Supabase, migration pedidos_profissionais).
-- ============================================================
-- Pedidos de profissionais, etapa 1 (lote 169).
-- Profissional de fora compra produtos da clínica por um link próprio.
--   1) Produto só aparece no portal quando a clínica libera (padrão: desligado).
--   2) Compradoras, links (só o hash), pedidos, itens, separação, fotos e auditoria.
--   3) Estoque baixa uma vez, na conferência; cancelamento depois disso devolve com registro.
--   4) Conta a receber no nome da compradora, sem usar a ficha de paciente (client_id fica vazio).
-- Acesso: ninguém lê nem grava direto (nem visitante, nem equipe, nem contador).
-- Tudo passa pelo servidor, que confere o login ou o link antes.
-- Não muda dados. Pode rodar de novo.
-- ============================================================

-- ---------- Produto: liberado um a um ----------
ALTER TABLE public.estoque_produtos ADD COLUMN IF NOT EXISTS liberado_profissional boolean NOT NULL DEFAULT false;

-- Quem mexe no estoque pelo app não liga a venda por acidente: só o servidor muda esta coluna.
CREATE OR REPLACE FUNCTION public.pedprof_protege_liberacao()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF coalesce(auth.role(), '') IN ('authenticated', 'anon') THEN
    IF TG_OP = 'INSERT' THEN NEW.liberado_profissional := false;
    ELSE NEW.liberado_profissional := OLD.liberado_profissional;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_pedprof_protege_liberacao ON public.estoque_produtos;
CREATE TRIGGER trg_pedprof_protege_liberacao BEFORE INSERT OR UPDATE ON public.estoque_produtos
  FOR EACH ROW EXECUTE FUNCTION public.pedprof_protege_liberacao();

-- ---------- Tabelas ----------
CREATE TABLE IF NOT EXISTS public.compradoras_profissionais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  nome text NOT NULL CHECK (btrim(nome) <> ''),
  telefone text,
  email text,
  documento text,
  registro_profissional text,
  endereco text,
  observacao text,
  status text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'aprovada', 'bloqueada')),
  aprovada_por uuid,
  aprovada_em timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_compradoras_prof_org ON public.compradoras_profissionais (org_id, nome);

CREATE TABLE IF NOT EXISTS public.compradora_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  compradora_id uuid NOT NULL REFERENCES public.compradoras_profissionais(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_compradora_links_comp ON public.compradora_links (compradora_id);

-- Sem CASCADE de propósito: pedido com histórico não some junto com outro cadastro.
CREATE TABLE IF NOT EXISTS public.pedidos_profissionais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  compradora_id uuid NOT NULL REFERENCES public.compradoras_profissionais(id),
  numero integer NOT NULL,
  chave_envio uuid NOT NULL,
  origem text NOT NULL DEFAULT 'portal',
  status text NOT NULL DEFAULT 'recebido'
    CHECK (status IN ('recebido', 'em_separacao', 'conferido', 'enviado', 'entregue', 'cancelado')),
  total numeric NOT NULL CHECK (total >= 0),
  valor_conferido numeric,
  observacao text,
  versao integer NOT NULL DEFAULT 0,
  separado_por uuid,
  conferido_por uuid,
  conferido_em timestamptz,
  diferencas jsonb NOT NULL DEFAULT '[]'::jsonb,
  motivo_liberacao text,
  enviado_por uuid,
  enviado_em timestamptz,
  envio_info text,
  entregue_em timestamptz,
  reclamacao_tipo text CHECK (reclamacao_tipo IN ('falta', 'errado', 'avaria', 'outro')),
  reclamacao_texto text,
  reclamacao_em timestamptz,
  reclamacao_resolvida_em timestamptz,
  cancelado_em timestamptz,
  cancelado_motivo text,
  estoque_devolvido_em timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, numero),
  UNIQUE (compradora_id, chave_envio)
);
CREATE INDEX IF NOT EXISTS idx_pedidos_prof_org_status ON public.pedidos_profissionais (org_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.pedido_profissional_itens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  pedido_id uuid NOT NULL REFERENCES public.pedidos_profissionais(id),
  produto_id uuid REFERENCES public.estoque_produtos(id) ON DELETE SET NULL,
  produto_nome text NOT NULL,
  unidade text,
  preco_unitario numeric NOT NULL CHECK (preco_unitario > 0),
  quantidade integer NOT NULL CHECK (quantidade BETWEEN 1 AND 999)
);
CREATE INDEX IF NOT EXISTS idx_pedido_prof_itens_pedido ON public.pedido_profissional_itens (pedido_id);

-- Uma linha por item e lote. item_id vazio = produto que não estava no pedido.
CREATE TABLE IF NOT EXISTS public.pedido_profissional_separacao (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  pedido_id uuid NOT NULL REFERENCES public.pedidos_profissionais(id),
  item_id uuid REFERENCES public.pedido_profissional_itens(id),
  produto_id uuid REFERENCES public.estoque_produtos(id) ON DELETE SET NULL,
  produto_nome text NOT NULL,
  quantidade integer NOT NULL CHECK (quantidade BETWEEN 1 AND 9999),
  lote text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pedido_prof_sep_pedido ON public.pedido_profissional_separacao (pedido_id);

CREATE TABLE IF NOT EXISTS public.pedido_profissional_fotos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  pedido_id uuid NOT NULL REFERENCES public.pedidos_profissionais(id),
  caminho text NOT NULL UNIQUE,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pedido_prof_fotos_pedido ON public.pedido_profissional_fotos (pedido_id);

CREATE TABLE IF NOT EXISTS public.pedido_profissional_eventos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id uuid NOT NULL,
  pedido_id uuid NOT NULL REFERENCES public.pedidos_profissionais(id),
  tipo text NOT NULL,
  de_status text,
  para_status text,
  ator_tipo text NOT NULL CHECK (ator_tipo IN ('equipe', 'compradora')),
  ator_id uuid,
  ator_nome text NOT NULL,
  detalhes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_pedido_prof_eventos_pedido ON public.pedido_profissional_eventos (pedido_id, id);

-- ---------- Ligações com estoque e contas a receber ----------
ALTER TABLE public.estoque_consumo ADD COLUMN IF NOT EXISTS pedido_profissional_id uuid REFERENCES public.pedidos_profissionais(id);
ALTER TABLE public.estoque_consumo ADD COLUMN IF NOT EXISTS pedido_separacao_id uuid REFERENCES public.pedido_profissional_separacao(id);
-- Cada linha separada baixa no máximo uma vez e volta no máximo uma vez (devolução = quantidade negativa).
CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_consumo_pedido_sep
  ON public.estoque_consumo (pedido_separacao_id, (quantidade > 0)) WHERE pedido_separacao_id IS NOT NULL;

ALTER TABLE public.contas_a_receber ADD COLUMN IF NOT EXISTS pedido_profissional_id uuid REFERENCES public.pedidos_profissionais(id);
ALTER TABLE public.contas_a_receber ADD COLUMN IF NOT EXISTS devedor_nome text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_contas_receber_pedido_prof
  ON public.contas_a_receber (pedido_profissional_id) WHERE pedido_profissional_id IS NOT NULL;

-- ---------- Trancas: só o servidor entra ----------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['compradoras_profissionais', 'compradora_links', 'pedidos_profissionais',
    'pedido_profissional_itens', 'pedido_profissional_separacao', 'pedido_profissional_fotos', 'pedido_profissional_eventos']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
END;
$$;

-- Fotos da separação: balde privado, sem política (ninguém acessa pelo navegador; o servidor assina o link).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('pedidos-fotos', 'pedidos-fotos', false, 3145728, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 3145728, allowed_mime_types = ARRAY['image/jpeg'];

-- ---------- Auditoria que não se altera nem se apaga (vale até para o servidor) ----------
CREATE OR REPLACE FUNCTION public.pedprof_imutavel()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'pedprof:registro_imutavel';
END;
$$;
DROP TRIGGER IF EXISTS trg_pedprof_eventos_imutavel ON public.pedido_profissional_eventos;
CREATE TRIGGER trg_pedprof_eventos_imutavel BEFORE UPDATE OR DELETE ON public.pedido_profissional_eventos
  FOR EACH ROW EXECUTE FUNCTION public.pedprof_imutavel();
DROP TRIGGER IF EXISTS trg_pedprof_eventos_truncate ON public.pedido_profissional_eventos;
CREATE TRIGGER trg_pedprof_eventos_truncate BEFORE TRUNCATE ON public.pedido_profissional_eventos
  FOR EACH STATEMENT EXECUTE FUNCTION public.pedprof_imutavel();
DROP TRIGGER IF EXISTS trg_pedprof_fotos_imutavel ON public.pedido_profissional_fotos;
CREATE TRIGGER trg_pedprof_fotos_imutavel BEFORE UPDATE OR DELETE ON public.pedido_profissional_fotos
  FOR EACH ROW EXECUTE FUNCTION public.pedprof_imutavel();
DROP TRIGGER IF EXISTS trg_pedprof_fotos_truncate ON public.pedido_profissional_fotos;
CREATE TRIGGER trg_pedprof_fotos_truncate BEFORE TRUNCATE ON public.pedido_profissional_fotos
  FOR EACH STATEMENT EXECUTE FUNCTION public.pedprof_imutavel();

-- Itens: preço, nome e quantidade congelados. Separação: congelada depois da conferência.
-- Única mudança aceita: o produto sair do cadastro (produto_id vira vazio).
CREATE OR REPLACE FUNCTION public.pedprof_congelado()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.produto_id IS NULL
     AND (to_jsonb(NEW) - 'produto_id') = (to_jsonb(OLD) - 'produto_id') THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'pedido_profissional_separacao' AND NOT EXISTS (
    SELECT 1 FROM public.pedidos_profissionais p WHERE p.id = OLD.pedido_id AND p.status <> 'em_separacao'
  ) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'pedprof:registro_imutavel';
END;
$$;
DROP TRIGGER IF EXISTS trg_pedprof_itens_congelado ON public.pedido_profissional_itens;
CREATE TRIGGER trg_pedprof_itens_congelado BEFORE UPDATE OR DELETE ON public.pedido_profissional_itens
  FOR EACH ROW EXECUTE FUNCTION public.pedprof_congelado();
DROP TRIGGER IF EXISTS trg_pedprof_sep_congelado ON public.pedido_profissional_separacao;
CREATE TRIGGER trg_pedprof_sep_congelado BEFORE UPDATE OR DELETE ON public.pedido_profissional_separacao
  FOR EACH ROW EXECUTE FUNCTION public.pedprof_congelado();

CREATE OR REPLACE FUNCTION public.pedprof_protege_pedido()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'pedprof:registro_imutavel'; END IF;
  IF (NEW.id, NEW.org_id, NEW.compradora_id, NEW.numero, NEW.total, NEW.chave_envio, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.org_id, OLD.compradora_id, OLD.numero, OLD.total, OLD.chave_envio, OLD.created_at) THEN
    RAISE EXCEPTION 'pedprof:registro_imutavel';
  END IF;
  IF OLD.conferido_em IS NOT NULL AND
     (NEW.conferido_em, NEW.conferido_por, NEW.diferencas, NEW.motivo_liberacao, NEW.valor_conferido)
     IS DISTINCT FROM (OLD.conferido_em, OLD.conferido_por, OLD.diferencas, OLD.motivo_liberacao, OLD.valor_conferido) THEN
    RAISE EXCEPTION 'pedprof:registro_imutavel';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_pedprof_protege_pedido ON public.pedidos_profissionais;
CREATE TRIGGER trg_pedprof_protege_pedido BEFORE UPDATE OR DELETE ON public.pedidos_profissionais
  FOR EACH ROW EXECUTE FUNCTION public.pedprof_protege_pedido();

-- ---------- Funções (só o servidor executa) ----------

-- Trava a linha do pedido desta clínica até o fim da operação.
CREATE OR REPLACE FUNCTION public.pedprof_travar(p_org uuid, p_pedido uuid)
RETURNS public.pedidos_profissionais LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v public.pedidos_profissionais;
BEGIN
  SELECT * INTO v FROM public.pedidos_profissionais WHERE id = p_pedido AND org_id = p_org FOR UPDATE;
  IF v.id IS NULL THEN RAISE EXCEPTION 'pedprof:pedido_nao_encontrado'; END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.pedprof_evento(
  p_ped public.pedidos_profissionais, p_tipo text, p_para text, p_ator_tipo text, p_ator uuid, p_nome text, p_detalhes jsonb)
RETURNS void LANGUAGE sql SET search_path = public AS $$
  INSERT INTO public.pedido_profissional_eventos (org_id, pedido_id, tipo, de_status, para_status, ator_tipo, ator_id, ator_nome, detalhes)
  VALUES (p_ped.org_id, p_ped.id, p_tipo, p_ped.status, coalesce(p_para, p_ped.status), p_ator_tipo, p_ator,
          coalesce(nullif(btrim(p_nome), ''), 'Sem nome'), coalesce(p_detalhes, '{}'::jsonb));
$$;

-- Nome do produto no estoque hoje (o cadastro pode ter sido renomeado ou juntado com outro).
CREATE OR REPLACE FUNCTION public.pedprof_nome_estoque(p_org uuid, p_produto uuid, p_nome text)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(
    (SELECT nome FROM public.estoque_produtos WHERE id = p_produto AND org_id = p_org),
    (SELECT nome FROM public.estoque_produtos
      WHERE org_id = p_org AND (public.estoque_chave_produto(nome) = public.estoque_chave_produto(p_nome)
        OR EXISTS (SELECT 1 FROM unnest(apelidos) a WHERE public.estoque_chave_produto(a) = public.estoque_chave_produto(p_nome)))
      ORDER BY created_at LIMIT 1),
    p_nome);
$$;

-- Pedido novo. O preço sai do cadastro; o total visto serve só para avisar que mudou.
CREATE OR REPLACE FUNCTION public.pedprof_criar(
  p_org uuid, p_compradora uuid, p_chave uuid, p_itens jsonb, p_total_visto numeric, p_observacao text)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_comp public.compradoras_profissionais;
  v_ped public.pedidos_profissionais;
  v_pedidos integer;
  v_validos integer;
  v_total numeric;
BEGIN
  SELECT * INTO v_comp FROM public.compradoras_profissionais WHERE id = p_compradora AND org_id = p_org FOR SHARE;
  IF v_comp.id IS NULL OR v_comp.status <> 'aprovada' THEN RAISE EXCEPTION 'pedprof:nao_autorizada'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('pedprof:' || p_org::text, 0));

  -- Toque duplo ou internet ruim: o mesmo envio devolve o mesmo pedido.
  SELECT * INTO v_ped FROM public.pedidos_profissionais WHERE compradora_id = p_compradora AND chave_envio = p_chave;
  IF v_ped.id IS NOT NULL THEN
    RETURN jsonb_build_object('id', v_ped.id, 'numero', v_ped.numero, 'total', v_ped.total, 'repetido', true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = p_org AND vende_para_profissional) THEN
    RAISE EXCEPTION 'pedprof:venda_desligada';
  END IF;

  PERFORM 1 FROM public.estoque_produtos
   WHERE org_id = p_org AND id IN (SELECT (x->>'produto_id')::uuid FROM jsonb_array_elements(p_itens) x)
   ORDER BY id FOR SHARE;

  SELECT count(*), count(p.id), sum(round(p.preco_profissional, 2) * i.qtd)
    INTO v_pedidos, v_validos, v_total
    FROM (SELECT (x->>'produto_id')::uuid AS produto_id, sum((x->>'quantidade')::integer) AS qtd
            FROM jsonb_array_elements(p_itens) x GROUP BY 1) i
    LEFT JOIN public.estoque_produtos p
      ON p.id = i.produto_id AND p.org_id = p_org AND p.ativo AND p.liberado_profissional AND round(p.preco_profissional, 2) > 0
     AND i.qtd BETWEEN 1 AND 999;
  IF v_pedidos = 0 OR v_pedidos > 100 THEN RAISE EXCEPTION 'pedprof:carrinho_invalido'; END IF;
  IF v_validos <> v_pedidos THEN RAISE EXCEPTION 'pedprof:produto_indisponivel'; END IF;
  IF p_total_visto IS DISTINCT FROM v_total THEN RAISE EXCEPTION 'pedprof:preco_mudou'; END IF;

  INSERT INTO public.pedidos_profissionais (org_id, compradora_id, numero, chave_envio, total, observacao)
  VALUES (p_org, p_compradora,
          (SELECT coalesce(max(numero), 0) + 1 FROM public.pedidos_profissionais WHERE org_id = p_org),
          p_chave, v_total, nullif(btrim(left(p_observacao, 1000)), ''))
  RETURNING * INTO v_ped;

  INSERT INTO public.pedido_profissional_itens (org_id, pedido_id, produto_id, produto_nome, unidade, preco_unitario, quantidade)
  SELECT p_org, v_ped.id, p.id, p.nome, p.unidade, round(p.preco_profissional, 2), i.qtd
    FROM (SELECT (x->>'produto_id')::uuid AS produto_id, sum((x->>'quantidade')::integer) AS qtd
            FROM jsonb_array_elements(p_itens) x GROUP BY 1) i
    JOIN public.estoque_produtos p ON p.id = i.produto_id AND p.org_id = p_org;

  INSERT INTO public.pedido_profissional_eventos (org_id, pedido_id, tipo, para_status, ator_tipo, ator_id, ator_nome, detalhes)
  VALUES (p_org, v_ped.id, 'criado', 'recebido', 'compradora', v_comp.id, v_comp.nome, jsonb_build_object('total', v_total));
  RETURN jsonb_build_object('id', v_ped.id, 'numero', v_ped.numero, 'total', v_total, 'repetido', false);
END;
$$;

CREATE OR REPLACE FUNCTION public.pedprof_iniciar(p_org uuid, p_pedido uuid, p_user uuid, p_nome text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v public.pedidos_profissionais := public.pedprof_travar(p_org, p_pedido);
BEGIN
  IF v.status = 'em_separacao' THEN RETURN; END IF;
  IF v.status <> 'recebido' THEN RAISE EXCEPTION 'pedprof:situacao_invalida'; END IF;
  UPDATE public.pedidos_profissionais SET status = 'em_separacao', separado_por = p_user WHERE id = v.id;
  PERFORM public.pedprof_evento(v, 'separacao_iniciada', 'em_separacao', 'equipe', p_user, p_nome, NULL);
END;
$$;

-- Guarda a separação inteira. Linhas: [{item_id | produto_id, quantidade, lote}].
CREATE OR REPLACE FUNCTION public.pedprof_separar(
  p_org uuid, p_pedido uuid, p_user uuid, p_nome text, p_versao integer, p_linhas jsonb)
RETURNS integer LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v public.pedidos_profissionais := public.pedprof_travar(p_org, p_pedido);
  v_linhas integer;
  v_gravadas integer;
BEGIN
  IF v.status <> 'em_separacao' THEN RAISE EXCEPTION 'pedprof:situacao_invalida'; END IF;
  IF v.versao <> p_versao THEN RAISE EXCEPTION 'pedprof:outra_pessoa_mudou'; END IF;
  DELETE FROM public.pedido_profissional_separacao WHERE pedido_id = v.id;
  v_linhas := jsonb_array_length(p_linhas);
  INSERT INTO public.pedido_profissional_separacao (org_id, pedido_id, item_id, produto_id, produto_nome, quantidade, lote)
  SELECT p_org, v.id, i.id, coalesce(i.produto_id, p.id), coalesce(i.produto_nome, p.nome),
         (x->>'quantidade')::integer, nullif(btrim(left(x->>'lote', 80)), '')
    FROM jsonb_array_elements(p_linhas) x
    LEFT JOIN public.pedido_profissional_itens i ON i.id = (x->>'item_id')::uuid AND i.pedido_id = v.id
    LEFT JOIN public.estoque_produtos p ON x->>'item_id' IS NULL AND p.id = (x->>'produto_id')::uuid AND p.org_id = p_org
   WHERE i.id IS NOT NULL OR p.id IS NOT NULL;
  GET DIAGNOSTICS v_gravadas = ROW_COUNT;
  IF v_gravadas <> v_linhas THEN RAISE EXCEPTION 'pedprof:item_invalido'; END IF;
  UPDATE public.pedidos_profissionais SET versao = versao + 1, separado_por = p_user WHERE id = v.id;
  PERFORM public.pedprof_evento(v, 'separacao_salva', NULL, 'equipe', p_user, p_nome, jsonb_build_object('linhas', (
    SELECT coalesce(jsonb_agg(jsonb_build_object('produto', produto_nome, 'quantidade', quantidade, 'lote', lote, 'fora_do_pedido', item_id IS NULL)), '[]'::jsonb)
      FROM public.pedido_profissional_separacao WHERE pedido_id = v.id)));
  RETURN v.versao + 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.pedprof_foto(p_org uuid, p_pedido uuid, p_user uuid, p_nome text, p_caminho text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v public.pedidos_profissionais := public.pedprof_travar(p_org, p_pedido);
BEGIN
  IF v.status NOT IN ('em_separacao', 'conferido') THEN RAISE EXCEPTION 'pedprof:situacao_invalida'; END IF;
  IF p_caminho NOT LIKE p_org::text || '/' || p_pedido::text || '/%' THEN RAISE EXCEPTION 'pedprof:foto_invalida'; END IF;
  IF (SELECT count(*) FROM public.pedido_profissional_fotos WHERE pedido_id = v.id) >= 12 THEN
    RAISE EXCEPTION 'pedprof:muitas_fotos';
  END IF;
  INSERT INTO public.pedido_profissional_fotos (org_id, pedido_id, caminho, created_by) VALUES (p_org, v.id, p_caminho, p_user);
  PERFORM public.pedprof_evento(v, 'foto', NULL, 'equipe', p_user, p_nome, jsonb_build_object('caminho', p_caminho));
END;
$$;

-- Conferência: única hora em que o estoque baixa. A linha travada + situação impedem a segunda vez.
-- p_versao garante que as diferenças foram calculadas sobre a separação que está gravada.
CREATE OR REPLACE FUNCTION public.pedprof_conferir(
  p_org uuid, p_pedido uuid, p_user uuid, p_nome text, p_versao integer, p_diferencas jsonb, p_motivo text, p_vencimento date)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v public.pedidos_profissionais := public.pedprof_travar(p_org, p_pedido);
  v_motivo text := nullif(btrim(left(p_motivo, 1000)), '');
  v_dif jsonb := coalesce(p_diferencas, '[]'::jsonb);
  v_valor numeric;
  v_comp text;
BEGIN
  IF v.conferido_em IS NOT NULL THEN RAISE EXCEPTION 'pedprof:ja_conferido'; END IF;
  IF v.status <> 'em_separacao' THEN RAISE EXCEPTION 'pedprof:situacao_invalida'; END IF;
  IF v.versao <> p_versao THEN RAISE EXCEPTION 'pedprof:outra_pessoa_mudou'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pedido_profissional_separacao WHERE pedido_id = v.id) THEN
    RAISE EXCEPTION 'pedprof:nada_separado';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pedido_profissional_fotos WHERE pedido_id = v.id) THEN
    RAISE EXCEPTION 'pedprof:foto_obrigatoria';
  END IF;
  -- Conta de novo aqui: falta, sobra ou item fora do pedido só passam com motivo escrito.
  IF length(coalesce(v_motivo, '')) < 5 AND (
       jsonb_array_length(v_dif) > 0
       OR EXISTS (SELECT 1 FROM public.pedido_profissional_separacao WHERE pedido_id = v.id AND item_id IS NULL)
       OR EXISTS (SELECT 1 FROM public.pedido_profissional_itens i WHERE i.pedido_id = v.id AND i.quantidade <>
            (SELECT coalesce(sum(s.quantidade), 0) FROM public.pedido_profissional_separacao s WHERE s.item_id = i.id))
     ) THEN
    RAISE EXCEPTION 'pedprof:motivo_obrigatorio';
  END IF;

  INSERT INTO public.estoque_consumo (org_id, produto_nome, quantidade, tipo, lote, motivo, created_by, pedido_profissional_id, pedido_separacao_id)
  SELECT p_org, public.pedprof_nome_estoque(p_org, s.produto_id, s.produto_nome), s.quantidade, 'ajuste', s.lote,
         'Pedido de profissional nº ' || v.numero, p_user, v.id, s.id
    FROM public.pedido_profissional_separacao s WHERE s.pedido_id = v.id;

  -- Cobra só o que vai na caixa, e nunca mais do que foi pedido.
  SELECT coalesce(sum(i.preco_unitario * least(i.quantidade,
           (SELECT coalesce(sum(s.quantidade), 0) FROM public.pedido_profissional_separacao s WHERE s.item_id = i.id))), 0)
    INTO v_valor FROM public.pedido_profissional_itens i WHERE i.pedido_id = v.id;
  IF v_valor > 0 THEN
    SELECT nome INTO v_comp FROM public.compradoras_profissionais WHERE id = v.compradora_id;
    INSERT INTO public.contas_a_receber (org_id, client_id, descricao, valor, vencimento, devedor_nome, pedido_profissional_id, created_by)
    VALUES (p_org, NULL, 'Pedido de profissional nº ' || v.numero, v_valor,
            coalesce(p_vencimento, (now() AT TIME ZONE 'America/Sao_Paulo')::date), v_comp, v.id, p_user);
  END IF;

  UPDATE public.pedidos_profissionais
     SET status = 'conferido', conferido_por = p_user, conferido_em = now(),
         diferencas = v_dif, motivo_liberacao = v_motivo, valor_conferido = v_valor
   WHERE id = v.id;
  PERFORM public.pedprof_evento(v, 'conferido', 'conferido', 'equipe', p_user, p_nome,
    jsonb_build_object('diferencas', v_dif, 'motivo', v_motivo, 'valor', v_valor));
  RETURN jsonb_build_object('valor', v_valor);
END;
$$;

CREATE OR REPLACE FUNCTION public.pedprof_enviar(p_org uuid, p_pedido uuid, p_user uuid, p_nome text, p_info text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v public.pedidos_profissionais := public.pedprof_travar(p_org, p_pedido);
  v_info text := nullif(btrim(left(p_info, 300)), '');
BEGIN
  IF v.status <> 'conferido' THEN RAISE EXCEPTION 'pedprof:situacao_invalida'; END IF;
  UPDATE public.pedidos_profissionais SET status = 'enviado', enviado_por = p_user, enviado_em = now(), envio_info = v_info WHERE id = v.id;
  PERFORM public.pedprof_evento(v, 'enviado', 'enviado', 'equipe', p_user, p_nome, jsonb_build_object('info', v_info));
END;
$$;

-- Entregue: confirmado pela compradora (p_compradora preenchido) ou marcado pela equipe.
CREATE OR REPLACE FUNCTION public.pedprof_entregar(p_org uuid, p_pedido uuid, p_compradora uuid, p_user uuid, p_nome text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v public.pedidos_profissionais := public.pedprof_travar(p_org, p_pedido);
BEGIN
  IF p_compradora IS NOT NULL AND v.compradora_id <> p_compradora THEN RAISE EXCEPTION 'pedprof:pedido_nao_encontrado'; END IF;
  IF v.status <> 'enviado' THEN RAISE EXCEPTION 'pedprof:situacao_invalida'; END IF;
  UPDATE public.pedidos_profissionais SET status = 'entregue', entregue_em = now() WHERE id = v.id;
  PERFORM public.pedprof_evento(v, 'entregue', 'entregue', CASE WHEN p_compradora IS NULL THEN 'equipe' ELSE 'compradora' END,
    coalesce(p_compradora, p_user), p_nome, NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.pedprof_reclamar(p_org uuid, p_pedido uuid, p_compradora uuid, p_nome text, p_tipo text, p_texto text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v public.pedidos_profissionais := public.pedprof_travar(p_org, p_pedido);
  v_texto text := btrim(left(coalesce(p_texto, ''), 1000));
BEGIN
  IF p_compradora IS NULL OR v.compradora_id <> p_compradora THEN RAISE EXCEPTION 'pedprof:pedido_nao_encontrado'; END IF;
  IF v.status NOT IN ('enviado', 'entregue') THEN RAISE EXCEPTION 'pedprof:situacao_invalida'; END IF;
  IF v.reclamacao_em IS NOT NULL AND v.reclamacao_resolvida_em IS NULL THEN RAISE EXCEPTION 'pedprof:ja_reclamado'; END IF;
  IF length(v_texto) < 5 THEN RAISE EXCEPTION 'pedprof:conte_o_problema'; END IF;
  UPDATE public.pedidos_profissionais
     SET status = 'entregue', entregue_em = coalesce(entregue_em, now()), reclamacao_tipo = p_tipo,
         reclamacao_texto = v_texto, reclamacao_em = now(), reclamacao_resolvida_em = NULL
   WHERE id = v.id;
  PERFORM public.pedprof_evento(v, 'reclamacao', 'entregue', 'compradora', p_compradora, p_nome,
    jsonb_build_object('tipo', p_tipo, 'texto', v_texto));
END;
$$;

CREATE OR REPLACE FUNCTION public.pedprof_resolver_reclamacao(p_org uuid, p_pedido uuid, p_user uuid, p_nome text, p_texto text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v public.pedidos_profissionais := public.pedprof_travar(p_org, p_pedido);
  v_texto text := btrim(left(coalesce(p_texto, ''), 1000));
BEGIN
  IF v.reclamacao_em IS NULL OR v.reclamacao_resolvida_em IS NOT NULL THEN RAISE EXCEPTION 'pedprof:situacao_invalida'; END IF;
  IF length(v_texto) < 5 THEN RAISE EXCEPTION 'pedprof:motivo_obrigatorio'; END IF;
  UPDATE public.pedidos_profissionais SET reclamacao_resolvida_em = now() WHERE id = v.id;
  PERFORM public.pedprof_evento(v, 'reclamacao_resolvida', NULL, 'equipe', p_user, p_nome, jsonb_build_object('texto', v_texto));
END;
$$;

-- Cancelar. Depois da conferência a equipe diz se a mercadoria voltou: só então o estoque recebe de volta.
CREATE OR REPLACE FUNCTION public.pedprof_cancelar(
  p_org uuid, p_pedido uuid, p_user uuid, p_nome text, p_motivo text, p_voltou boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v public.pedidos_profissionais := public.pedprof_travar(p_org, p_pedido);
  v_motivo text := btrim(left(coalesce(p_motivo, ''), 1000));
  v_devolver boolean := v.conferido_em IS NOT NULL AND coalesce(p_voltou, false);
  v_paga boolean;
BEGIN
  IF v.status NOT IN ('recebido', 'em_separacao', 'conferido', 'enviado') THEN RAISE EXCEPTION 'pedprof:situacao_invalida'; END IF;
  IF length(v_motivo) < 5 THEN RAISE EXCEPTION 'pedprof:motivo_obrigatorio'; END IF;
  IF v.conferido_em IS NOT NULL AND p_voltou IS NULL THEN RAISE EXCEPTION 'pedprof:diga_se_voltou'; END IF;
  IF v_devolver THEN
    INSERT INTO public.estoque_consumo (org_id, produto_nome, quantidade, tipo, lote, motivo, created_by, pedido_profissional_id, pedido_separacao_id)
    SELECT c.org_id, c.produto_nome, -c.quantidade, 'ajuste', c.lote, 'Devolução do pedido de profissional nº ' || v.numero,
           p_user, v.id, c.pedido_separacao_id
      FROM public.estoque_consumo c WHERE c.pedido_profissional_id = v.id AND c.quantidade > 0;
  END IF;
  UPDATE public.contas_a_receber SET status = 'cancelado', updated_at = now()
   WHERE pedido_profissional_id = v.id AND status = 'aberto';
  v_paga := EXISTS (SELECT 1 FROM public.contas_a_receber WHERE pedido_profissional_id = v.id AND status = 'pago');
  UPDATE public.pedidos_profissionais
     SET status = 'cancelado', cancelado_em = now(), cancelado_motivo = v_motivo,
         estoque_devolvido_em = CASE WHEN v_devolver THEN now() END
   WHERE id = v.id;
  PERFORM public.pedprof_evento(v, 'cancelado', 'cancelado', 'equipe', p_user, p_nome,
    jsonb_build_object('motivo', v_motivo, 'estoque_devolvido', v_devolver, 'conta_ja_paga', v_paga));
  RETURN jsonb_build_object('estoque_devolvido', v_devolver, 'conta_ja_paga', v_paga);
END;
$$;

-- Visitante e equipe não chamam estas funções direto do navegador.
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'pedprof\_%'
              AND p.prorettype <> 'trigger'::regtype
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
