# Robô de atendimento no WhatsApp

Responde as pacientes 24h (ou só fora do expediente), com o jeito de escrever da
própria clínica. Tela: Configurações › **Robô de atendimento**.

## O que ele faz

- Tira dúvidas com as informações que a clínica cadastrou (tabela de procedimentos com
  preço e duração, endereço, telefone e o campo "Informações que o robô pode usar").
- Mostra horários livres e **agenda** na agenda da clínica (mesma regra da página pública
  de agendamento), e **remarca** o próximo horário da paciente.
- **Entende áudio** da paciente: transcreve (o áudio não é guardado) e a transcrição aparece com 🎤.
  Só transcreve quando é o robô que vai responder. Não responde em áudio nem lê foto.
- **Pedido de cancelamento**: ele não cancela. Avisa a paciente que a equipe vai confirmar, e a
  conversa mostra o horário com **Cancelar o horário** ou **Manter o horário**.
- **Sugerir resposta**: escreve um rascunho para a atendente conferir; nunca envia sozinho.
- **Tempo de resposta** (últimos 7 dias) e conversas esperando há mais de 10 minutos no topo.
- Manda o **link de pré-cadastro** e o link de agendamento.
- **Passa para a equipe** quando: a paciente pede uma pessoa; parece urgência (dor forte,
  sangramento, falta de ar, alergia…); é dúvida de saúde; não sabe a resposta; o limite do
  mês acabou; ou a IA falhou. A conversa fica marcada "Precisa da equipe".
- Quando alguém da equipe responde (pelo app ou pelo WhatsApp Business no celular, se a
  clínica usa a coexistência da Meta), o robô fica quieto naquela conversa por 12 horas.

## Travas de segurança (antes de enviar qualquer resposta)

- Nunca dá diagnóstico, não indica remédio/dose e não promete resultado. Respostas com
  "garanto", "100%", "vai sumir", "você tem melasma", "tome 20 mg"… são barradas e a conversa
  vai para a equipe (`conferirResposta` em `lib/robo-regras.js`).
- Preço só da tabela: qualquer "R$" que não esteja cadastrado barra a resposta.
- Ele se apresenta como **assistente virtual** na primeira mensagem.

## Como ele aprende com a atendente

1. Toda resposta da equipe vira um par **"pergunta da paciente → resposta da atendente"**.
2. Antes de guardar, o app **tira dados pessoais** (nome, telefone, CPF, e-mail, CEP, datas,
   links) e **descarta** qualquer par que fale de saúde (gestação, alergia, remédio, doença,
   cirurgia, reação…).
3. O par fica **"para revisar"**. Só entra no robô depois que alguém da clínica aprova
   (pode editar o texto antes).
4. A **voz da clínica** é um resumo do jeito de escrever (como cumprimenta, como se despede,
   emojis, tamanho). O app faz uma contagem simples e, no plano Com IA, a IA deixa o texto
   mais natural. A clínica edita e aprova.
5. Na hora de responder, o robô recebe a voz aprovada e os 4 exemplos aprovados mais
   parecidos com a pergunta (sem IA para escolher, por palavras em comum).
6. Também dá para **ensinar uma resposta** na mão e **importar conversas antigas** exportadas
   do WhatsApp (arquivo .txt, sem mídia).

## LGPD

- **Finalidade**: atendimento da própria clínica. Os exemplos não saem da clínica, não são
  compartilhados entre clínicas e não treinam modelo de terceiros (`store: false` na OpenAI).
- **Minimização**: o material de aprendizado é anonimizado e sem dados de saúde; as mensagens
  completas ficam só 180 dias (`robo_limpar_antigas()`, roda todo dia junto com o robô das notas).
- **Transparência**: o robô se apresenta como assistente virtual. Recomenda-se incluir na
  política de privacidade da clínica que o atendimento no WhatsApp pode ser automatizado e
  que respostas da equipe, sem dados pessoais, ajudam a melhorar o atendimento.
- **Oposição**: se a paciente escrever "não quero que usem minhas mensagens", a conversa sai
  do aprendizado automaticamente. A clínica pode desligar o aprendizado e **apagar tudo** o
  que o robô aprendeu com um botão.
- **Acesso**: só a equipe da clínica vê as conversas (RLS por clínica). Configurar o robô e
  aprovar exemplos é só para gestor.

## Custo da IA

- Só no plano **Com IA** (o mesmo bloqueio da análise de pele).
- **Limite de respostas por mês** por clínica (padrão 500, máximo 2.000). Ao chegar no limite,
  as mensagens vão direto para a equipe.
- **Áudio**: cerca de US$ 0,003 por minuto, até 3 MB por áudio.
- No máximo **2 chamadas de IA por mensagem** (uma para entender, outra quando precisa olhar a
  agenda), modelo mais barato, resposta curta (até 350 tokens). Orçamento separado por clínica
  (`robo:<clínica>`), para não consumir o da análise de pele.
- Regras sem IA resolvem antes: pedido de pessoa, urgência, limite, mensagem que não é texto.

## Para ligar (checklist)

1. Rodar `supabase/supabase-robo-atendimento-colar.sql` (depois de
   `supabase-whatsapp-clinica-colar.sql` e `supabase-whatsapp-assistente-colar.sql`).
2. Na Vercel: `META_APP_SECRET` e `WHATSAPP_VERIFY_TOKEN` (ver `docs/WHATSAPP-CONECTAR.md`),
   além de `OPENAI_KEY`, que já existe.
3. No app da Meta, webhook `https://SEU-DOMINIO/api/whatsapp-webhook` assinando **messages**
   (e **smb_message_echoes**, se a clínica usa o WhatsApp Business no celular junto).
4. Clínica: conectar o WhatsApp com o ID da conta (WABA), cadastrar preços na tabela de
   procedimentos, importar algumas conversas antigas, aprovar exemplos e a voz, e ligar o robô.
