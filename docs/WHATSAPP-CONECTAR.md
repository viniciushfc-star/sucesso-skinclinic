# WhatsApp da clínica — conexão simples

## O que mudou no app

- **Assistente em 3 passos** (Configurações › Empresa › WhatsApp da clínica): conta da
  Meta → IDs do número → chave permanente, com links e explicações.
- **Erros da Meta em português** com o que fazer (`lib/whatsapp-erros.js`): chave vencida,
  número de teste, janela de 24h, falta de forma de pagamento etc.
- **Enviar teste**: manda o modelo "Hello World" da Meta para um celular, para a clínica
  ver na hora se ficou certo.
- **Mensagens manuais pelo número da clínica**: o botão de WhatsApp do app agora usa o
  número conectado da clínica (antes usava só o número da plataforma).
- **Recebe as mensagens das pacientes**: ao conectar, o app se inscreve na conta do
  WhatsApp da clínica (necessário para o robô de atendimento).
- **Botão "Conectar com Facebook"** (cadastro embutido da Meta): pronto no código, aparece
  sozinho quando as variáveis abaixo existirem.

## Avaliação: fazer o cadastro embutido nós mesmos ou usar um parceiro (BSP)?

| Caminho | Como funciona | Custo | Prós | Contras |
|---|---|---|---|---|
| **Tech Provider próprio (escolhido)** | O app do SkinClinic na Meta vira "Tech Provider"; a clínica clica em *Conectar com Facebook* | Só as tarifas da Meta por conversa (cobradas no cartão da clínica) | Sem intermediário, sem mensalidade extra, código já pronto | Precisa verificar a empresa na Meta e passar na revisão do app (algumas semanas) |
| 360dialog | Parceiro faz o cadastro embutido; o app usa a API dele | ~US$ 50/número/mês + Meta | Aprovação rápida | Mensalidade por clínica; outra API para integrar |
| Gupshup / Twilio | Idem, cobram por mensagem além da Meta | Taxa por mensagem + Meta | Suporte em português (Gupshup) | Custo por mensagem; dependência |

**Recomendação:** seguir com Tech Provider próprio. Enquanto a Meta não aprova, as clínicas
usam o assistente manual (já funciona hoje). Se a aprovação travar, dá para trocar para a
360dialog sem mexer no robô, porque o envio e o recebimento ficam em `lib/whatsapp-clinica.js`.

## Checklist do dono do SkinClinic

1. **Verificar a empresa** SkinClinic no Gerenciador de Negócios da Meta (CNPJ + documentos).
2. **Criar o app** em developers.facebook.com (tipo *Business*), adicionar o produto **WhatsApp**.
3. **Webhook do app** (WhatsApp › Configuração): URL `https://SEU-DOMINIO/api/whatsapp-webhook`,
   token de verificação = valor de `WHATSAPP_VERIFY_TOKEN`; assinar o campo **messages**.
4. **Pedir acesso avançado** às permissões `whatsapp_business_management` e
   `whatsapp_business_messaging` (App Review) e se inscrever como **Tech Provider**.
5. Em *WhatsApp › Embedded Signup*, criar uma **configuração** e copiar o *Configuration ID*.
6. Em *Configurações › Básico*, adicionar o domínio do app em "Domínios do app" e em
   *Login do Facebook › Configurações*, o domínio em "Domínios permitidos para o SDK JavaScript".
7. **Variáveis na Vercel**:

| Variável | Valor |
|---|---|
| `META_APP_ID` | ID do app |
| `META_APP_SECRET` | Chave secreta do app |
| `META_ES_CONFIG_ID` | ID da configuração do Embedded Signup |
| `WHATSAPP_VERIFY_TOKEN` | senha que você inventa (a mesma do passo 3) |
| `WHATSAPP_TOKEN_KEY` | senha longa (já existia; cifra as chaves) |

8. **Banco**: rodar `supabase/supabase-whatsapp-assistente-colar.sql`.
9. Cada clínica precisa de **forma de pagamento** na conta do WhatsApp Business (a Meta cobra
   as conversas iniciadas pela clínica; respostas dentro de 24h da mensagem da paciente são grátis).
