-- Prova do financeiro fechado no banco de verdade. Termina SEMPRE em erro de propósito: desfaz tudo.
-- Pode ser colada logo depois do supabase-financeiro-fechado-colar.sql, na mesma execução: aí desfaz também as regras.
DO $prova$
DECLARE
  dona uuid := gen_random_uuid(); outra uuid := gen_random_uuid(); fora uuid := gen_random_uuid(); gen uuid;
  o uuid; o2 uuid; ag uuid; fin uuid; n integer; g integer; p record; achou text;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (dona, 'dona@prova.test'), (outra, 'outra@prova.test'), (fora, 'fora@prova.test');
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA FIN 1', dona) RETURNING id INTO o;
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA FIN 2', outra) RETURNING id INTO o2;
  INSERT INTO organization_users (org_id, user_id, role) VALUES (o, dona, 'master'), (o2, outra, 'master') ON CONFLICT DO NOTHING;
  INSERT INTO agenda (org_id, user_id, data, hora, procedimento) VALUES (o, dona, current_date, '10:00', 'PROVA') RETURNING id INTO ag;
  INSERT INTO financeiro (org_id, user_id, tipo, valor, data, descricao, agenda_id) VALUES (o, dona, 'entrada', 100, current_date, 'PROVA', ag) RETURNING id INTO fin;

  -- Conta sem clínica que se marca "admin" no próprio perfil, e a dona de outra clínica
  FOR p IN SELECT * FROM (VALUES (fora, 'fora@prova.test'), (outra, 'outra@prova.test')) v(id, email) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p.id, 'email', p.email, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    INSERT INTO profiles (id, role) VALUES (p.id, 'admin') ON CONFLICT (id) DO UPDATE SET role = 'admin';
    SELECT count(*) INTO n FROM financeiro; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 1: % viu %', p.email, n; END IF;
    BEGIN INSERT INTO financeiro (org_id, user_id, tipo, valor, data) VALUES (o, p.id, 'entrada', 1, current_date); RAISE EXCEPTION 'FALHOU 2: % lançou', p.email;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    SELECT count(*) INTO n FROM atendimentos_com_baixa(ARRAY[ag]); IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 3: % soube do pagamento', p.email; END IF;
    PERFORM set_config('role', 'postgres', true);
  END LOOP;

  -- Cada função: (papel, exceção view, exceção manage, lê, grava)
  FOR p IN SELECT * FROM (VALUES
    ('master', NULL::boolean, NULL::boolean, true, true), ('gestor', NULL, NULL, true, true), ('gestor', false, NULL, false, false), ('gestor', NULL, false, true, false),
    ('contador', NULL, NULL, true, false), ('recepcao', NULL, NULL, false, false), ('recepcao', true, NULL, true, false), ('recepcao', NULL, true, true, true),
    ('profissional', NULL, NULL, false, false), ('staff', NULL, NULL, false, false), ('viewer', NULL, NULL, false, false)
  ) v(papel, ev, em, le, grava) LOOP
    achou := p.papel || '/' || coalesce(p.ev::text, '-') || '/' || coalesce(p.em::text, '-');
    gen := gen_random_uuid();
    INSERT INTO auth.users (id, email) VALUES (gen, gen || '@prova.test');
    INSERT INTO organization_users (org_id, user_id, role) VALUES (o, gen, p.papel);
    IF p.ev IS NOT NULL THEN INSERT INTO organization_user_permissions (org_id, user_id, permission, allowed) VALUES (o, gen, 'financeiro:view', p.ev); END IF;
    IF p.em IS NOT NULL THEN INSERT INTO organization_user_permissions (org_id, user_id, permission, allowed) VALUES (o, gen, 'financeiro:manage', p.em); END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', gen, 'email', gen || '@prova.test', 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT count(*) INTO n FROM financeiro; IF n <> p.le::int THEN RAISE EXCEPTION 'FALHOU 4: % leu %', achou, n; END IF;
    UPDATE financeiro SET descricao = 'PROVA' WHERE id = fin; GET DIAGNOSTICS n = ROW_COUNT; IF n <> p.grava::int THEN RAISE EXCEPTION 'FALHOU 5: % alterou %', achou, n; END IF;
    BEGIN
      INSERT INTO financeiro (org_id, user_id, tipo, valor, data) VALUES (o, gen, 'entrada', 1, current_date) RETURNING 1 INTO n;
      IF NOT p.grava THEN RAISE EXCEPTION 'FALHOU 6: % lançou', achou; END IF;
    EXCEPTION WHEN insufficient_privilege THEN IF p.grava THEN RAISE EXCEPTION 'FALHOU 7: % não lançou', achou; END IF; END;
    DELETE FROM financeiro WHERE user_id = gen AND valor = 1; GET DIAGNOSTICS n = ROW_COUNT; IF n <> p.grava::int THEN RAISE EXCEPTION 'FALHOU 8: % apagou %', achou, n; END IF;
    IF NOT p.grava THEN DELETE FROM financeiro WHERE id = fin; GET DIAGNOSTICS g = ROW_COUNT; IF g <> 0 THEN RAISE EXCEPTION 'FALHOU 9: % apagou', achou; END IF; END IF;
    SELECT count(*) INTO n FROM atendimentos_com_baixa(ARRAY[ag]) WHERE NOT sinal; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 10: % não soube do pagamento', achou; END IF;
    PERFORM set_config('role', 'postgres', true);
  END LOOP;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
