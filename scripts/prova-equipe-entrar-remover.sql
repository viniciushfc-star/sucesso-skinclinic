-- Prova de entrar, remover e trocar a dona no banco de verdade. Termina SEMPRE em erro de propósito: desfaz tudo.
-- Pode ser colada logo depois do supabase-equipe-entrar-remover-colar.sql, na mesma execução: aí desfaz também as regras.
DO $prova$
DECLARE
  dona uuid := gen_random_uuid(); intrusa uuid := gen_random_uuid(); gestora uuid := gen_random_uuid(); recep uuid := gen_random_uuid();
  o uuid; o3 uuid; n integer; p record;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (dona, 'dona@prova.test'), (intrusa, 'intrusa@prova.test'), (gestora, 'gestora@prova.test'), (recep, 'recep@prova.test');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', dona, 'email', 'dona@prova.test', 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  SELECT id INTO o FROM create_clinic('PROVA CONVITES');
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA RESERVA', dona) RETURNING id INTO o3;
  INSERT INTO organization_users (org_id, user_id, role) VALUES (o3, dona, 'master');
  INSERT INTO organization_invites (org_id, email, role, token) VALUES (o, 'gestora@prova.test', 'gestor', 'prova-1'), (o, 'Recep@prova.test', 'recepcao', 'prova-2');
  -- intrusa
  PERFORM set_config('request.jwt.claims', json_build_object('sub', intrusa, 'email', 'intrusa@prova.test', 'role', 'authenticated')::text, true);
  FOR p IN SELECT unnest(ARRAY['master', 'viewer', 'recepcao']) AS papel LOOP
    BEGIN INSERT INTO organization_users (org_id, user_id, role) VALUES (o, intrusa, p.papel); RAISE EXCEPTION 'FALHOU 3: entrou sem convite %', p.papel;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  -- aceitar
  FOR p IN SELECT * FROM (VALUES (gestora, 'gestora@prova.test', 'gestor'), (recep, 'recep@prova.test', 'recepcao')) v(id, email, papel) LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p.id, 'email', p.email, 'role', 'authenticated')::text, true);
    BEGIN INSERT INTO organization_users (org_id, user_id, role) VALUES (o, p.id, 'master'); RAISE EXCEPTION 'FALHOU 8: outra função';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    INSERT INTO organization_users (org_id, user_id, role) VALUES (o, p.id, p.papel);
    UPDATE organization_invites SET status = 'accepted' WHERE org_id = o AND lower(email) = p.email;
    GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 9: %', p.papel; END IF;
  END LOOP;
  -- recepção: não remove, não troca a dona, mas o perfil da clínica segue editável
  DELETE FROM organization_users WHERE org_id = o AND user_id <> recep; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 21: recepção removeu'; END IF;
  UPDATE organizations SET name = 'PROVA CONVITES 2' WHERE id = o; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 22'; END IF;
  BEGIN UPDATE organizations SET owner_id = recep WHERE id = o; RAISE EXCEPTION 'FALHOU 23: trocou a dona';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- gestora: sem team:remove não remove; com ela remove a recepção, nunca a dona
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gestora, 'email', 'gestora@prova.test', 'role', 'authenticated')::text, true);
  DELETE FROM organization_users WHERE org_id = o AND user_id = recep; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 24'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', dona, 'email', 'dona@prova.test', 'role', 'authenticated')::text, true);
  INSERT INTO organization_user_permissions (org_id, user_id, permission, allowed) VALUES (o, gestora, 'team:remove', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', gestora, 'email', 'gestora@prova.test', 'role', 'authenticated')::text, true);
  DELETE FROM organization_users WHERE org_id = o AND user_id = dona; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 25: removeu a dona'; END IF;
  DELETE FROM organization_users WHERE org_id = o AND user_id = recep; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 26: não removeu'; END IF;
  -- removida: não vê mais nada nem volta com o convite antigo
  PERFORM set_config('request.jwt.claims', json_build_object('sub', recep, 'email', 'recep@prova.test', 'role', 'authenticated')::text, true);
  SELECT count(*) INTO n FROM organizations WHERE id = o; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 27'; END IF;
  BEGIN INSERT INTO organization_users (org_id, user_id, role) VALUES (o, recep, 'recepcao'); RAISE EXCEPTION 'FALHOU 28: voltou';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- dona remove a gestora e não consegue sair
  PERFORM set_config('request.jwt.claims', json_build_object('sub', dona, 'email', 'dona@prova.test', 'role', 'authenticated')::text, true);
  DELETE FROM organization_users WHERE org_id = o AND user_id = gestora; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 29'; END IF;
  DELETE FROM organization_users WHERE org_id = o AND user_id = dona; GET DIAGNOSTICS n = ROW_COUNT; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 30'; END IF;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
