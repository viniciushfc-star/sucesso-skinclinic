# Kit do piloto SkinClinic

O objetivo é descobrir se uma clínica de verdade consegue usar o SkinClinic no dia a dia sem você do lado, e o que trava quando tenta.

**Não é** para vender, ensinar tudo nem criar funcionalidades durante o piloto. Neste momento, um problema encontrado vale mais que um elogio.

## O que tem neste kit

| Arquivo | Para quê | Quem usa |
|---|---|---|
| `1-LEIA-PRIMEIRO.md` | Plano, calendário, checklist e critérios | Você |
| `2-TAREFAS-E-OBSERVACAO.md` | As 9 tarefas cronometradas e a ficha de observação | Você, junto da clínica |
| `3-MENSAGENS-PARA-CLINICA.md` | Convite, boas-vindas, lembretes, acordo e questionário final | Você manda para a clínica |
| `4-REGISTRO-DE-PROBLEMAS.csv` | Uma linha por problema; abre no Excel ou no Google Planilhas | Você |

---

## Quem chamar

- **De 1 a 2 clínicas**, não mais que isso. Cada clínica a mais é tempo de suporte que você não terá.
- **Perfil ideal:** de 1 a 4 profissionais, com recepção (ou a dona faz a recepção), que hoje usa caderno, planilha ou um sistema de que não gosta, e que atende pelo WhatsApp.
- **Evite:** clínica de amiga muito próxima (ela não vai reclamar), clínica com mais de 6 salas, e quem está muito satisfeito com o sistema atual.
- **Pessoas a observar (como pede o relatório de UX):** 3 recepcionistas e 2 donas, somando as clínicas.

## Calendário (4 semanas)

| Semana | O que acontece | Sua presença |
|---|---|---|
| **0 – Preparação** | Checklist abaixo, convite, acordo assinado | — |
| **1 – Implantação** | Criar a clínica, importar pacientes, cadastrar procedimentos e equipe. **Sessão de observação** com as 9 tarefas | Presencial ou chamada de vídeo com tela compartilhada (2 h) |
| **2 – Sozinhas** | A clínica usa a agenda e a ficha de verdade. Você só responde dúvidas | Uma conversa de 15 min no fim da semana |
| **3 – Dinheiro** | Ligar o Pix e o sinal no portal. A clínica manda o link de agendamento para pacientes reais | Uma conversa de 15 min |
| **Fim** | Questionário final e entrevista de 30 min | Chamada |

> Regra de ouro: **na semana 2 não ensine nada que não for perguntado.** Se precisarem perguntar, isso já é um problema para anotar.

---

## Checklist antes de chamar a primeira clínica

### Legal e dados (obrigatório)
- [ ] **Termos de Uso e Política de Privacidade do SkinClinic** publicados, mesmo que seja uma versão simples. A política precisa dizer que os dados ficam em servidor nos EUA (Supabase, Oregon).
- [ ] **Acordo de piloto** assinado (modelo no arquivo 3). Se puder, peça para um advogado revisar.
- [ ] **Backup:** confirmar no painel do Supabase (Database → Backups) que há backup diário. Se o plano gratuito não tiver, ou você muda o plano ou faz uma exportação manual toda semana.
- [ ] Ligar a **proteção contra senha vazada** no Supabase (Authentication → configurações de senha).

### App
- [ ] Rodar `npm test` uma vez e ver tudo verde.
- [ ] **Teste do Pix no Sandbox do Asaas, do começo ao fim:** gerar um Pix de R$ 5, marcar como pago no painel do Sandbox e ver se entrou sozinho no Financeiro (passo a passo em `docs/LIGAR-PIX-E-NOTA-ASAAS.md`).
- [ ] Abrir o app **no seu celular, pelo 4G** (sem Wi-Fi), e cronometrar quanto a tela Hoje demora para abrir. Anotar o tempo: ele serve de comparação.
- [ ] Apagar ou separar as clínicas de teste para não se confundir com a clínica do piloto.
- [ ] Na tela Empresa → Assinatura, deixar a clínica do piloto no plano **piloto** (sem cobrança).
- [ ] Testar o **convite de equipe** com um e-mail seu: o e-mail chega? Cai no spam? O nome do remetente está certo?

### O que NÃO entra neste piloto
Lembrete automático pelo WhatsApp (API da Meta), sincronização com o Google Agenda, avisos no celular (push), nota fiscal em produção, disparo em massa. Diga isso na conversa inicial para não criar expectativa. Os lembretes pelo botão (WhatsApp no clique) funcionam normalmente.

---

## Como saber se deu certo

Ao fim das 4 semanas, olhe estes números. Os do banco você consegue com o Claude ou no Supabase.

| Sinal | Bom | Preocupante |
|---|---|---|
| Agendamentos lançados pela clínica | 70% ou mais dos atendimentos reais | Voltaram para o caderno ou a planilha |
| Dias em que alguém abriu o app (semanas 2 e 3) | 8 de 10 dias úteis | Menos de 5 |
| Tarefas da sessão de observação feitas **sem ajuda** | 7 de 9 ou mais | Menos de 5 |
| Atendimentos finalizados com baixa (pagamento lançado) | A maioria | Só agendam, não dão baixa |
| Pacientes que usaram o link do portal | Pelo menos 5 | Nenhuma |
| Resposta à pergunta "Pagaria por isso?" | Sim, e diz um valor | "Talvez", "se for barato" |

**Decisão no fim:**
- Se a maioria dos sinais estiver boa, chame mais 3 a 5 clínicas e comece a cobrar.
- Se a maioria estiver ruim, corrija **só os 5 problemas mais graves** do registro e repita com outra clínica.

## Como anotar os problemas

Tudo vai para o `4-REGISTRO-DE-PROBLEMAS.csv`, uma linha por problema. A gravidade:

- **Alta:** impediu a tarefa, perdeu dado ou fez a pessoa desistir.
- **Média:** conseguiu fazer, mas demorou, errou ou precisou de ajuda.
- **Baixa:** estranhou algum texto ou a aparência.

No fim de cada semana, ordene por gravidade e peça ao Claude para corrigir as altas, **uma correção por sessão**.
