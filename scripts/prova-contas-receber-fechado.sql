-- Prova das contas a receber fechadas. Termina SEMPRE em erro de propósito: desfaz tudo.
-- Pode ser colada logo depois do supabase-contas-receber-fechado-colar.sql, na mesma execução.
DO $prova$
DECLARE
  dona uuid := gen_random_uuid(); gen uuid; o uuid; parc uuid; n integer; p record; r jsonb;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (dona, 'dona@prova.test');
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA RECEBER', dona) RETURNING id INTO o;
  FOR p IN SELECT * FROM (VALUES
    ('master', NULL::boolean, true, true), ('gestor', NULL, true, true), ('contador', NULL, true, false), ('recepcao', NULL, false, false),
    ('recepcao', true, true, true), ('profissional', NULL, false, false), ('staff', NULL, false, false), ('viewer', NULL, false, false), ('fora', NULL, false, false)
  ) v(papel, em, le, grava) LOOP
    gen := gen_random_uuid();
    INSERT INTO auth.users (id, email) VALUES (gen, gen || '@prova.test');
    IF p.papel <> 'fora' THEN INSERT INTO organization_users (org_id, user_id, role) VALUES (o, gen, p.papel); END IF;
    IF p.em IS NOT NULL THEN INSERT INTO organization_user_permissions (org_id, user_id, permission, allowed) VALUES (o, gen, 'financeiro:manage', p.em); END IF;
    DELETE FROM contas_a_receber WHERE org_id = o;
    INSERT INTO contas_a_receber (org_id, descricao, valor, vencimento) VALUES (o, 'PROVA', 50, current_date) RETURNING id INTO parc;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', gen, 'email', gen || '@prova.test', 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    SELECT count(*) INTO n FROM contas_a_receber; IF n <> p.le::int THEN RAISE EXCEPTION 'FALHOU 1: % leu %', p.papel, n; END IF;
    BEGIN
      INSERT INTO contas_a_receber (org_id, descricao, valor, vencimento) VALUES (o, 'PROVA 2', 1, current_date);
      IF NOT p.grava THEN RAISE EXCEPTION 'FALHOU 2: % criou', p.papel; END IF;
    EXCEPTION WHEN insufficient_privilege THEN IF p.grava THEN RAISE EXCEPTION 'FALHOU 3: % não criou', p.papel; END IF; END;
    UPDATE contas_a_receber SET observacao = 'x' WHERE id = parc; GET DIAGNOSTICS n = ROW_COUNT; IF n <> p.grava::int THEN RAISE EXCEPTION 'FALHOU 4: % alterou %', p.papel, n; END IF;
    r := NULL;
    BEGIN r := receber_dar_baixa(parc); EXCEPTION WHEN raise_exception THEN NULL; END;
    IF (coalesce(r ->> 'status', '') = 'pago') <> p.grava THEN RAISE EXCEPTION 'FALHOU 5: % baixa %', p.papel, r; END IF;
    PERFORM set_config('role', 'postgres', true);
    SELECT count(*) INTO n FROM financeiro WHERE webhook_event_id = 'receber:' || parc; IF n <> p.grava::int THEN RAISE EXCEPTION 'FALHOU 6: % lançou %', p.papel, n; END IF;
  END LOOP;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
