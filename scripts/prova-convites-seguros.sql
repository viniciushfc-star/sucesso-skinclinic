-- Prova das regras de equipe e convites no banco de verdade. Termina SEMPRE em erro de propósito: desfaz tudo.
-- Pode ser colada logo depois do supabase-convites-seguros-colar.sql, na mesma execução: aí desfaz também as regras.
DO $prova$
DECLARE
  dona uuid := gen_random_uuid(); intrusa uuid := gen_random_uuid(); gestora uuid := gen_random_uuid();
  recep uuid := gen_random_uuid(); outra uuid := gen_random_uuid();
  o uuid; o2 uuid; o3 uuid; conv_master uuid; conv_staff uuid; n integer; p record;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (dona, 'dona@prova.test'), (intrusa, 'intrusa@prova.test'),
    (gestora, 'gestora@prova.test'), (recep, 'recep@prova.test'), (outra, 'outra@prova.test');

  -- Criar clínica: pela função e pelo caminho reserva
  PERFORM set_config('request.jwt.claims', json_build_object('sub', dona, 'email', 'dona@prova.test', 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  SELECT id INTO o FROM create_clinic('PROVA CONVITES');
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA RESERVA', dona) RETURNING id INTO o3;
  INSERT INTO organization_users (org_id, user_id, role) VALUES (o3, dona, 'master');
  SELECT count(*) INTO n FROM organization_users WHERE user_id = dona AND role = 'master';
  IF n <> 2 THEN RAISE EXCEPTION 'FALHOU 1: criar clínica'; END IF;
  BEGIN INSERT INTO organizations (name, owner_id) VALUES ('X', intrusa); RAISE EXCEPTION 'FALHOU 2: clínica em nome de outra pessoa';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- Administradora convida qualquer função
  INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'gestora@prova.test', 'gestor', 'prova-1');
  INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'Recep@prova.test', 'recepcao', 'prova-2');
  INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'outra@prova.test', 'master', 'prova-3') RETURNING id INTO conv_master;

  -- Intrusa, administradora de outra clínica: não entra, não lê, não convida
  PERFORM set_config('request.jwt.claims', json_build_object('sub', intrusa, 'email', 'intrusa@prova.test', 'role', 'authenticated')::text, true);
  SELECT id INTO o2 FROM create_clinic('PROVA INTRUSA');
  BEGIN INSERT INTO organization_users (org_id, user_id, role) VALUES (o, intrusa, 'master'); RAISE EXCEPTION 'FALHOU 3: entrou sem convite';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO organization_users (org_id, user_id, role) VALUES (o, intrusa, 'viewer'); RAISE EXCEPTION 'FALHOU 4: entrou sem convite';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO n FROM organization_invites;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 5: leu convites dos outros (%)', n; END IF;
  BEGIN INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'intrusa@prova.test', 'master', 'prova-4'); RAISE EXCEPTION 'FALHOU 6: convidou em outra clínica';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- Aceitar: vê só o seu, entra com a função certa, marca como aceito
  FOR p IN SELECT * FROM (VALUES (gestora, 'gestora@prova.test', 'gestor'), (recep, 'recep@prova.test', 'recepcao')) v(id, email, papel) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p.id, 'email', p.email, 'role', 'authenticated')::text, true);
    SELECT count(*) INTO n FROM organization_invites;
    IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 7: % vê % convites', p.papel, n; END IF;
    BEGIN INSERT INTO organization_users (org_id, user_id, role) VALUES (o, p.id, 'master'); RAISE EXCEPTION 'FALHOU 8: entrou com outra função';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    INSERT INTO organization_users (org_id, user_id, role) VALUES (o, p.id, p.papel);
    UPDATE organization_invites SET status = 'accepted' WHERE org_id = o AND lower(email) = p.email;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 9: % não marcou como aceito', p.papel; END IF;
  END LOOP;

  -- Recepção: vê a equipe, só o próprio convite, não convida ninguém nem reabre o seu
  SELECT count(*) INTO n FROM organization_users WHERE org_id = o;
  IF n <> 3 THEN RAISE EXCEPTION 'FALHOU 10: lista da equipe (%)', n; END IF;
  SELECT count(*) INTO n FROM organization_invites;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 11: recepção lê convites da clínica (%)', n; END IF;
  FOR p IN SELECT unnest(ARRAY['master', 'staff']) AS papel LOOP
    BEGIN INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'x@prova.test', p.papel, 'prova-5'); RAISE EXCEPTION 'FALHOU 12: recepção convidou %', p.papel;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  UPDATE organization_invites SET status = 'pending', role = 'master' WHERE org_id = o;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 13: reabriu convite'; END IF;

  -- Gestor: convida a equipe, nunca administradora nem outro gestor
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gestora, 'email', 'gestora@prova.test', 'role', 'authenticated')::text, true);
  INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'x@prova.test', 'staff', 'prova-6') RETURNING id INTO conv_staff;
  FOR p IN SELECT unnest(ARRAY['master', 'gestor']) AS papel LOOP
    BEGIN INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'x@prova.test', p.papel, 'prova-7'); RAISE EXCEPTION 'FALHOU 14: gestor convidou %', p.papel;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  BEGIN UPDATE organization_invites SET role = 'master' WHERE id = conv_staff; RAISE EXCEPTION 'FALHOU 15: virou convite de administradora';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  DELETE FROM organization_invites WHERE id = conv_master;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 16: gestor apagou convite de administradora'; END IF;
  SELECT count(*) INTO n FROM organization_invites WHERE org_id = o;
  IF n <> 4 THEN RAISE EXCEPTION 'FALHOU 17: gestor não vê os convites da clínica (%)', n; END IF;

  -- Exceções por pessoa: a recepção ganha team:invite, o gestor perde
  PERFORM set_config('request.jwt.claims', json_build_object('sub', dona, 'email', 'dona@prova.test', 'role', 'authenticated')::text, true);
  INSERT INTO organization_user_permissions (org_id, user_id, permission, allowed) VALUES (o, recep, 'team:invite', true), (o, gestora, 'team:invite', false);
  UPDATE organization_invites SET status = 'accepted' WHERE id = conv_staff;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 18: administradora não aprovou convite'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', recep, 'email', 'recep@prova.test', 'role', 'authenticated')::text, true);
  INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'y@prova.test', 'viewer', 'prova-8');
  BEGIN INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'y@prova.test', 'master', 'prova-9'); RAISE EXCEPTION 'FALHOU 19: exceção virou administradora';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gestora, 'email', 'gestora@prova.test', 'role', 'authenticated')::text, true);
  BEGIN INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'y@prova.test', 'viewer', 'prova-10'); RAISE EXCEPTION 'FALHOU 20: gestor sem permissão convidou';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
