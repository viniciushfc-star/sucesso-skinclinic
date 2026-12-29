-- Prova do fluxo de pedidos de profissionais no banco de verdade.
-- Cria dados de teste, confere tudo e termina SEMPRE em erro de propósito:
-- o banco desfaz tudo e a mensagem final diz "PROVA OK". Não deixa nada gravado.
DO $prova$
DECLARE
  oa uuid; ob uuid; ca uuid; cb uuid; pa uuid; pb uuid; ped uuid; it uuid; r jsonb; n numeric; v integer;
  u uuid := NULL;
  k uuid := gen_random_uuid();

BEGIN
  INSERT INTO organizations (name, vende_para_profissional) VALUES ('PROVA A', true) RETURNING id INTO oa;
  INSERT INTO organizations (name, vende_para_profissional) VALUES ('PROVA B', true) RETURNING id INTO ob;
  INSERT INTO estoque_produtos (org_id, nome, preco_profissional, preco_cliente, custo_pago) VALUES (oa, 'Prova X', 50, 90, 10) RETURNING id INTO pa;
  INSERT INTO estoque_produtos (org_id, nome, preco_profissional, liberado_profissional) VALUES (ob, 'Prova Y', 5, true) RETURNING id INTO pb;
  INSERT INTO estoque_entradas (org_id, produto_nome, quantidade, lote) VALUES (oa, 'Prova X', 10, 'L1');
  INSERT INTO compradoras_profissionais (org_id, nome) VALUES (oa, 'Compradora A') RETURNING id INTO ca;
  INSERT INTO compradoras_profissionais (org_id, nome, status) VALUES (ob, 'Compradora B', 'aprovada') RETURNING id INTO cb;

  -- Não aprovada, produto não liberado, produto de outra clínica, preço diferente do visto.
  BEGIN PERFORM pedprof_criar(oa, ca, k, jsonb_build_array(jsonb_build_object('produto_id', pa, 'quantidade', 2)), 100, NULL); RAISE EXCEPTION 'FALHOU 1';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:nao_autorizada' THEN RAISE; END IF; END;
  UPDATE compradoras_profissionais SET status = 'aprovada' WHERE id = ca;
  BEGIN PERFORM pedprof_criar(oa, ca, k, jsonb_build_array(jsonb_build_object('produto_id', pa, 'quantidade', 2)), 100, NULL); RAISE EXCEPTION 'FALHOU 2';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:produto_indisponivel' THEN RAISE; END IF; END;
  UPDATE estoque_produtos SET liberado_profissional = true WHERE id = pa;
  BEGIN PERFORM pedprof_criar(oa, ca, k, jsonb_build_array(jsonb_build_object('produto_id', pb, 'quantidade', 1)), 5, NULL); RAISE EXCEPTION 'FALHOU 3';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:produto_indisponivel' THEN RAISE; END IF; END;
  BEGIN PERFORM pedprof_criar(oa, ca, k, jsonb_build_array(jsonb_build_object('produto_id', pa, 'quantidade', 2)), 1, NULL); RAISE EXCEPTION 'FALHOU 4';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:preco_mudou' THEN RAISE; END IF; END;

  -- Pedido certo; repetir o envio devolve o mesmo.
  r := pedprof_criar(oa, ca, k, jsonb_build_array(jsonb_build_object('produto_id', pa, 'quantidade', 2)), 100, 'oi');
  ped := (r->>'id')::uuid;
  r := pedprof_criar(oa, ca, k, jsonb_build_array(jsonb_build_object('produto_id', pa, 'quantidade', 2)), 100, 'oi');
  IF (r->>'id')::uuid <> ped OR NOT (r->>'repetido')::boolean THEN RAISE EXCEPTION 'FALHOU 5'; END IF;
  -- Preço muda no cadastro: o pedido fica como estava.
  UPDATE estoque_produtos SET preco_profissional = 70, nome = 'Prova X novo' WHERE id = pa;
  UPDATE estoque_entradas SET produto_nome = 'Prova X novo' WHERE org_id = oa;
  SELECT id, preco_unitario INTO it, n FROM pedido_profissional_itens WHERE pedido_id = ped;
  IF n <> 50 THEN RAISE EXCEPTION 'FALHOU 6'; END IF;
  BEGIN UPDATE pedido_profissional_itens SET preco_unitario = 1 WHERE id = it; RAISE EXCEPTION 'FALHOU 7';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:registro_imutavel' THEN RAISE; END IF; END;

  -- Outra clínica não alcança o pedido.
  BEGIN PERFORM pedprof_iniciar(ob, ped, u, 'Intrusa'); RAISE EXCEPTION 'FALHOU 8';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:pedido_nao_encontrado' THEN RAISE; END IF; END;

  PERFORM pedprof_iniciar(oa, ped, u, 'Ana');
  v := pedprof_separar(oa, ped, u, 'Ana', 0, jsonb_build_array(jsonb_build_object('item_id', it, 'quantidade', 1, 'lote', 'L1')));
  BEGIN PERFORM pedprof_conferir(oa, ped, u, 'Ana', v, '[]', 'motivo escrito', NULL); RAISE EXCEPTION 'FALHOU 9';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:foto_obrigatoria' THEN RAISE; END IF; END;
  PERFORM pedprof_foto(oa, ped, u, 'Ana', oa || '/' || ped || '/a.jpg');
  -- Falta 1: sem motivo não libera, mesmo que o servidor mande lista vazia.
  BEGIN PERFORM pedprof_conferir(oa, ped, u, 'Ana', v, '[]', NULL, NULL); RAISE EXCEPTION 'FALHOU 10';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:motivo_obrigatorio' THEN RAISE; END IF; END;
  BEGIN PERFORM pedprof_conferir(oa, ped, u, 'Ana', v - 1, '[]', 'motivo escrito', NULL); RAISE EXCEPTION 'FALHOU 11';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:outra_pessoa_mudou' THEN RAISE; END IF; END;
  SELECT count(*) INTO n FROM estoque_consumo WHERE org_id = oa;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 12: baixou antes da hora'; END IF;

  v := pedprof_separar(oa, ped, u, 'Ana', v, jsonb_build_array(jsonb_build_object('item_id', it, 'quantidade', 2, 'lote', 'L1')));
  PERFORM pedprof_conferir(oa, ped, u, 'Ana', v, '[]', NULL, NULL);
  BEGIN PERFORM pedprof_conferir(oa, ped, u, 'Ana', v, '[]', NULL, NULL); RAISE EXCEPTION 'FALHOU 13';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:ja_conferido' THEN RAISE; END IF; END;
  SELECT sum(quantidade) INTO n FROM estoque_consumo WHERE org_id = oa AND produto_nome = 'Prova X novo' AND lote = 'L1';
  IF n IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'FALHOU 14: baixa %', n; END IF;
  SELECT valor INTO n FROM contas_a_receber WHERE pedido_profissional_id = ped AND client_id IS NULL AND devedor_nome = 'Compradora A';
  IF n IS DISTINCT FROM 100 THEN RAISE EXCEPTION 'FALHOU 15: cobrança %', n; END IF;
  BEGIN DELETE FROM pedido_profissional_separacao WHERE pedido_id = ped; RAISE EXCEPTION 'FALHOU 16';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:registro_imutavel' THEN RAISE; END IF; END;

  PERFORM pedprof_enviar(oa, ped, u, 'Ana', 'motoboy');
  BEGIN PERFORM pedprof_entregar(oa, ped, cb, NULL, 'Outra'); RAISE EXCEPTION 'FALHOU 17';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:pedido_nao_encontrado' THEN RAISE; END IF; END;
  PERFORM pedprof_entregar(oa, ped, ca, NULL, 'Compradora A');
  PERFORM pedprof_reclamar(oa, ped, ca, 'Compradora A', 'falta', 'faltou um frasco');
  PERFORM pedprof_resolver_reclamacao(oa, ped, u, 'Ana', 'mandamos outro');

  -- Segundo pedido: confere, cancela e o estoque volta.
  r := pedprof_criar(oa, ca, gen_random_uuid(), jsonb_build_array(jsonb_build_object('produto_id', pa, 'quantidade', 3)), 210, NULL);
  ped := (r->>'id')::uuid;
  IF (r->>'numero')::int <> 2 THEN RAISE EXCEPTION 'FALHOU 18'; END IF;
  SELECT id INTO it FROM pedido_profissional_itens WHERE pedido_id = ped;
  PERFORM pedprof_iniciar(oa, ped, u, 'Ana');
  v := pedprof_separar(oa, ped, u, 'Ana', 0, jsonb_build_array(jsonb_build_object('item_id', it, 'quantidade', 3, 'lote', 'L1')));
  PERFORM pedprof_foto(oa, ped, u, 'Ana', oa || '/' || ped || '/a.jpg');
  PERFORM pedprof_conferir(oa, ped, u, 'Ana', v, '[]', NULL, NULL);
  BEGIN PERFORM pedprof_cancelar(oa, ped, u, 'Ana', 'desistiu da compra', NULL); RAISE EXCEPTION 'FALHOU 19';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:diga_se_voltou' THEN RAISE; END IF; END;
  PERFORM pedprof_cancelar(oa, ped, u, 'Ana', 'desistiu da compra', true);
  SELECT sum(quantidade) INTO n FROM estoque_consumo WHERE pedido_profissional_id = ped;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 20: devolução %', n; END IF;
  IF NOT EXISTS (SELECT 1 FROM contas_a_receber WHERE pedido_profissional_id = ped AND status = 'cancelado') THEN RAISE EXCEPTION 'FALHOU 21'; END IF;
  BEGIN PERFORM pedprof_cancelar(oa, ped, u, 'Ana', 'de novo de novo', true); RAISE EXCEPTION 'FALHOU 22';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:situacao_invalida' THEN RAISE; END IF; END;

  -- Auditoria não muda nem some. Apagar o produto do cadastro não apaga o pedido.
  BEGIN UPDATE pedido_profissional_eventos SET ator_nome = 'x' WHERE pedido_id = ped; RAISE EXCEPTION 'FALHOU 23';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:registro_imutavel' THEN RAISE; END IF; END;
  BEGIN DELETE FROM pedido_profissional_fotos WHERE pedido_id = ped; RAISE EXCEPTION 'FALHOU 24';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:registro_imutavel' THEN RAISE; END IF; END;
  BEGIN DELETE FROM pedidos_profissionais WHERE id = ped; RAISE EXCEPTION 'FALHOU 25';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:registro_imutavel' THEN RAISE; END IF; END;
  DELETE FROM estoque_produtos WHERE id = pa;
  IF NOT EXISTS (SELECT 1 FROM pedido_profissional_itens WHERE id = it AND produto_id IS NULL AND produto_nome = 'Prova X novo') THEN RAISE EXCEPTION 'FALHOU 26'; END IF;

  -- Navegador (visitante ou equipe) não lê nem executa.
  IF has_table_privilege('authenticated', 'public.pedidos_profissionais', 'SELECT') OR has_table_privilege('anon', 'public.compradora_links', 'INSERT')
     OR has_function_privilege('anon', 'public.pedprof_criar(uuid,uuid,uuid,jsonb,numeric,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.pedprof_conferir(uuid,uuid,uuid,text,integer,jsonb,text,date)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.pedprof_criar(uuid,uuid,uuid,jsonb,numeric,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FALHOU 27: acesso';
  END IF;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
