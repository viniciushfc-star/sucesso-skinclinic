# IA com fotos de pacientes e assinatura eletrônica — o que vale e o que avisar

> Não é parecer jurídico. Serve para o dono do SkinClinic e para as clínicas
> levarem ao advogado. Os textos da tela ficam em `js/utils/avisos-legais.js`.

## 1. Fotos e dados enviados à IA (LGPD)

**Quem é quem**

| Papel na LGPD | Quem |
|---|---|
| Controladora (decide o uso) | A clínica |
| Operadora (trata em nome da clínica) | SkinClinic |
| Suboperadora | OpenAI (serviço de IA), Supabase (banco/fotos), Vercel (servidor) |

Foto de rosto e dado de pele são **dados de saúde = dado pessoal sensível**
(art. 5º, II e art. 11). A base usada é o **consentimento específico e destacado**
da paciente (art. 11, I), colhido no portal antes do envio, e a tutela da saúde
pelo profissional (art. 11, II, "f") para o uso dentro do atendimento.

**O que o app já faz**

- A paciente só envia fotos quando a clínica libera e marca a autorização
  (texto `CONSENTIMENTO_IA_FOTOS`, versão `VERSAO_CONSENTIMENTO_IA`).
- Para a IA vão só as fotos e as respostas do questionário — sem nome, CPF ou
  telefone. A identificação usada no controle de custo é `org:<id da clínica>`.
- As chamadas à OpenAI saem com `store: false` (`lib/openai-client.js`): o pedido
  não fica guardado para avaliação nem treino. Pela política da API, dados enviados
  pela API não são usados para treinar modelos.
- O resultado da IA é rascunho para a equipe; a paciente só vê o texto validado.
- A revisão de injetáveis manda só marcações e respostas da ficha, sem dados pessoais.

**O que depende do dono do SkinClinic (checklist)**

1. Aceitar o **Data Processing Addendum (DPA) da OpenAI** na conta da API
   (painel da OpenAI → Settings → Organization → Data controls / DPA). Guardar o PDF.
2. Se possível, pedir à OpenAI **retenção zero** (Zero Data Retention) para a conta.
3. Ter um **contrato de operador** com cada clínica (pode ser uma cláusula nos
   termos de uso do SkinClinic) dizendo: o SkinClinic trata os dados em nome da
   clínica, lista os suboperadores acima, informa a **transferência internacional**
   (art. 33 — OpenAI e Vercel nos EUA) com base em cláusulas contratuais, prazo de
   guarda e exclusão a pedido, e aviso de incidente.
4. Publicar a **lista de suboperadores** na política de privacidade.
5. Revisar com advogado o texto `CONSENTIMENTO_IA_FOTOS` e, ao mudar, trocar a versão.

## 2. Assinatura eletrônica: simples x ICP-Brasil

| Tipo | Como é | Onde vale |
|---|---|---|
| **Simples** (o que o app faz) | Nome completo + desenho com o dedo + data, hora, IP, aparelho e o código (SHA-256) do texto | Contratos de prestação de serviço, termos de consentimento, orçamentos. Vale como prova entre as partes (MP 2.200-2/2001, art. 10, §2º; Código Civil art. 107). Em disputa, o peso depende das provas guardadas. |
| **Avançada** | Vínculo forte com a pessoa (ex.: gov.br, plataformas com validação de identidade) | Mais força de prova; usada por plataformas como D4Sign, Clicksign, ZapSign. |
| **Qualificada (ICP-Brasil)** | Certificado digital (e-CPF/e-CNPJ) | Exigida por norma em alguns casos: prontuário 100% eletrônico sem papel (Res. CFM 1.821/2007 e normas equivalentes de outros conselhos), receita de medicamento controlado, documentos para órgãos públicos que a exijam (Lei 14.063/2020). |

**O que a tela diz**

- Para a equipe (Contratos da paciente): `AVISO_ASSINATURA_CLINICA` — é assinatura
  simples, não ICP-Brasil; para documentos que exigem certificado, usar plataforma
  ICP-Brasil ou papel.
- Para a paciente (portal, antes de assinar): `AVISO_ASSINATURA_PACIENTE`.

**Se quiser ir além (futuro):** integrar uma plataforma que faça assinatura avançada
ou ICP-Brasil (ex.: ZapSign, Clicksign, D4Sign) para os documentos que exigem.

## 3. Robô de atendimento no WhatsApp

Ver `docs/ROBO-ATENDIMENTO.md` (aprendizado com conversas, anonimização e consentimento).

## 4. Gravação da consulta por IA (transcrição)

Base: LGPD (dado de saúde, art. 11) e **Resolução CFM 2.454/2026** (em vigor desde
26/08/2026): decisão final do profissional, direito da paciente de recusar IA,
auditoria e transparência.

**O que o app faz**

- Antes de gravar, a profissional lê para a paciente o texto `CONSENTIMENTO_IA_GRAVACAO`
  (versão `VERSAO_CONSENTIMENTO_GRAVACAO`, em `js/utils/transcricao-consulta.js`) e marca
  **aceita** ou **recusa**. Os dois casos ficam registrados em `consulta_transcricoes`
  com data, hora, quem gravou e a versão do texto. Recusa: nada vai para a IA.
- O áudio vai cru para o servidor, só passa pela memória, é transcrito e **apagado**
  (`audio_guardado` sempre `false`). Fica só a transcrição e o texto aprovado.
- A IA monta um rascunho com seis campos e é instruída a usar **só** o que foi dito;
  o que não foi dito fica em branco. Lotes que não aparecem na fala são retirados.
- O rascunho **não** entra no prontuário sozinho. A profissional revisa ao lado da
  transcrição e clica "Aprovar e salvar no prontuário". O registro sai marcado
  "Rascunho de IA revisado por <nome>" e guarda quem aprovou e quando.
- Descartar apaga a transcrição e o rascunho.
- Só no plano Com IA; conta nos usos de IA do mês e no teto de custo.
- Serviço: OpenAI, modelo `gpt-4o-mini-transcribe` (cerca de US$ 0,003 por minuto).
  Mesmos cuidados da seção 1 (DPA, transferência internacional, suboperadores).

**Para o dono do SkinClinic:** revisar com advogado o texto `CONSENTIMENTO_IA_GRAVACAO`
e, ao mudar, trocar a versão.

## 5. Simulação de resultado sobre a foto (consulta)

- **Para que serve:** mostrar à paciente, durante a consulta, uma ideia do que o procedimento pode mudar. É conversa, não promessa nem publicidade.
- **Aviso fixo:** "Simulação ilustrativa — não é promessa de resultado" aparece em toda a tela e é gravado nos pixels de qualquer imagem salva. Vale em qualquer país; os avisos do CFM (2.336/2023 e 2.454/2026) só aparecem no Brasil.
- **CFM 2.336/2023:** sem botão de baixar; a simulação fica numa tabela própria (`simulacoes_resultado`), fora das fotos de evolução, da montagem antes/depois e da divulgação. Pode ser salva só no prontuário, marcada como simulação, ou mostrada sem salvar.
- **CFM 2.454/2026:** a paciente aceita ou recusa antes de a IA tocar na foto (texto `CONSENTIMENTO_IA_SIMULACAO`, versão `ia-simulacao-2026-12`). Fica registrado quem gerou, quando, o modelo e o custo. A decisão é da profissional.
- **LGPD:** vai para a IA só o recorte quadrado da área escolhida, sem nome. A resposta volta para a tela e não é guardada no servidor; o recorte é zerado na memória. A API da OpenAI não usa os dados para treino; para retenção zero (nem os 30 dias de monitoramento de abuso), é preciso contratar "Zero Data Retention" com a OpenAI. Imagem salva: bucket `client-photos`, caminho `<org_id>/<client_id>/simulacao/<id>.jpg`, aberta só por URL assinada de 1 hora.
- **Plano e custo:** só no plano Com IA. Modelo padrão `gpt-image-1-mini` (qualidade média), cerca de US$ 0,01 por simulação. Cada simulação conta como um uso dos 300 do mês e entra no teto de US$ 5 da clínica.
