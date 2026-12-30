-- Prova do RG e nascimento no autocadastro. Termina SEMPRE em erro de propósito: desfaz tudo.
DO $prova$
DECLARE
  o uuid; c uuid; h text := repeat('a', 64); n integer; fim timestamptz := now() + interval '1 day';
BEGIN
  INSERT INTO organizations (name) VALUES ('PROVA DADOS') RETURNING id INTO o;
  INSERT INTO compradoras_profissionais (org_id, nome) VALUES (o, 'x') RETURNING id INTO c;
  INSERT INTO compradora_links (org_id, compradora_id, token_hash, expires_at) VALUES (o, c, h, fim);
  PERFORM pedprof_autocadastro(h, 'c@prova.test', 'scrypt$x$y', repeat('c', 64), fim,
    '{"nome":"Carla","telefone":"11","documento":"1","rg":"12.3","data_nascimento":"1990-05-20","registro_profissional":"Estudante","endereco":"Rua 1","horario_entrega":"das 18h às 22h"}',
    o || '/' || c || '/x.pdf', 'x.pdf');
  SELECT count(*) INTO n FROM compradoras_profissionais WHERE id = c AND rg = '12.3' AND data_nascimento = '1990-05-20' AND endereco = 'Rua 1' AND horario_entrega = 'das 18h às 22h' AND status = 'pendente';
  IF n <> 1 THEN RAISE EXCEPTION 'FALHOU 1'; END IF;
  IF has_function_privilege('anon', 'public.pedprof_autocadastro(text,text,text,text,timestamptz,jsonb,text,text)', 'EXECUTE') THEN RAISE EXCEPTION 'FALHOU 2'; END IF;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
