-- Migration gerada a partir de supabase/supabase-restaurar-copia-colar.sql
-- Conteúdo idêntico ao arquivo colar; não editar em separado.
-- Aplicado no banco em 2026-12-30 (pelo MCP do Supabase, migration restaurar_copia).
-- ============================================================
-- Restaurar a cópia completa (lote 179): devolve à MESMA clínica o que falta (fichas, termos,
--   assinaturas, estoque, atendimentos), com o código e a data originais.
-- Só a dona (master) usa. Nunca altera nem apaga o que já existe. Não muda dados ao ser colado. Pode rodar de novo.
-- Assinaturas que voltam de um arquivo ficam marcadas em restaurado_em: não valem como colhidas agora.
-- Para desfazer: DROP FUNCTION public.restaurar_copia(uuid, text, jsonb);
--   (as colunas restaurado_em e as travas podem ficar: sem a função, funcionam como antes)
-- ============================================================
ALTER TABLE public.contratos ADD COLUMN IF NOT EXISTS restaurado_em timestamptz;
ALTER TABLE public.sessao_assinaturas ADD COLUMN IF NOT EXISTS restaurado_em timestamptz;
ALTER TABLE public.consentimentos_imagem ADD COLUMN IF NOT EXISTS restaurado_em timestamptz;
ALTER TABLE public.anamnesis_assinaturas ADD COLUMN IF NOT EXISTS restaurado_em timestamptz;
ALTER TABLE public.paciente_alertas ADD COLUMN IF NOT EXISTS restaurado_em timestamptz;

-- Verdadeiro só dentro de restaurar_copia: quem entra pelo app não consegue ligar isto.
CREATE OR REPLACE FUNCTION public.restaurando_copia()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(current_setting('app.restaurando_copia', true), '') = '1'
     AND current_user NOT IN ('anon', 'authenticated');
$$;

-- ---------- travas: iguais às de hoje, com a exceção da restauração ----------
CREATE OR REPLACE FUNCTION public.contratos_integridade()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'extensions'
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.corpo_hash := encode(extensions.digest(convert_to(NEW.corpo, 'UTF8'), 'sha256'), 'hex');
    IF public.restaurando_copia() THEN
      RETURN NEW;
    END IF;
    NEW.status := 'enviado';
    NEW.assinado_em := NULL;
    NEW.assinado_nome := NULL;
    NEW.assinatura_img := NULL;
    NEW.assinatura_ip := NULL;
    NEW.assinatura_user_agent := NULL;
    NEW.restaurado_em := NULL;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF OLD.status = 'assinado' THEN
    RAISE EXCEPTION 'Contrato assinado não pode ser alterado.';
  END IF;
  IF NEW.corpo IS DISTINCT FROM OLD.corpo OR NEW.corpo_hash IS DISTINCT FROM OLD.corpo_hash
     OR NEW.client_id IS DISTINCT FROM OLD.client_id OR NEW.org_id IS DISTINCT FROM OLD.org_id THEN
    RAISE EXCEPTION 'O texto e a paciente do contrato não mudam depois de enviado. Cancele e envie outro.';
  END IF;
  IF NEW.status = 'assinado' AND current_setting('app.contrato_assinando', true) IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Só a paciente assina o contrato, pelo portal.';
  END IF;
  IF NEW.status = 'cancelado' AND OLD.status <> 'cancelado' THEN
    NEW.cancelado_em := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sessao_assinaturas_trava()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF public.restaurando_copia() THEN
      RETURN NEW;
    END IF;
    NEW.registrado_por := coalesce(auth.uid(), NEW.registrado_por);
    NEW.assinado_em := now();
    NEW.restaurado_em := NULL;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Assinatura de sessão não pode ser alterada.';
END;
$$;

CREATE OR REPLACE FUNCTION public.paciente_alertas_trava()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF public.restaurando_copia() THEN
      RETURN NEW;
    END IF;
    NEW.criado_por := coalesce(auth.uid(), NEW.criado_por);
    NEW.criado_em := now();
    NEW.encerrado_em := NULL;
    NEW.encerrado_por := NULL;
    NEW.encerrado_por_nome := NULL;
    NEW.encerrado_motivo := NULL;
    NEW.restaurado_em := NULL;
    RETURN NEW;
  END IF;
  IF NEW.org_id IS DISTINCT FROM OLD.org_id OR NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.tipo IS DISTINCT FROM OLD.tipo OR NEW.gravidade IS DISTINCT FROM OLD.gravidade
     OR NEW.texto IS DISTINCT FROM OLD.texto OR NEW.agenda_id IS DISTINCT FROM OLD.agenda_id
     OR NEW.protocolo_aplicado_id IS DISTINCT FROM OLD.protocolo_aplicado_id
     OR NEW.criado_por IS DISTINCT FROM OLD.criado_por OR NEW.criado_por_nome IS DISTINCT FROM OLD.criado_por_nome
     OR NEW.criado_em IS DISTINCT FROM OLD.criado_em THEN
    RAISE EXCEPTION 'Alerta do prontuário não pode ser reescrito. Encerre e anote um novo.';
  END IF;
  IF OLD.encerrado_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este alerta já foi encerrado.';
  END IF;
  IF NEW.encerrado_em IS NOT NULL THEN
    NEW.encerrado_em := now();
    NEW.encerrado_por := coalesce(auth.uid(), NEW.encerrado_por);
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.estoque_consumo_ao_aplicar_protocolo()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  -- Na restauração as saídas originais voltam da própria cópia: não descontar de novo.
  IF NEW.protocolo_id IS NULL OR public.restaurando_copia() THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.estoque_consumo (org_id, produto_nome, quantidade, tipo, protocolo_aplicado_id, agenda_id, created_by)
  SELECT NEW.org_id, d.produto_nome, d.quantidade, 'estimado', NEW.id, NEW.agenda_id, NEW.created_by
  FROM public.protocolos_descartaveis d
  WHERE d.protocolo_id = NEW.protocolo_id
    AND NOT EXISTS (
      SELECT 1
      FROM public.estoque_consumo c
      WHERE c.org_id = NEW.org_id
        AND c.tipo = 'estimado'
        AND public.estoque_chave_produto(c.produto_nome) = public.estoque_chave_produto(d.produto_nome)
        AND (
          c.protocolo_aplicado_id = NEW.id
          OR (NEW.agenda_id IS NOT NULL AND c.agenda_id = NEW.agenda_id AND c.protocolo_aplicado_id IS NULL)
        )
    )
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.anotar_historico_ficha()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_antes jsonb;
  v_org uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.org_id ELSE OLD.org_id END;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(a.key, a.value) INTO v_antes
    FROM jsonb_each(to_jsonb(OLD)) a
    WHERE a.value IS DISTINCT FROM to_jsonb(NEW) -> a.key;
    IF v_antes IS NULL THEN RETURN NULL; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    v_antes := to_jsonb(OLD);
  END IF;
  -- Clínica inteira sendo apagada: não há onde guardar.
  IF EXISTS (SELECT 1 FROM public.organizations WHERE id = v_org) THEN
    INSERT INTO public.anamnesis_audit_log (org_id, registro_id, action, author_id, payload)
    VALUES (
      v_org,
      CASE WHEN TG_OP = 'INSERT' THEN NEW.id ELSE OLD.id END,
      CASE WHEN TG_OP = 'INSERT' AND public.restaurando_copia() THEN 'restaurada'
           WHEN TG_OP = 'INSERT' THEN 'criada' WHEN TG_OP = 'UPDATE' THEN 'alterada' ELSE 'apagada' END,
      auth.uid(),
      CASE WHEN v_antes IS NULL THEN NULL ELSE jsonb_build_object('antes', v_antes) END
    );
  END IF;
  RETURN NULL;
END;
$$;

-- ---------- a restauração ----------
-- Recebe um lote de linhas de UMA tabela. Cada linha entra sozinha: uma ruim não derruba as outras.
-- Devolve { entraram, ja_existiam, recusadas: [{id, motivo}], trocas: {codigo antigo: codigo atual} }.
CREATE OR REPLACE FUNCTION public.restaurar_copia(p_org uuid, p_tabela text, p_linhas jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- liga: coluna → tabela do cadastro ligado. "!" no começo: sem ele a linha não entra; sem "!": o campo fica vazio.
  -- gente: colunas com o login de quem fez; login que não existe mais fica vazio.
  k_cfg constant jsonb := $cfg${
    "procedure_categories": {},
    "anamnesis_funcoes": {},
    "anamnesis_campos_personalizados": {"liga": {"funcao_id": "!anamnesis_funcoes"}},
    "procedures": {"liga": {"category_id": "procedure_categories"}},
    "procedure_stock_usage": {"liga": {"procedure_id": "!procedures"}},
    "salas": {},
    "protocolos": {},
    "protocolos_descartaveis": {"liga": {"protocolo_id": "!protocolos"}},
    "planos_terapeuticos": {},
    "planos_terapeuticos_procedimentos": {"liga": {"plano_id": "!planos_terapeuticos", "procedure_id": "!procedures"}},
    "contrato_modelos": {},
    "organization_legal_documents": {},
    "clients": {"liga": {"indicado_por": "clients"}, "gente": ["responsible_user_id"]},
    "agenda": {"liga": {"cliente_id": "!clients", "plano_id": "planos_terapeuticos", "procedure_id": "procedures", "sala_id": "salas"}, "gente": ["user_id", "professional_id", "sold_by_user_id", "faltou_por"]},
    "agenda_waitlist": {"liga": {"client_id": "!clients"}},
    "anamnesis_registros": {"liga": {"client_id": "!clients", "funcao_id": "!anamnesis_funcoes"}, "gente": ["author_id"]},
    "anamnese_mapa_marcacoes": {"liga": {"client_id": "!clients", "registro_id": "!anamnesis_registros"}},
    "client_evolution_photos": {"liga": {"client_id": "!clients", "procedure_id": "procedures"}},
    "simulacoes_resultado": {"liga": {"client_id": "!clients", "foto_id": "client_evolution_photos"}, "gente": ["gerado_por", "salvo_por"]},
    "analise_pele": {"liga": {"client_id": "!clients", "anamnesis_registro_id": "anamnesis_registros"}, "gente": ["user_id", "validado_por"]},
    "skincare_rotinas": {"liga": {"client_id": "!clients"}, "gente": ["criado_por"]},
    "client_events": {"liga": {"client_id": "!clients"}, "gente": ["created_by_user_id"]},
    "consulta_transcricoes": {"liga": {"client_id": "!clients"}, "gente": ["gravado_por", "aprovado_por"]},
    "contratos": {"liga": {"client_id": "!clients", "modelo_id": "contrato_modelos"}, "gente": ["criado_por"], "marca": true},
    "consentimentos_imagem": {"liga": {"client_id": "!clients"}, "gente": ["registrado_por"], "marca": true},
    "anamnesis_assinaturas": {"liga": {"registro_id": "!anamnesis_registros", "client_id": "!clients"}, "gente": ["signer_id"], "marca": true},
    "orcamentos": {"liga": {"client_id": "!clients"}, "gente": ["sold_by_user_id"]},
    "client_packages": {"liga": {"client_id": "!clients", "procedure_id": "procedures", "orcamento_id": "orcamentos"}},
    "package_consumptions": {"liga": {"package_id": "!client_packages"}},
    "sessao_assinaturas": {"liga": {"client_id": "!clients", "package_id": "client_packages"}, "gente": ["registrado_por"], "marca": true},
    "protocolos_aplicados": {"liga": {"client_id": "!clients", "protocolo_id": "protocolos"}, "gente": ["created_by"]},
    "paciente_alertas": {"liga": {"client_id": "!clients", "protocolo_aplicado_id": "protocolos_aplicados"}, "gente": ["criado_por", "encerrado_por"], "marca": true},
    "estoque_produtos": {"gente": ["created_by"]},
    "estoque_notas_entrada": {"gente": ["created_by"]},
    "estoque_entradas": {"liga": {"nota_id": "estoque_notas_entrada"}, "gente": ["created_by"]},
    "estoque_consumo": {"liga": {"procedure_id": "procedures", "protocolo_aplicado_id": "protocolos_aplicados", "pedido_profissional_id": "!pedidos_profissionais", "pedido_separacao_id": "!pedido_profissional_separacao"}, "gente": ["created_by"]},
    "financeiro": {"liga": {"procedure_id": "procedures", "agenda_id": "agenda"}, "gente": ["user_id"]},
    "contas_a_pagar": {},
    "contas_a_receber": {"liga": {"client_id": "!clients", "financeiro_id": "financeiro", "agenda_id": "agenda", "pedido_profissional_id": "!pedidos_profissionais"}, "gente": ["created_by"]},
    "leads": {"liga": {"client_id": "clients"}, "gente": ["created_by"]},
    "lead_contatos": {"liga": {"lead_id": "!leads"}, "gente": ["created_by"]}
  }$cfg$;
  v_cfg jsonb := k_cfg -> p_tabela;
  v_tem_org boolean;
  v_linha jsonb;
  v_id uuid;
  v_dono uuid;
  v_cols text;
  v_motivo text;
  v_ok boolean;
  v_n integer;
  v_atual uuid;
  v_paciente uuid;
  r record;
  v_entraram integer := 0;
  v_ja integer := 0;
  v_recusadas jsonb := '[]';
  v_trocas jsonb := '{}';
BEGIN
  IF auth.uid() IS NULL OR p_org IS NULL OR NOT public.is_master_for_org(p_org) OR public.falta_segunda_etapa() THEN
    RAISE insufficient_privilege USING MESSAGE = 'Só a administradora da clínica pode restaurar a cópia completa.';
  END IF;
  IF v_cfg IS NULL THEN
    RAISE EXCEPTION 'Este tipo de dado não pode ser restaurado.';
  END IF;
  IF jsonb_typeof(p_linhas) IS DISTINCT FROM 'array' OR jsonb_array_length(p_linhas) > 500 THEN
    RAISE EXCEPTION 'Lote inválido.';
  END IF;
  v_tem_org := EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = format('public.%I', p_tabela)::regclass AND attname = 'org_id' AND NOT attisdropped);

  PERFORM set_config('app.restaurando_copia', '1', true);

  FOR v_linha IN SELECT value FROM jsonb_array_elements(p_linhas) LOOP
    v_id := NULL;
    v_motivo := NULL;
    BEGIN
      v_id := (v_linha ->> 'id')::uuid;
      IF v_id IS NULL THEN v_motivo := 'linha sem código'; END IF;

      IF v_motivo IS NULL AND v_tem_org AND (v_linha ->> 'org_id') IS DISTINCT FROM p_org::text THEN
        v_motivo := 'é de outra clínica';
      END IF;

      -- Já existe: não mexe.
      IF v_motivo IS NULL THEN
        v_dono := NULL;
        EXECUTE format('SELECT %s FROM public.%I WHERE id = $1', CASE WHEN v_tem_org THEN 'org_id' ELSE '$2' END, p_tabela)
          INTO v_dono USING v_id, p_org;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n > 0 THEN
          IF v_dono = p_org THEN v_ja := v_ja + 1; CONTINUE; END IF;
          v_motivo := 'código já usado';
        END IF;
      END IF;

      -- Cadastros ligados: têm de ser desta clínica.
      IF v_motivo IS NULL THEN
        FOR r IN SELECT l.key AS coluna, ltrim(l.value, '!') AS tabela, l.value LIKE '!%' AS exige
                 FROM jsonb_each_text(coalesce(v_cfg -> 'liga', '{}')) l
                 WHERE nullif(v_linha ->> l.key, '') IS NOT NULL LOOP
          EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id = $1 AND org_id = $2)', r.tabela)
            INTO v_ok USING (v_linha ->> r.coluna)::uuid, p_org;
          IF NOT v_ok THEN
            IF r.exige THEN
              v_motivo := CASE r.tabela WHEN 'clients' THEN 'a paciente não está cadastrada' ELSE 'falta o cadastro ligado a ela' END;
              EXIT;
            END IF;
            v_linha := v_linha || jsonb_build_object(r.coluna, NULL);
          END IF;
        END LOOP;
      END IF;

      -- Paciente que pediu exclusão dos dados (LGPD) não volta por aqui.
      IF v_motivo IS NULL THEN
        v_paciente := CASE WHEN p_tabela = 'clients' THEN v_id
          ELSE nullif(coalesce(v_linha ->> 'client_id', v_linha ->> 'cliente_id'), '')::uuid END;
        IF v_paciente IS NOT NULL AND (
          EXISTS (SELECT 1 FROM public.clients c WHERE c.id = v_paciente AND c.lgpd_erased_at IS NOT NULL)
          OR EXISTS (SELECT 1 FROM public.lgpd_requests q WHERE q.org_id = p_org AND q.client_id = v_paciente AND q.kind = 'erase')
        ) THEN
          v_motivo := 'a paciente pediu a exclusão dos dados (LGPD)';
        END IF;
      END IF;

      IF v_motivo IS NULL THEN
        FOR r IN SELECT g.value AS coluna FROM jsonb_array_elements_text(coalesce(v_cfg -> 'gente', '[]')) g
                 WHERE nullif(v_linha ->> g.value, '') IS NOT NULL LOOP
          IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = (v_linha ->> r.coluna)::uuid) THEN
            v_linha := v_linha || jsonb_build_object(r.coluna, NULL);
          END IF;
        END LOOP;
        IF (v_cfg ->> 'marca')::boolean THEN
          v_linha := v_linha || jsonb_build_object('restaurado_em', now());
        END IF;

        IF p_tabela = 'contratos' AND v_linha ? 'corpo_hash' AND (v_linha ->> 'corpo_hash')
           IS DISTINCT FROM encode(sha256(convert_to(v_linha ->> 'corpo', 'UTF8')), 'hex') THEN
          v_motivo := 'o texto do contrato foi alterado no arquivo';
        ELSIF p_tabela = 'anamnesis_registros' AND v_linha ->> 'tipo_anamnese' IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.anamnesis_tipos t WHERE t.id::text = v_linha ->> 'tipo_anamnese') THEN
          v_linha := v_linha || '{"tipo_anamnese": null}';
        ELSIF p_tabela = 'package_consumptions' AND (
          SELECT (SELECT count(*) FROM public.package_consumptions u WHERE u.package_id = p.id) >= p.sessoes_utilizadas
          FROM public.client_packages p WHERE p.id = (v_linha ->> 'package_id')::uuid) THEN
          -- O pacote já conta todas as sessões usadas: esta foi desfeita depois da cópia.
          v_motivo := 'a sessão foi desfeita depois da cópia';
        ELSIF p_tabela = 'clients' THEN
          -- Códigos que outra paciente passou a usar não impedem a volta desta.
          IF EXISTS (SELECT 1 FROM public.clients c WHERE c.org_id = p_org AND c.indicacao_codigo = v_linha ->> 'indicacao_codigo') THEN
            v_linha := v_linha || '{"indicacao_codigo": null}';
          END IF;
          IF EXISTS (SELECT 1 FROM public.clients c WHERE c.org_id = p_org AND c.legacy_cliente_id = (v_linha ->> 'legacy_cliente_id')::bigint) THEN
            v_linha := v_linha || '{"legacy_cliente_id": null}';
          END IF;
        END IF;
      END IF;

      IF v_motivo IS NULL THEN
        -- Só colunas que existem; vazio em coluna obrigatória usa o padrão do banco.
        SELECT string_agg(quote_ident(a.attname), ', ') INTO v_cols
        FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = format('public.%I', p_tabela)::regclass AND a.attnum > 0 AND NOT a.attisdropped
          AND v_linha ? a.attname::text
          AND (jsonb_typeof(v_linha -> a.attname::text) <> 'null' OR NOT a.attnotnull);
        EXECUTE format('INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1) ON CONFLICT DO NOTHING',
          p_tabela, v_cols) USING v_linha;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        IF v_n = 1 THEN
          v_entraram := v_entraram + 1;
        ELSE
          -- Mesmo cadastro refeito com outro código: o que vier depois se liga a ele.
          v_atual := NULL;
          IF p_tabela = 'clients' THEN
            SELECT c.id INTO v_atual FROM public.clients c WHERE c.org_id = p_org AND c.cpf = v_linha ->> 'cpf';
          ELSIF p_tabela = 'anamnesis_funcoes' THEN
            SELECT f.id INTO v_atual FROM public.anamnesis_funcoes f WHERE f.org_id = p_org AND f.slug = v_linha ->> 'slug';
          END IF;
          IF v_atual IS NOT NULL THEN v_trocas := v_trocas || jsonb_build_object(v_id::text, v_atual); END IF;
          v_ja := v_ja + 1;
        END IF;
      END IF;
    EXCEPTION WHEN others THEN
      v_motivo := 'dado inválido (' || SQLSTATE || ')';
    END;
    IF v_motivo IS NOT NULL THEN
      v_recusadas := v_recusadas || jsonb_build_object('id', v_linha ->> 'id', 'motivo', v_motivo);
    END IF;
  END LOOP;

  PERFORM set_config('app.restaurando_copia', '', true);

  IF v_entraram > 0 THEN
    INSERT INTO public.audit_logs (org_id, user_id, role_technical, action, table_name, metadata)
    VALUES (p_org, auth.uid(), 'master', 'backup.restaurou', p_tabela,
            jsonb_build_object('entraram', v_entraram, 'ja_existiam', v_ja, 'recusadas', jsonb_array_length(v_recusadas)));
  END IF;
  RETURN jsonb_build_object('entraram', v_entraram, 'ja_existiam', v_ja, 'recusadas', v_recusadas, 'trocas', v_trocas);
END;
$$;

REVOKE ALL ON FUNCTION public.restaurar_copia(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restaurar_copia(uuid, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.restaurando_copia() TO anon, authenticated, service_role;
NOTIFY pgrst, 'reload schema';
