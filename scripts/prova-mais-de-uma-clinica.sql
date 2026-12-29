-- Prova do lote 170 no banco de verdade (convites e portal em mais de uma clínica).
-- Rode depois de supabase-mais-de-uma-clinica-colar.sql.
-- Cria dados de teste, confere tudo e termina SEMPRE em erro de propósito:
-- o banco desfaz tudo e a mensagem final diz "PROVA OK". Não deixa nada gravado.
DO $prova$
DECLARE
  oa uuid; ob uuid; oc uuid; ca uuid; cb uuid; cc uuid; u uuid; r jsonb; t1 text; t2 text; n int; i int;
  mail text := 'prova-170@exemplo.invalid';
BEGIN
  INSERT INTO organizations (name) VALUES ('PROVA A') RETURNING id INTO oa;
  INSERT INTO organizations (name) VALUES ('PROVA B') RETURNING id INTO ob;
  INSERT INTO organizations (name) VALUES ('PROVA C') RETURNING id INTO oc;
  INSERT INTO clients (org_id, name, email) VALUES (oa, 'Ana', mail) RETURNING id INTO ca;
  INSERT INTO clients (org_id, name, email) VALUES (ob, 'Ana', mail) RETURNING id INTO cb;
  INSERT INTO clients (org_id, name, email) VALUES (oc, 'Ana', mail) RETURNING id INTO cc;
  INSERT INTO client_portal_logins (client_id, org_id, email_norm, password_hash) VALUES
    (ca, oa, mail, extensions.crypt('senhaigual1', extensions.gen_salt('bf'))),
    (cb, ob, mail, extensions.crypt('senhaigual1', extensions.gen_salt('bf'))),
    (cc, oc, mail, extensions.crypt('outrasenha2', extensions.gen_salt('bf')));

  -- Uma clínica com aquela senha: entra direto e não recebe lista.
  r := login_portal_clinicas(mail, 'outrasenha2');
  IF NOT r ? 'token' OR (r->>'varias')::boolean OR r ? 'clinicas' THEN RAISE EXCEPTION 'FALHOU 1 %', r; END IF;
  IF jsonb_array_length(minhas_clinicas_portal(r->>'token')) <> 0 THEN RAISE EXCEPTION 'FALHOU 2'; END IF;

  -- Duas com a mesma senha: lista só as duas, sem abrir sessão.
  r := login_portal_clinicas(mail, 'senhaigual1');
  IF r ? 'token' OR jsonb_array_length(r->'clinicas') <> 2 OR r::text LIKE '%PROVA C%' THEN RAISE EXCEPTION 'FALHOU 3 %', r; END IF;
  SELECT count(*) INTO n FROM client_sessions WHERE client_id IN (ca, cb);
  IF n <> 0 THEN RAISE EXCEPTION 'FALHOU 4'; END IF;

  -- Escolhe A: a sessão é só de A, com o token guardado como hash.
  r := login_portal_clinicas(mail, 'senhaigual1', oa);
  t1 := r->>'token';
  IF (SELECT s.org_id FROM get_client_session_by_token(t1) s) <> oa THEN RAISE EXCEPTION 'FALHOU 5'; END IF;
  IF EXISTS (SELECT 1 FROM client_sessions s WHERE s.token = t1) THEN RAISE EXCEPTION 'FALHOU 6'; END IF;

  -- Troca para B: token novo, o de A acaba. C continua fora do alcance.
  BEGIN PERFORM trocar_clinica_portal(t1, oc); RAISE EXCEPTION 'FALHOU 7';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Para abrir esta cl%' THEN RAISE; END IF; END;
  t2 := trocar_clinica_portal(t1, ob);
  IF (SELECT s.client_id FROM get_client_session_by_token(t2) s) <> cb THEN RAISE EXCEPTION 'FALHOU 8'; END IF;
  IF EXISTS (SELECT 1 FROM get_client_session_by_token(t1)) THEN RAISE EXCEPTION 'FALHOU 9'; END IF;

  -- Senha de A mudou depois do login: não volta para A sem a senha.
  UPDATE client_portal_logins SET updated_at = now() + interval '1 second' WHERE client_id = ca;
  BEGIN PERFORM trocar_clinica_portal(t2, oa); RAISE EXCEPTION 'FALHOU 10';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Para abrir esta cl%' THEN RAISE; END IF; END;

  -- Senha errada não revela nada. Acertar uma clínica não zera a contagem; a quinta falha bloqueia.
  FOR i IN 1..4 LOOP
    r := login_portal_clinicas(mail, 'chuteerrado' || i);
    IF r <> '{"clinicas": []}'::jsonb THEN RAISE EXCEPTION 'FALHOU 11 %', r; END IF;
  END LOOP;
  PERFORM login_portal_clinicas(mail, 'outrasenha2');
  r := login_portal_clinicas(mail, 'outrasenha2', oa); -- clínica em que esta senha não confere
  IF r <> '{"clinicas": []}'::jsonb THEN RAISE EXCEPTION 'FALHOU 12 %', r; END IF;
  BEGIN PERFORM login_portal_clinicas(mail, 'senhaigual1'); RAISE EXCEPTION 'FALHOU 13';
  EXCEPTION WHEN OTHERS THEN IF SQLERRM NOT LIKE 'Muitas tentativas%' THEN RAISE; END IF; END;

  -- Convites: aparecem para quem já está em outra clínica, com o nome, e só os do próprio e-mail.
  SELECT id INTO u FROM auth.users LIMIT 1;
  INSERT INTO organization_users (org_id, user_id, role) VALUES (oa, u, 'profissional');
  INSERT INTO organization_invites (org_id, email, role, status, token) VALUES
    (oa, mail, 'profissional', 'pending', 'prova170-a'), -- já faz parte: não aparece
    (ob, upper(mail), 'profissional', 'pending', 'prova170-b'),
    (oc, 'prova_170@exemplo.invalid', 'profissional', 'pending', 'prova170-c');
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', u, 'email', mail, 'role', 'authenticated')::text, true);
  SELECT count(*), min(organization_name) INTO n, t1 FROM listar_meus_convites();
  IF n <> 1 OR t1 <> 'PROVA B' THEN RAISE EXCEPTION 'FALHOU 14 % %', n, t1; END IF;

  -- Ninguém lê a tabela nova nem chama a função interna.
  IF has_table_privilege('anon', 'public.portal_login_clinicas', 'SELECT')
    OR has_table_privilege('authenticated', 'public.portal_login_clinicas', 'SELECT')
    OR has_function_privilege('anon', 'public.portal_abrir_sessao(uuid,uuid,timestamptz)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.portal_abrir_sessao(uuid,uuid,timestamptz)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.listar_meus_convites()', 'EXECUTE') THEN RAISE EXCEPTION 'FALHOU 15'; END IF;

  RAISE EXCEPTION 'PROVA OK (tudo desfeito)';
END
$prova$;
