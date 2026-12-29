-- Prova das importações com desfazer no banco de verdade.
-- Cria dados de teste e termina SEMPRE em erro de propósito: desfaz tudo e diz "PROVA OK".
DO $prova$
DECLARE o uuid; u uuid; i1 uuid; i2 uuid; i3 uuid; r jsonb; n int; c1 uuid;
BEGIN
  SELECT user_id INTO u FROM organization_users WHERE role = 'master' LIMIT 1;
  INSERT INTO organizations (name) VALUES ('PROVA IMPORT') RETURNING id INTO o;
  INSERT INTO organization_users (org_id, user_id, role) VALUES (o, u, 'master') ON CONFLICT DO NOTHING;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  -- pacientes: duas entram, repetir a parte não duplica
  i1 := (importacao_abrir(o, 'clientes', 'p.csv', 2)->>'id')::uuid;
  r := importacao_gravar(i1, 'clients', '[{"linha":2,"dados":{"name":"Prova Um"}},{"linha":3,"dados":{"name":"Prova Dois"}}]');
  IF r::text LIKE '%"ok": false%' THEN RAISE EXCEPTION 'FALHOU 1 %', r; END IF;
  PERFORM importacao_gravar(i1, 'clients', '[{"linha":2,"dados":{"name":"Prova Um"}}]');
  SELECT count(*) INTO n FROM clients WHERE org_id = o; IF n <> 2 THEN RAISE EXCEPTION 'FALHOU 2 %', n; END IF;
  PERFORM importacao_fechar(i1, 0, 0);
  -- estoque: produto e entrada
  i2 := (importacao_abrir(o, 'estoque', 'e.csv', 1)->>'id')::uuid;
  r := importacao_gravar(i2, 'estoque_produtos', '[{"linha":2,"dados":{"nome":"Produto Prova"}}]');
  IF r::text LIKE '%"ok": false%' THEN RAISE EXCEPTION 'FALHOU 3 %', r; END IF;
  r := importacao_gravar(i2, 'estoque_entradas', jsonb_build_array(jsonb_build_object('linha',2,'dados',jsonb_build_object('produto_nome','Produto Prova','quantidade',5,'data_entrada',current_date,'origem','importacao'))));
  IF r::text LIKE '%"ok": false%' THEN RAISE EXCEPTION 'FALHOU 4 %', r; END IF;
  PERFORM importacao_fechar(i2, 0, 0);
  -- agenda usa a paciente 1; paciente de outra clínica é recusada
  SELECT id INTO c1 FROM clients WHERE org_id = o AND name = 'Prova Um';
  i3 := (importacao_abrir(o, 'agenda', 'a.csv', 2)->>'id')::uuid;
  r := importacao_gravar(i3, 'agenda', jsonb_build_array(
    jsonb_build_object('linha',2,'dados',jsonb_build_object('data','2027-02-01','hora','10:00','procedimento','Prova','cliente_id',c1)),
    jsonb_build_object('linha',3,'dados',jsonb_build_object('data','2027-02-01','hora','11:00','procedimento','Prova','cliente_id',gen_random_uuid()))));
  IF NOT (r->0->>'ok')::boolean OR (r->1->>'ok')::boolean THEN RAISE EXCEPTION 'FALHOU 5 %', r; END IF;
  PERFORM importacao_fechar(i3, 0, 1);
  -- desfazer: paciente com horário fica, a outra sai; estoque sai inteiro
  r := importacao_conferir(i1);
  IF (r->>'saem')::int <> 1 OR (r->>'ficam')::int <> 1 THEN RAISE EXCEPTION 'FALHOU 6 %', r; END IF;
  r := importacao_desfazer(i1);
  IF (r->>'saiu')::int <> 1 OR (r->>'ficou')::int <> 1 OR NOT EXISTS (SELECT 1 FROM clients WHERE id = c1) THEN RAISE EXCEPTION 'FALHOU 7 %', r; END IF;
  r := importacao_desfazer(i2);
  SELECT count(*) INTO n FROM estoque_produtos WHERE org_id = o;
  IF (r->>'saiu')::int <> 2 OR n <> 0 THEN RAISE EXCEPTION 'FALHOU 8 % %', r, n; END IF;
  -- contador não usa
  RESET ROLE;
  UPDATE organization_users SET role = 'contador' WHERE org_id = o AND user_id = u;
  SET LOCAL ROLE authenticated;
  BEGIN PERFORM importacao_abrir(o, 'clientes', 'x', 1); RAISE EXCEPTION 'FALHOU 9';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO n FROM importacoes WHERE org_id = o; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 10'; END IF;
  RESET ROLE;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END $prova$;
