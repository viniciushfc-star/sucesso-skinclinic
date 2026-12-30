-- Prova das duas etapas. Termina SEMPRE em erro de propósito: desfaz tudo.
-- Pode ser colada logo depois do supabase-duas-etapas-colar.sql, na mesma execução.
DO $prova$
DECLARE
  com uuid := gen_random_uuid(); sem uuid := gen_random_uuid(); p record; barrou boolean; n integer;
BEGIN
  INSERT INTO auth.users (id, email) SELECT u, u || '@prova.test' FROM unnest(ARRAY[com, sem]) u;
  INSERT INTO auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret)
    VALUES (gen_random_uuid(), com, 'x', 'totp', 'verified', now(), now(), 'x'), (gen_random_uuid(), sem, 'x', 'totp', 'unverified', now(), now(), 'x');
  INSERT INTO storage.objects (bucket_id, name) VALUES ('org-logos', 'prova/' || com);
  FOR p IN SELECT * FROM (VALUES
    ('sem duas etapas', json_build_object('sub', sem, 'role', 'authenticated', 'aal', 'aal1')::text, 'authenticated', false),
    ('só a senha', json_build_object('sub', com, 'role', 'authenticated', 'aal', 'aal1')::text, 'authenticated', true),
    ('token sem nível', json_build_object('sub', com, 'role', 'authenticated')::text, 'authenticated', true),
    ('com o código', json_build_object('sub', com, 'role', 'authenticated', 'aal', 'aal2')::text, 'authenticated', false),
    ('visitante', '{"role":"anon"}', 'anon', false),
    ('servidor', '{"role":"service_role"}', 'service_role', false),
    ('sem token', '', 'anon', false)
  ) x(quem, claims, papel, deve) LOOP
    PERFORM set_config('request.jwt.claims', p.claims, true);
    PERFORM set_config('role', p.papel, true);
    BEGIN PERFORM public.exigir_duas_etapas(); barrou := false; EXCEPTION WHEN insufficient_privilege THEN barrou := true; END;
    IF p.papel = 'authenticated' THEN SELECT count(*) INTO n FROM storage.objects WHERE name = 'prova/' || com; END IF;
    PERFORM set_config('role', 'postgres', true);
    IF barrou <> p.deve THEN RAISE EXCEPTION 'FALHOU: %', p.quem; END IF;
    IF p.papel = 'authenticated' AND (n = 0) <> p.deve THEN RAISE EXCEPTION 'FALHOU arquivo: % (%)', p.quem, n; END IF;
  END LOOP;
  RAISE EXCEPTION 'PROVA OK (nada foi gravado)';
END;
$prova$;
