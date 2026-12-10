# Ligar o Pix e a nota fiscal (Asaas) — checklist

O código está pronto. Cada clínica usa a **própria conta Asaas**: o dinheiro do Pix cai
direto nela e a nota sai no CNPJ dela. O SkinClinic nunca segura dinheiro de clínica.

## A. O que só você (dono do SkinClinic) pode fazer

1. **Conta Asaas do SkinClinic** (conta-mãe) em asaas.com, com o CNPJ do SkinClinic.
   - Peça ao comercial do Asaas a **liberação de subcontas (white label)** e negocie
     a taxa do Pix por volume. Sem isso, as clínicas ainda podem colar a chave da
     conta delas (caminho 2 abaixo).
2. **Primeiro teste no Sandbox**: crie conta em sandbox.asaas.com e gere a chave de API.
3. **Variáveis na Vercel** (Settings › Environment Variables):

| Variável | Valor | Para quê |
|---|---|---|
| `PAGAMENTO_PROVEDOR` | `asaas` | liga o Pix pelo Asaas |
| `NFSE_PROVEDOR` | `asaas` | liga a nota fiscal pelo Asaas |
| `ASAAS_AMBIENTE` | `sandbox` (teste) ou `producao` | qual Asaas usar |
| `ASAAS_API_KEY` | chave da conta-mãe | só para criar subcontas das clínicas |
| `ASAAS_WEBHOOK_TOKEN` | uma senha longa que você inventa (32+ letras) | o Asaas manda junto em cada aviso; o app confere |
| `ASAAS_WEBHOOK_EMAIL` | seu e-mail (opcional) | o Asaas avisa se o aviso falhar |
| `SEGREDOS_KEY` | outra senha longa (32+ letras) | cifra a chave Asaas de cada clínica no banco |
| `BASE_URL` | `https://skinclinic-one.vercel.app` (ou seu domínio) | endereço do aviso de pagamento |

4. **Banco**: rode `supabase/supabase-asaas-colar.sql` no SQL Editor do Supabase
   (precisa já ter rodado `supabase-cobranca-pix-colar.sql` e `supabase-nota-fiscal-colar.sql`).
5. **Redeploy** na Vercel depois de mudar as variáveis.
6. **Teste ponta a ponta no Sandbox**: conectar a chave Sandbox em Configurações › Empresa ›
   Recebimentos → gerar um Pix de R$ 5 para uma paciente com CPF → no painel do Sandbox,
   marcar a cobrança como recebida → conferir que caiu no Financeiro sozinho.
7. Depois trocar `ASAAS_AMBIENTE=producao` e a `ASAAS_API_KEY` pela de produção.

## B. O que cada clínica faz (pela tela)

Configurações › Empresa › **Recebimentos: Pix e nota fiscal**

- **Caminho 1 — criar pela SkinClinic** (aparece só com `ASAAS_API_KEY`): preenche
  CNPJ, endereço e faturamento; o Asaas manda e-mail pedindo documentos; libera após aprovação.
- **Caminho 2 — já tem Asaas**: cola a chave de API (Asaas › Integrações › Chave de API).

Para a **nota fiscal**, a clínica ainda precisa, no painel do Asaas, em
*Notas Fiscais › Configurações*: inscrição municipal, regime, e (na maioria das cidades)
enviar o **certificado digital A1** ou a senha da prefeitura. No SkinClinic, em Empresa,
preencher inscrição municipal, código do serviço e alíquota do ISS (já existia).

## C. Regras que o app segue

- Pix pelo Asaas exige **paciente escolhida com CPF** (o Asaas pede CPF de quem paga).
- Pix pago → aviso do Asaas → baixa automática no Financeiro, uma vez só.
- Cobrança feita fora do app (direto no Asaas) é ignorada sem travar a fila de avisos.
- Nota: emite já (não fica agendada); o resultado chega pelo aviso do Asaas e, como
  segurança, o robô diário confere as notas que ficaram "processando".
- Cartão/maquininha continua desligado.

## Custos de referência (confirme no Asaas)

Pix recebido e nota fiscal têm tarifa por operação no Asaas; subcontas herdam a tarifa
negociada pela conta-mãe. Se for repassar, deixe claro no plano da clínica.
