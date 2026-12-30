-- Prova do autocadastro com certificado. Termina SEMPRE em erro de propósito: desfaz tudo.
-- Pode ser colada logo depois do supabase-profissional-certificado-colar.sql, na mesma execução.
DO $prova$
DECLARE
  o uuid; c uuid; a uuid; h text := repeat('a', 64); h2 text := repeat('b', 64); n integer; v text;
  dados jsonb := '{"nome":"Carla","telefone":"11","documento":"1","registro_profissional":"CRBM 1","endereco":"Rua 1"}';
  fim timestamptz := now() + interval '1 day';
BEGIN
  INSERT INTO organizations (name) VALUES ('PROVA CERT') RETURNING id INTO o;
  INSERT INTO compradoras_profissionais (org_id, nome, email) VALUES (o, 'x@prova.test', 'x@prova.test') RETURNING id INTO c;
  INSERT INTO compradoras_profissionais (org_id, nome, status) VALUES (o, 'A', 'aprovada') RETURNING id INTO a;
  INSERT INTO compradora_links (org_id, compradora_id, token_hash, expires_at) VALUES (o, c, h, fim), (o, a, h2, fim);
  -- arquivo de outra pasta: recusa e não gasta o link
  BEGIN PERFORM pedprof_autocadastro(h, 'c@prova.test', 'scrypt$x$y', repeat('c', 64), fim, dados, o || '/' || a || '/x.pdf', 'x'); v := 'passou';
  EXCEPTION WHEN OTHERS THEN v := SQLERRM; END;
  IF v <> 'pedprof:link_invalido' OR EXISTS (SELECT 1 FROM compradora_links WHERE token_hash = h AND revoked_at IS NOT NULL) THEN RAISE EXCEPTION 'FALHOU 1: %', v; END IF;
  PERFORM pedprof_autocadastro(h, 'c@prova.test', 'scrypt$x$y', repeat('c', 64), fim, dados, o || '/' || c || '/x.pdf', 'x.pdf');
  SELECT count(*) INTO n FROM compradoras_profissionais p JOIN compradora_documentos d ON d.compradora_id = p.id
    JOIN compradora_logins l ON l.compradora_id = p.id JOIN compradora_sessoes s ON s.compradora_id = p.id
   WHERE p.id = c AND p.status = 'pendente' AND p.nome = 'Carla' AND p.email = 'c@prova.test' AND p.declarou_em IS NOT NULL AND d.situacao = 'enviado' AND l.email_norm = 'c@prova.test';
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 2: %', n; END IF;
  -- link de quem já foi aprovada não troca os dados dela
  BEGIN PERFORM pedprof_autocadastro(h2, 'a@prova.test', 'scrypt$x$y', repeat('d', 64), fim, dados, o || '/' || a || '/y.pdf', 'y'); v := 'passou';
  EXCEPTION WHEN OTHERS THEN v := SQLERRM; END;
  IF v <> 'pedprof:link_invalido' THEN RAISE EXCEPTION 'FALHOU 3: %', v; END IF;
  -- pendente não compra
  BEGIN PERFORM pedprof_criar(o, c, gen_random_uuid(), '[]', 0, NULL); v := 'passou';
  EXCEPTION WHEN OTHERS THEN v := SQLERRM; END;
  IF v <> 'pedprof:nao_autorizada' THEN RAISE EXCEPTION 'FALHOU 4: %', v; END IF;
  -- bloqueada não entra
  UPDATE compradoras_profissionais SET status = 'bloqueada' WHERE id = a;
  BEGIN PERFORM pedprof_primeiro_acesso(h2, 'a@prova.test', 'scrypt$x$y', repeat('e', 64), fim); v := 'passou';
  EXCEPTION WHEN OTHERS THEN v := SQLERRM; END;
  IF v <> 'pedprof:nao_autorizada' THEN RAISE EXCEPTION 'FALHOU 5: %', v; END IF;
  IF has_table_privilege('authenticated', 'public.compradora_documentos', 'SELECT') OR has_table_privilege('anon', 'public.compradora_documentos', 'INSERT')
     OR has_function_privilege('anon', 'public.pedprof_autocadastro(text,text,text,text,timestamptz,jsonb,text,text)', 'EXECUTE')
     OR EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'profissionais-docs' AND public) THEN RAISE EXCEPTION 'FALHOU 6'; END IF;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
