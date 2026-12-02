-- Migration gerada a partir de supabase/supabase-estoque-baixa-unica-colar.sql (entrou no projeto em 2026-12-02).
-- Conteúdo idêntico ao script colar; pode rodar de novo (idempotente).
-- Ainda NÃO aplicado no banco (aguarda o dono rodar no SQL Editor).
-- ============================================================
-- Estoque: o mesmo material não sai duas vezes na mesma sessão.
--   1) Uma baixa por produto em cada protocolo aplicado.
--   2) Uma baixa por produto em cada atendimento da agenda (baixa sem protocolo).
--   3) Ao aplicar protocolo, não baixa de novo o que já saiu pela baixa da agenda.
-- O produto é comparado pelo nome sem diferença de maiúsculas, acentos e espaços
-- ("Luva", "luva " e "LUVA" são o mesmo).
-- Ajuste manual, perda, inventário e consumo real continuam livres.
-- Não apaga nada. Se já houver baixa repetida, o script para e avisa.
-- Cole no SQL Editor do Supabase e rode uma vez. Pode rodar de novo.
-- ============================================================

-- Chave do produto: minúsculas, sem acento, espaços normalizados.
CREATE OR REPLACE FUNCTION public.estoque_chave_produto(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $func$
  SELECT lower(regexp_replace(btrim(translate(coalesce(p, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ',
    'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')), '\s+', ' ', 'g'));
$func$;

-- Antes de travar: se já existir baixa repetida, avisa em vez de apagar.
DO $$
DECLARE
  v_prot integer;
  v_ag integer;
BEGIN
  SELECT count(*) INTO v_prot FROM (
    SELECT 1 FROM public.estoque_consumo
    WHERE protocolo_aplicado_id IS NOT NULL AND tipo = 'estimado'
    GROUP BY protocolo_aplicado_id, public.estoque_chave_produto(produto_nome)
    HAVING count(*) > 1
  ) x;
  SELECT count(*) INTO v_ag FROM (
    SELECT 1 FROM public.estoque_consumo
    WHERE agenda_id IS NOT NULL AND protocolo_aplicado_id IS NULL AND tipo = 'estimado'
    GROUP BY agenda_id, public.estoque_chave_produto(produto_nome)
    HAVING count(*) > 1
  ) x;
  IF v_prot > 0 OR v_ag > 0 THEN
    RAISE EXCEPTION 'Há baixas repetidas (% em protocolos, % em atendimentos). Revise-as antes de criar a trava; nada foi alterado.', v_prot, v_ag;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_consumo_protocolo_produto
  ON public.estoque_consumo (protocolo_aplicado_id, public.estoque_chave_produto(produto_nome))
  WHERE protocolo_aplicado_id IS NOT NULL AND tipo = 'estimado';

CREATE UNIQUE INDEX IF NOT EXISTS uq_estoque_consumo_agenda_produto
  ON public.estoque_consumo (agenda_id, public.estoque_chave_produto(produto_nome))
  WHERE agenda_id IS NOT NULL AND protocolo_aplicado_id IS NULL AND tipo = 'estimado';

-- Gatilho do protocolo aplicado: respeita a trava e não repete o que saiu pela agenda.
CREATE OR REPLACE FUNCTION public.estoque_consumo_ao_aplicar_protocolo()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.protocolo_id IS NULL THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.estoque_consumo (org_id, produto_nome, quantidade, tipo, protocolo_aplicado_id, agenda_id, created_by)
  SELECT NEW.org_id, d.produto_nome, d.quantidade, 'estimado', NEW.id, NEW.agenda_id, NEW.created_by
  FROM public.protocolos_descartaveis d
  WHERE d.protocolo_id = NEW.protocolo_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.estoque_consumo c
      WHERE c.org_id = NEW.org_id
        AND c.tipo = 'estimado'
        AND public.estoque_chave_produto(c.produto_nome) = public.estoque_chave_produto(d.produto_nome)
        AND (
          c.protocolo_aplicado_id = NEW.id
          OR (NEW.agenda_id IS NOT NULL AND c.agenda_id = NEW.agenda_id AND c.protocolo_aplicado_id IS NULL)
        )
    )
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_estoque_consumo_ao_aplicar_protocolo ON public.protocolos_aplicados;
CREATE TRIGGER trg_estoque_consumo_ao_aplicar_protocolo
  AFTER INSERT ON public.protocolos_aplicados
  FOR EACH ROW
  EXECUTE PROCEDURE public.estoque_consumo_ao_aplicar_protocolo();
