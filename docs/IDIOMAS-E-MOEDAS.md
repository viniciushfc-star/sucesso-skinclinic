# Idiomas e moedas

Base para vender o SkinClinic fora do Brasil, sem escolher país ainda.
Para quem já usa (Brasil, português, R$) **nada muda**.

## Como funciona

- **Idioma**: português (pt-BR), espanhol (es) e inglês (en).
  - Ordem: o idioma que a pessoa escolheu para si → o da clínica → o último usado no aparelho → o do navegador → pt-BR.
  - Aparelho de quem já usava o app (tem clínica salva) fica em pt-BR no login, mesmo com navegador em inglês.
- **Onde se escolhe**: Configurações › Empresa › *Idioma, país e moeda* (idioma, país, moeda e fuso da clínica)
  e *Meu idioma (só para mim)* para cada pessoa da equipe.
- **Clínica nova**: criada num navegador em espanhol ou inglês já nasce nesse idioma.
- **Portal da paciente**: segue o idioma, a moeda e a data da clínica.

## Arquivos

| Arquivo | O que faz |
|---|---|
| `js/i18n/index.js` | `t("texto")`, escolha do idioma, região da clínica, tradução automática da tela |
| `js/i18n/textos.js` | Lista `[português, espanhol, inglês]` dos textos. **A chave é o próprio texto em português.** |
| `js/i18n/pt-BR.js`, `es.js`, `en.js` | Dicionários de cada idioma (es/en saem de `textos.js`) |
| `js/i18n/iniciar.js` | Liga idioma e recursos do país numa página |
| `js/utils/formato.js` | `dinheiro`, `data`, `dataHora`, `hora`, `numero`, nomes de dias e meses |
| `js/core/regiao.js` | O que é só do Brasil e o ponto preparado para outros meios de pagamento |
| `js/services/regiao-clinica.service.js` | Lê e grava idioma/país/moeda/fuso no banco |
| `js/views/regiao-ficha.js` | Cartão de Configurações › Empresa |
| `supabase/supabase-idioma-moeda-colar.sql` | Colunas novas e portal com a região (migration `20261210130000_idioma_moeda.sql`) |

### Traduzir um texto

1. Copie o texto exatamente como aparece em português na tela.
2. Acrescente uma linha em `js/i18n/textos.js`: `["Texto em português", "Texto en español", "Text in English"]`.
3. Partes que mudam usam `{n}`: `["{n} sala(s) cadastrada(s)", "{n} sala(s) registrada(s)", "{n} room(s) set up"]`.

A tela é traduzida sozinha: em espanhol/inglês o app troca, na tela, todo texto que estiver na lista
(também o que as telas desenham depois). Em pt-BR essa troca nem liga. No código, use `t("texto")`
quando o texto não vai para a tela (ex.: título do cabeçalho, aria-label montado no JS).
Um trecho que não pode ser traduzido (ex.: nome digitado pela clínica) pode ficar dentro de um elemento com `data-sem-traducao`.

### Dinheiro e data

Use sempre `js/utils/formato.js`:

- `dinheiro(valor)` → `R$ 1.234,50` / `$1,234.50` / `1234,50 €`
- `dinheiroSemMilhar(valor)` → telas que sempre mostraram `R$ 1234,50` (continua assim no Brasil)
- `data(d)`, `dataHora(d, opções)`, `hora(d, opções)`, `simboloMoeda()`

O fuso da clínica só entra quando ela escolhe um; vazio = o do aparelho (como sempre foi).

### Só no Brasil

Pix, NFS-e (nota fiscal), WhatsApp da Meta (+55), CPF, CNPJ, CEP e os avisos de assinatura ICP-Brasil/CFM
somem quando o país não é Brasil:

- no HTML: `data-so-brasil="pix"` (ou `cpf`, `nfse`, `whatsapp_cloud`, `cnpj`, `cep`, `cfm`, `lgpd`);
- no JS: `recursoDisponivel("pix")`.

Meio de pagamento fora do Brasil: `provedorPagamento()` devolve `null` (nenhum ligado). Para ligar um
(ex.: Stripe), acrescente o país em `PROVEDORES` em `js/core/regiao.js` e a tela correspondente.

## Para ligar no banco

Cole `supabase/supabase-idioma-moeda-colar.sql` no SQL Editor do Supabase e rode (pode rodar de novo).
Sem isso o app continua em pt-BR / Brasil / R$, e salvar o idioma avisa que falta o script.

## Já traduzido (es/en)

- Login e criar conta (`index.html`), criar clínica (`onboarding.html`)
- Menu lateral, topo e títulos das telas
- Agenda (barra, painel do horário, marcar e dar baixa: rótulos, botões e avisos principais)
- Ficha da paciente (abas, botões, campos e avisos principais)
- Portal da paciente (entrar, painel, agendar, completar cadastro, termo)
- Configurações › Empresa: cartão de idioma e moeda e os títulos principais

## Falta traduzir

Estas telas ainda aparecem em português quando a clínica está em espanhol ou inglês
(dinheiro e data já seguem a moeda e o formato do país onde passam por `formato.js`):

- **Textos longos de ajuda** da agenda e da ficha (dicas de rodapé, avisos com várias frases)
- Hoje (dashboard) e cartões do topo (`R$ 0` fixo no HTML)
- Pacientes (lista e cadastro novo)
- Financeiro (todas as abas), Contas a receber, Comissões, Contador, Custo fixo
- Procedimentos e precificação, Taxas da maquininha, Radar de mercado
- Estoque, Notas fiscais (fora do Brasil só mostra o aviso), Equipe e permissões
- Anamnese (fichas, perguntas e relatórios), Análises de pele, Skincare, Protocolo, Estudo de caso
- Relacionamento (CRM e funil), Marketing, Calendário de conteúdo, Copiloto
- Configurações (master), Auditoria, Backup, Exportar e importar, Documentos e termos, Modelos de mensagem, Robô de atendimento, Central de ajuda, Planos
- Portal: análise de pele, rotina, anamnese, contratos e mensagens
- Cadastro público pelo link (`cadastro.html`) e agendamento público (`agendar.html`): precisam que as
  funções `get_public_clinic` devolvam o idioma da clínica
- E-mails, lembretes de WhatsApp e textos gerados no servidor (`api/`, `routes/`, `lib/`)
- Modelos de documentos (contrato, termo LGPD, política): são textos jurídicos do Brasil; cada país
  precisa de modelos próprios revisados por advogado
- Textos com "R$" montados à mão (cerca de 150 lugares, a maioria em mensagens e relatórios) e a
  máscara de telefone/CEP brasileira
- Preço da assinatura do SkinClinic (`precoBrl`) continua em reais de propósito: definir preço por país
