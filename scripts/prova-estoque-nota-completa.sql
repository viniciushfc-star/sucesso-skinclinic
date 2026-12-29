-- Prova da entrada por nota no banco de verdade.
-- Cria dados de teste, confere tudo e termina SEMPRE em erro de propósito:
-- o banco desfaz tudo e a mensagem final diz "PROVA OK". Não deixa nada gravado.
DO $prova$
DECLARE
  o uuid; u uuid; r jsonb; n numeric; p uuid; p2 uuid; ch text := '35261211222333000181550010000001231000001234';
  nota jsonb; itens jsonb;
BEGIN
  SELECT user_id INTO u FROM organization_users WHERE role = 'master' LIMIT 1;
  INSERT INTO organizations (name) VALUES ('PROVA NOTA') RETURNING id INTO o;
  INSERT INTO organization_users (org_id, user_id, role) VALUES (o, u, 'master') ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  nota := jsonb_build_object('chave_acesso', ch, 'numero', '000123', 'fornecedor', 'Lab Prova', 'fornecedor_doc', '11.222.333/0001-81', 'data', '2026-12-10', 'origem', 'xml');
  itens := '[{"produto_nome":"Luva Prova","quantidade":200,"valor_unitario":0.35,"valor_total":70,"lote":"A1","data_validade":"2028-01-31","codigo_barras":"7891000315507","codigo_fornecedor":"L100","unidade_nota":"CX","fator":100,"lembrar_embalagem":true},
             {"produto_nome":"luva  prova","quantidade":100,"valor_unitario":0.35,"valor_total":35,"lote":"A2","data_validade":"2028-06-30","codigo_fornecedor":"L100","unidade_nota":"CX","fator":100,"lembrar_embalagem":true}]';

  -- Um item ruim derruba a nota toda.
  BEGIN PERFORM estoque_entrada_nota(o, nota, itens || '[{"produto_nome":"Ruim","quantidade":0}]'::jsonb); RAISE EXCEPTION 'FALHOU 1';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'estoque_nota:item_invalido' THEN RAISE; END IF; END;
  SELECT count(*) INTO n FROM estoque_entradas WHERE org_id = o; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 2'; END IF;
  SELECT count(*) INTO n FROM estoque_notas_entrada WHERE org_id = o; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 3'; END IF;

  r := estoque_entrada_nota(o, nota, itens);
  IF jsonb_array_length(r->'entradas') <> 2 THEN RAISE EXCEPTION 'FALHOU 4'; END IF;
  SELECT count(*) INTO n FROM estoque_produtos WHERE org_id = o; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 5'; END IF;
  SELECT sum(quantidade) INTO n FROM estoque_entradas WHERE org_id = o AND produto_nome = 'Luva Prova'; IF n <> 300 THEN RAISE EXCEPTION 'FALHOU 6'; END IF;
  SELECT count(*) INTO n FROM estoque_produto_codigos WHERE org_id = o; IF n <> 2 THEN RAISE EXCEPTION 'FALHOU 7'; END IF;
  SELECT fator INTO n FROM estoque_produto_embalagens WHERE org_id = o; IF n <> 100 THEN RAISE EXCEPTION 'FALHOU 8'; END IF;

  -- Mesma chave: nunca. Foto da mesma nota (sem chave): avisa, e só entra confirmando.
  BEGIN PERFORM estoque_entrada_nota(o, nota, itens, true); RAISE EXCEPTION 'FALHOU 9';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'estoque_nota:repetida' THEN RAISE; END IF; END;
  nota := '{"numero":"123","fornecedor":"LAB PROVA","origem":"ocr","texto":"oi"}';
  itens := '[{"produto_nome":"Luva Prova","quantidade":300}]';
  BEGIN PERFORM estoque_entrada_nota(o, nota, itens); RAISE EXCEPTION 'FALHOU 10';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'estoque_nota:parecida' THEN RAISE; END IF; END;
  PERFORM estoque_entrada_nota(o, nota, itens, true);
  SELECT count(*) INTO n FROM ocr_notas WHERE org_id = o; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 11'; END IF;

  -- Juntar produtos leva os códigos e a embalagem.
  INSERT INTO estoque_produtos (org_id, nome) VALUES (o, 'Luva Final') RETURNING id INTO p2;
  SELECT id INTO p FROM estoque_produtos WHERE org_id = o AND nome = 'Luva Prova';
  PERFORM estoque_juntar_produtos(p2, p);
  SELECT count(*) INTO n FROM estoque_produto_codigos WHERE produto_id = p2; IF n <> 2 THEN RAISE EXCEPTION 'FALHOU 12'; END IF;
  SELECT count(*) INTO n FROM estoque_produto_embalagens WHERE produto_id = p2; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 13'; END IF;

  -- Contador não grava nem lê.
  RESET ROLE;
  UPDATE organization_users SET role = 'contador' WHERE org_id = o AND user_id = u;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM estoque_entrada_nota(o, nota, itens, true); RAISE EXCEPTION 'FALHOU 14';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'estoque_nota:sem_permissao' THEN RAISE; END IF; END;
  SELECT count(*) INTO n FROM estoque_notas_entrada WHERE org_id = o; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 15'; END IF;

  RESET ROLE;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END $prova$;
