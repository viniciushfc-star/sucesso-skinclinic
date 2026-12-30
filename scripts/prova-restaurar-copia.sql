-- Prova da restauração da cópia completa. Termina SEMPRE em erro de propósito: desfaz tudo.
-- Pode ser colada logo depois do supabase-restaurar-copia-colar.sql, na mesma execução.
DO $prova$
DECLARE
  dona uuid := gen_random_uuid(); recep uuid := gen_random_uuid(); saiu uuid := gen_random_uuid(); fora uuid := gen_random_uuid();
  o uuid; o2 uuid; c uuid := gen_random_uuid(); outra uuid; f uuid; reg uuid; ag uuid; pr uuid; ap uuid; pac uuid; ct uuid; al uuid; n integer; q numeric; t text; r jsonb; antes jsonb; depois jsonb;
  quando timestamptz := '2026-01-15 10:00:00+00';
  img text := 'data:image/png;base64,' || repeat('A', 300);
  tabelas text[] := ARRAY['clients','agenda','anamnesis_registros','contratos','client_packages','package_consumptions','sessao_assinaturas','protocolos_aplicados','paciente_alertas','estoque_produtos','estoque_entradas','estoque_consumo'];
BEGIN
  INSERT INTO auth.users (id, email) SELECT u, u || '@prova.test' FROM unnest(ARRAY[dona, recep, fora]) u;
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA A', dona) RETURNING id INTO o;
  INSERT INTO organizations (name, owner_id) VALUES ('PROVA B', fora) RETURNING id INTO o2;
  INSERT INTO organization_users (org_id, user_id, role) VALUES (o, dona, 'master'), (o, recep, 'recepcao'), (o2, fora, 'master') ON CONFLICT DO NOTHING;
  -- ---- uma clínica com um pouco de tudo ----
  INSERT INTO clients (id, org_id, name, cpf, notes, created_at) VALUES (c, o, 'PROVA ANA', '00000000191', 'Alérgica', quando);
  INSERT INTO anamnesis_funcoes (org_id, nome, slug) VALUES (o, 'Prova', 'prova-restaurar') RETURNING id INTO f;
  INSERT INTO agenda (org_id, cliente_id, data, hora, procedimento) VALUES (o, c, '2026-01-15', '10:00', 'X') RETURNING id INTO ag;
  INSERT INTO anamnesis_registros (org_id, client_id, funcao_id, conteudo, author_id, created_at, ficha) VALUES (o, c, f, 'ficha', dona, quando, '{"gestante":"nao"}') RETURNING id INTO reg;
  INSERT INTO contratos (org_id, client_id, titulo, corpo) VALUES (o, c, 'Termo', 'Texto do termo') RETURNING id INTO ct;
  PERFORM set_config('app.contrato_assinando', '1', true);
  UPDATE contratos SET status = 'assinado', assinado_em = quando, assinado_nome = 'Ana Prova', assinatura_img = img, assinatura_ip = '1.2.3.4' WHERE id = ct;
  PERFORM set_config('app.contrato_assinando', '0', true);
  INSERT INTO client_packages (org_id, client_id, nome_pacote, total_sessoes, sessoes_utilizadas, created_at) VALUES (o, c, 'Pacote', 5, 1, quando) RETURNING id INTO pac;
  INSERT INTO package_consumptions (package_id, agenda_id, consumed_at) VALUES (pac, ag, quando);
  INSERT INTO sessao_assinaturas (org_id, client_id, package_id, nome_assinante, assinatura_img) VALUES (o, c, pac, 'Ana Prova', img);
  INSERT INTO estoque_produtos (org_id, nome) VALUES (o, 'Toxina Prova');
  INSERT INTO estoque_entradas (org_id, produto_nome, quantidade, lote) VALUES (o, 'Toxina Prova', 10, 'L1');
  INSERT INTO protocolos (org_id, nome) VALUES (o, 'Protocolo') RETURNING id INTO pr;
  INSERT INTO protocolos_descartaveis (protocolo_id, produto_nome, quantidade) VALUES (pr, 'Toxina Prova', 2);
  INSERT INTO protocolos_aplicados (org_id, client_id, protocolo_id, aplicado_em) VALUES (o, c, pr, quando) RETURNING id INTO ap; -- baixa 2 sozinho
  INSERT INTO estoque_consumo (org_id, produto_nome, quantidade, tipo) VALUES (o, 'Toxina Prova', 1, 'real');
  INSERT INTO paciente_alertas (org_id, client_id, texto) VALUES (o, c, 'Alergia a lidocaína') RETURNING id INTO al;
  UPDATE paciente_alertas SET encerrado_em = now(), encerrado_motivo = 'resolvido' WHERE id = al;

  -- ---- a cópia ----
  CREATE TEMP TABLE prova_copia (tab text, l jsonb) ON COMMIT DROP;
  FOREACH t IN ARRAY tabelas LOOP
    IF t = 'package_consumptions' THEN INSERT INTO prova_copia SELECT t, to_jsonb(x) FROM package_consumptions x WHERE package_id = pac;
    ELSE EXECUTE format('INSERT INTO prova_copia SELECT %L, to_jsonb(x) FROM public.%I x WHERE org_id = $1', t, t) USING o; END IF;
  END LOOP;
  SELECT jsonb_object_agg(x.tab, x.l) INTO antes FROM (SELECT p.tab, jsonb_agg(p.l - 'restaurado_em' ORDER BY p.l ->> 'id') l FROM prova_copia p GROUP BY 1) x;
  -- quem fez a ficha saiu da equipe e o login não existe mais
  UPDATE prova_copia SET l = l || jsonb_build_object('author_id', saiu) WHERE prova_copia.tab = 'anamnesis_registros';
  antes := jsonb_set(antes, '{anamnesis_registros,0,author_id}', 'null');

  -- ---- o desastre ----
  DELETE FROM anamnesis_registros WHERE org_id = o; DELETE FROM client_packages WHERE org_id = o;
  DELETE FROM estoque_consumo WHERE org_id = o; DELETE FROM estoque_entradas WHERE org_id = o; DELETE FROM estoque_produtos WHERE org_id = o;
  DELETE FROM agenda WHERE org_id = o; DELETE FROM clients WHERE id = c;
  SELECT count(*) INTO n FROM contratos WHERE org_id = o; IF n <> 0 THEN RAISE EXCEPTION 'FALHOU preparo'; END IF;

  -- ---- quem não é a dona não restaura ----
  FOREACH outra IN ARRAY ARRAY[recep, fora] LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', outra, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    BEGIN PERFORM restaurar_copia(o, 'clients', '[]'); RAISE EXCEPTION 'FALHOU: outra pessoa restaurou'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    PERFORM set_config('role', 'postgres', true);
  END LOOP;
  PERFORM set_config('role', 'anon', true);
  BEGIN PERFORM restaurar_copia(o, 'clients', '[]'); RAISE EXCEPTION 'FALHOU: visitante restaurou'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('role', 'postgres', true);

  -- ---- a dona restaura, duas vezes: a segunda não repete nada ----
  PERFORM set_config('request.jwt.claims', json_build_object('sub', dona, 'role', 'authenticated')::text, true);
  FOR i IN 1..2 LOOP
    FOREACH t IN ARRAY tabelas LOOP
      SELECT jsonb_agg(l) INTO r FROM prova_copia p WHERE p.tab = t;
      n := jsonb_array_length(r);
      PERFORM set_config('role', 'authenticated', true);
      r := restaurar_copia(o, t, r);
      PERFORM set_config('role', 'postgres', true);
      IF (r ->> CASE i WHEN 1 THEN 'entraram' ELSE 'ja_existiam' END)::int <> n THEN RAISE EXCEPTION 'FALHOU % volta %: %', t, i, r; END IF;
    END LOOP;
  END LOOP;
  FOREACH t IN ARRAY tabelas LOOP
    IF t = 'package_consumptions' THEN SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id::text) INTO r FROM package_consumptions x WHERE package_id = pac;
    ELSE EXECUTE format('SELECT jsonb_agg(to_jsonb(x) - ''restaurado_em'' ORDER BY x.id::text) FROM public.%I x WHERE org_id = $1', t) INTO r USING o; END IF;
    IF r IS DISTINCT FROM antes -> t THEN RAISE EXCEPTION 'FALHOU: % voltou diferente: % / %', t, left((antes -> t)::text, 600), left(r::text, 600); END IF;
  END LOOP;
  SELECT sum(quantidade) INTO q FROM estoque_consumo WHERE org_id = o; IF q <> 3 THEN RAISE EXCEPTION 'FALHOU: estoque descontou %', q; END IF;
  SELECT count(*) INTO n FROM contratos WHERE id = ct AND status = 'assinado' AND assinado_em = quando AND restaurado_em IS NOT NULL; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: termo'; END IF;
  SELECT count(*) INTO n FROM anamnesis_audit_log WHERE registro_id = reg AND action = 'restaurada' AND author_id = dona; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: histórico'; END IF;
  SELECT count(*) INTO n FROM audit_logs WHERE org_id = o AND action = 'backup.restaurou'; IF n <> array_length(tabelas, 1) THEN RAISE EXCEPTION 'FALHOU: auditoria %', n; END IF;

  -- ---- recusas ----
  SELECT l INTO r FROM prova_copia p WHERE p.tab = 'contratos';
  depois := restaurar_copia(o, 'contratos', jsonb_build_array(r || jsonb_build_object('id', gen_random_uuid(), 'corpo', 'Texto trocado')));
  IF depois #>> '{recusadas,0,motivo}' NOT LIKE '%alterado%' THEN RAISE EXCEPTION 'FALHOU: termo adulterado %', depois; END IF;
  depois := restaurar_copia(o, 'contratos', jsonb_build_array(r || jsonb_build_object('id', gen_random_uuid(), 'org_id', o2)));
  IF depois #>> '{recusadas,0,motivo}' NOT LIKE '%outra clínica%' THEN RAISE EXCEPTION 'FALHOU: outra clínica %', depois; END IF;
  INSERT INTO clients (org_id, name) VALUES (o2, 'PROVA B') RETURNING id INTO outra;
  depois := restaurar_copia(o, 'client_events', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'org_id', o, 'client_id', outra, 'event_type', 'x')));
  IF depois #>> '{recusadas,0,motivo}' NOT LIKE '%paciente%' THEN RAISE EXCEPTION 'FALHOU: paciente alheia %', depois; END IF;
  -- sessão desfeita depois da cópia não volta
  DELETE FROM package_consumptions WHERE package_id = pac; UPDATE client_packages SET sessoes_utilizadas = 0 WHERE id = pac;
  SELECT restaurar_copia(o, 'package_consumptions', jsonb_agg(l)) INTO depois FROM prova_copia p WHERE p.tab = 'package_consumptions';
  IF depois #>> '{recusadas,0,motivo}' NOT LIKE '%desfeita%' THEN RAISE EXCEPTION 'FALHOU: sessão desfeita %', depois; END IF;
  -- uma linha ruim não derruba a boa
  depois := restaurar_copia(o, 'salas', jsonb_build_array(jsonb_build_object('id', 'lixo', 'org_id', o), jsonb_build_object('id', gen_random_uuid(), 'org_id', o, 'nome', 'Sala')));
  IF (depois ->> 'entraram')::int <> 1 OR jsonb_array_length(depois -> 'recusadas') <> 1 THEN RAISE EXCEPTION 'FALHOU: lote misto %', depois; END IF;
  -- tabela fora da lista
  BEGIN PERFORM restaurar_copia(o, 'organization_users', '[]'); RAISE EXCEPTION 'FALHOU: tabela proibida'; EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FALHOU%' THEN RAISE; END IF; END;
  -- paciente refeita com o mesmo CPF: devolve a troca de código
  UPDATE clients SET cpf = NULL WHERE id = c;
  INSERT INTO clients (org_id, name, cpf) VALUES (o, 'PROVA ANA 2', '00000000272') RETURNING id INTO outra;
  depois := restaurar_copia(o, 'clients', jsonb_build_array(jsonb_build_object('id', fora, 'org_id', o, 'name', 'x', 'cpf', '00000000272')));
  IF depois #>> ARRAY['trocas', fora::text] IS DISTINCT FROM outra::text THEN RAISE EXCEPTION 'FALHOU: troca %', depois; END IF;
  -- LGPD
  INSERT INTO lgpd_requests (org_id, client_id, kind) VALUES (o, c, 'erase');
  depois := restaurar_copia(o, 'client_events', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'org_id', o, 'client_id', c, 'event_type', 'x')));
  IF depois #>> '{recusadas,0,motivo}' NOT LIKE '%LGPD%' THEN RAISE EXCEPTION 'FALHOU: LGPD %', depois; END IF;

  -- ---- fora da restauração, as travas continuam ----
  PERFORM set_config('role', 'authenticated', true);
  PERFORM set_config('app.restaurando_copia', '1', true); -- nem ligando o sinal na mão
  INSERT INTO contratos (org_id, client_id, titulo, corpo, status, assinado_nome, assinado_em) VALUES (o, c, 'Falso', 'x', 'assinado', 'Ana Prova', quando) RETURNING id INTO ct;
  PERFORM set_config('role', 'postgres', true);
  SELECT count(*) INTO n FROM contratos WHERE id = ct AND status = 'enviado' AND assinado_nome IS NULL; IF n <> 1 THEN RAISE EXCEPTION 'FALHOU: termo falso'; END IF;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
