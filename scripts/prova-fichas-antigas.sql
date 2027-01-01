-- Prova das fichas antigas. Termina SEMPRE em erro de propósito: desfaz tudo.
-- Pode ser colada logo depois do supabase-fichas-antigas-colar.sql, na mesma execução.
DO $prova$
DECLARE
  dona uuid := gen_random_uuid(); prof uuid := gen_random_uuid(); cont uuid := gen_random_uuid(); fora uuid := gen_random_uuid();
  o uuid; o2 uuid; c uuid; c2 uuid; f uuid; n integer; r jsonb; copia jsonb; quem uuid; pasta text;
BEGIN
  INSERT INTO auth.users (id, email) SELECT u, u || '@prova.test' FROM unnest(ARRAY[dona, prof, cont, fora]) u;
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA A', dona) RETURNING id INTO o;
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA B', fora) RETURNING id INTO o2;
  INSERT INTO organization_users (org_id, user_id, role) VALUES (o, dona, 'master'), (o, prof, 'profissional'), (o, cont, 'contador'), (o2, fora, 'master') ON CONFLICT DO NOTHING;
  INSERT INTO clients (org_id, name) VALUES (o, 'PROVA ANA') RETURNING id INTO c;
  INSERT INTO clients (org_id, name) VALUES (o2, 'PROVA BIA') RETURNING id INTO c2;
  pasta := o || '/' || c || '/ficha-antiga/';

  -- a profissional guarda; o banco não aceita data nem leitura inventadas
  PERFORM set_config('request.jwt.claims', json_build_object('sub', prof, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  INSERT INTO fichas_antigas (org_id, client_id, titulo, arquivos, criado_em, saude_lida_em, criado_por)
    VALUES (o, c, 'Ficha', jsonb_build_array(pasta || 'a.pdf'), '2001-01-01', now(), dona) RETURNING id INTO f;
  SELECT count(*) INTO n FROM fichas_antigas WHERE id = f AND criado_por = prof AND criado_em = now() AND saude_lida_em IS NULL; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: guardar'; END IF;
  -- arquivo fora da pasta, paciente de outra clínica
  BEGIN INSERT INTO fichas_antigas (org_id, client_id, titulo, arquivos) VALUES (o, c, 'Ficha', jsonb_build_array(o2 || '/x.pdf')); RAISE EXCEPTION 'FALHOU: pasta alheia'; EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF; END;
  BEGIN INSERT INTO fichas_antigas (org_id, client_id, titulo, arquivos) VALUES (o, c2, 'Ficha', jsonb_build_array(o || '/' || c2 || '/ficha-antiga/a.pdf')); RAISE EXCEPTION 'FALHOU: paciente alheia'; EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF; END;
  -- não reescreve nem apaga
  BEGIN UPDATE fichas_antigas SET arquivos = '["x"]' WHERE id = f; RAISE EXCEPTION 'FALHOU: reescreveu'; EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF; END;
  BEGIN DELETE FROM fichas_antigas WHERE id = f; RAISE EXCEPTION 'FALHOU: apagou'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- marca a leitura
  UPDATE fichas_antigas SET saude_lida_em = '2001-01-01', saude_lida_por_nome = 'Prof' WHERE id = f;
  SELECT count(*) INTO n FROM fichas_antigas WHERE id = f AND saude_lida_por = prof AND saude_lida_em = now(); IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: leitura'; END IF;

  -- contador, outra clínica e visitante não veem nem guardam
  FOREACH quem IN ARRAY ARRAY[cont, fora] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', quem, 'role', 'authenticated')::text, true);
    SELECT count(*) INTO n FROM fichas_antigas WHERE org_id = o; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU: viu a ficha'; END IF;
    BEGIN
      INSERT INTO fichas_antigas (org_id, client_id, titulo, arquivos) VALUES (o, c, 'Ficha', jsonb_build_array(pasta || 'b.pdf'));
      RAISE EXCEPTION 'FALHOU: guardou sem poder';
    EXCEPTION WHEN insufficient_privilege THEN NULL; WHEN raise_exception THEN IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF; END;
  END LOOP;
  PERFORM set_config('role', 'anon', true);
  BEGIN SELECT count(*) INTO n FROM fichas_antigas; RAISE EXCEPTION 'FALHOU: visitante'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role', 'postgres', true);

  -- cópia, desastre e volta
  SELECT to_jsonb(x) INTO copia FROM fichas_antigas x WHERE id = f;
  DELETE FROM fichas_antigas WHERE id = f;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', dona, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  r := restaurar_copia(o, 'fichas_antigas', jsonb_build_array(copia || '{"criado_em": "2026-01-15T10:00:00+00:00"}'));
  IF (r ->> 'entraram')::int <> 1 THEN RAISE EXCEPTION 'FALHOU: restaurar %', r; END IF;
  r := restaurar_copia(o, 'paciente_alertas', '[]');
  SELECT count(*) INTO n FROM fichas_antigas WHERE id = f AND criado_em = '2026-01-15 10:00:00+00' AND saude_lida_por = prof AND restaurado_em IS NOT NULL; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: voltou diferente'; END IF;

  -- retirar pede motivo e não volta atrás
  BEGIN UPDATE fichas_antigas SET retirado_em = now() WHERE id = f; RAISE EXCEPTION 'FALHOU: retirou sem motivo'; EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE fichas_antigas SET retirado_em = now(), retirado_motivo = 'outra paciente' WHERE id = f;
  BEGIN UPDATE fichas_antigas SET retirado_em = NULL WHERE id = f; RAISE EXCEPTION 'FALHOU: desfez a retirada'; EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF; END;
  PERFORM set_config('role', 'postgres', true);
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
