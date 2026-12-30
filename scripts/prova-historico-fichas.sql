-- Prova do histórico das fichas (trava + gravação). Termina SEMPRE em erro de propósito: desfaz tudo.
-- Pode ser colada logo depois dos dois supabase-historico-fichas-*-colar.sql, na mesma execução.
DO $prova$
DECLARE
  dona uuid := gen_random_uuid(); recep uuid := gen_random_uuid(); cont uuid := gen_random_uuid(); fora uuid := gen_random_uuid();
  o uuid; c uuid; f uuid; reg uuid; n integer; v text; p record; s text;
BEGIN
  INSERT INTO auth.users (id, email) SELECT u, u || '@prova.test' FROM unnest(ARRAY[dona, recep, cont, fora]) u;
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA HIST', dona) RETURNING id INTO o;
  INSERT INTO organization_users (org_id, user_id, role) VALUES (o, dona, 'master'), (o, recep, 'recepcao'), (o, cont, 'contador') ON CONFLICT DO NOTHING;
  INSERT INTO clients (org_id, name) VALUES (o, 'PROVA') RETURNING id INTO c;
  SELECT funcao_id INTO f FROM anamnesis_registros LIMIT 1;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', dona, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  INSERT INTO anamnesis_registros (org_id, client_id, funcao_id, author_id, conteudo) VALUES (o, c, f, dona, 'primeiro') RETURNING id INTO reg;
  UPDATE anamnesis_registros SET conteudo = 'segundo' WHERE id = reg;
  UPDATE anamnesis_registros SET conteudo = 'segundo' WHERE id = reg;
  SELECT count(*), string_agg(action, ',' ORDER BY action) INTO n, v FROM anamnesis_audit_log WHERE registro_id = reg AND author_id = dona;
  IF n <> 2 OR v <> 'alterada,criada' THEN RAISE EXCEPTION 'FALHOU 1: % %', n, v; END IF;
  SELECT payload::text INTO v FROM anamnesis_audit_log WHERE registro_id = reg AND action = 'alterada';
  IF v::jsonb <> '{"antes": {"conteudo": "primeiro"}}'::jsonb THEN RAISE EXCEPTION 'FALHOU 2: %', v; END IF;
  -- nem a dona escreve, altera ou apaga
  FOREACH s IN ARRAY ARRAY['DELETE FROM anamnesis_audit_log', 'UPDATE anamnesis_audit_log SET action = ''x''', 'TRUNCATE anamnesis_audit_log',
    format('INSERT INTO anamnesis_audit_log (org_id, registro_id, action) VALUES (%L, %L, ''x'')', o, reg)] LOOP
    BEGIN EXECUTE s; RAISE EXCEPTION 'FALHOU 3: %', s; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  DELETE FROM anamnesis_registros WHERE id = reg;
  SELECT count(*) INTO n FROM anamnesis_audit_log WHERE registro_id = reg; IF n <> 3 THEN RAISE EXCEPTION 'FALHOU 4: sobrou %', n; END IF;
  FOR p IN SELECT * FROM (VALUES (recep, 3), (cont, 0), (fora, 0)) x(id, le) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p.id, 'role', 'authenticated')::text, true);
    SELECT count(*) INTO n FROM anamnesis_audit_log WHERE org_id = o; IF n <> p.le THEN RAISE EXCEPTION 'FALHOU 5: leu % (esperado %)', n, p.le; END IF;
  END LOOP;
  -- apagar a clínica continua possível
  PERFORM set_config('role', 'postgres', true);
  INSERT INTO anamnesis_registros (org_id, client_id, funcao_id, conteudo) VALUES (o, c, f, 'x');
  DELETE FROM organizations WHERE id = o;
  SELECT count(*) INTO n FROM anamnesis_audit_log WHERE org_id = o; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 6'; END IF;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
