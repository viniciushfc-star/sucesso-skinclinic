-- Prova do primeiro acesso no banco de verdade. Termina SEMPRE em erro de propósito: desfaz tudo.
DO $prova$
DECLARE
  o uuid; c uuid; d uuid; h text := repeat('a', 64); h2 text := repeat('b', 64); n integer;
BEGIN
  INSERT INTO organizations (name) VALUES ('PROVA LOGIN') RETURNING id INTO o;
  INSERT INTO compradoras_profissionais (org_id, nome, status, acessos_desde) VALUES (o, 'A', 'aprovada', '2020-01-01') RETURNING id INTO c;
  INSERT INTO compradoras_profissionais (org_id, nome, status) VALUES (o, 'B', 'aprovada') RETURNING id INTO d;
  INSERT INTO compradora_links (org_id, compradora_id, token_hash, expires_at) VALUES (o, c, h, now() + interval '1 day'), (o, d, h2, now() + interval '1 day');
  PERFORM pedprof_primeiro_acesso(h, 'a@prova.test', 'scrypt$x$y', repeat('c', 64), now() + interval '1 day');
  SELECT count(*) INTO n FROM compradora_sessoes s JOIN compradoras_profissionais p ON p.id = s.compradora_id
    JOIN compradora_logins l ON l.compradora_id = p.id
   WHERE p.id = c AND s.contas = ARRAY[c] AND s.created_at >= p.acessos_desde AND p.email = 'a@prova.test' AND p.acessos_desde > '2021-01-01';
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 1'; END IF;
  BEGIN PERFORM pedprof_primeiro_acesso(h, 'a@prova.test', 'scrypt$x$y', repeat('d', 64), now()); RAISE EXCEPTION 'FALHOU 2';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:link_invalido' THEN RAISE; END IF; END;
  BEGIN PERFORM pedprof_primeiro_acesso(h2, 'a@prova.test', 'scrypt$x$y', repeat('e', 64), now()); RAISE EXCEPTION 'FALHOU 3';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:email_em_uso' THEN RAISE; END IF; END;
  IF EXISTS (SELECT 1 FROM compradora_links WHERE token_hash = h2 AND revoked_at IS NOT NULL) THEN RAISE EXCEPTION 'FALHOU 4: gastou o link'; END IF;
  UPDATE compradoras_profissionais SET status = 'bloqueada' WHERE id = d;
  BEGIN PERFORM pedprof_primeiro_acesso(h2, 'b@prova.test', 'scrypt$x$y', repeat('e', 64), now()); RAISE EXCEPTION 'FALHOU 5';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM <> 'pedprof:nao_autorizada' THEN RAISE; END IF; END;
  IF has_table_privilege('authenticated', 'public.compradora_logins', 'SELECT') OR has_table_privilege('anon', 'public.compradora_sessoes', 'INSERT')
     OR has_function_privilege('anon', 'public.pedprof_primeiro_acesso(text,text,text,text,timestamptz)', 'EXECUTE') THEN RAISE EXCEPTION 'FALHOU 6'; END IF;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
