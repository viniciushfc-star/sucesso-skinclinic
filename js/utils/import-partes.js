/**
 * Grava uma lista grande em partes, uma de cada vez, sem travar a tela.
 * Se a internet falhar, tenta a mesma parte de novo (o banco não duplica linha já gravada).
 * Se não voltar, para e devolve as linhas que faltaram para o arquivo de correção.
 */
const espera = (ms) => new Promise((ok) => setTimeout(ok, ms));

export async function gravarEmPartes(lotes, { enviar, explicar = (r) => r.motivo, porParte = 200, tentativas = 3, pausa = 1500, aoProgresso, sinal } = {}) {
  const total = lotes.reduce((n, l) => n + l.linhas.length, 0);
  const erros = [];
  const gravadas = new Set();
  const falhouChave = new Set();
  let feitas = 0;
  let interrompida = false;
  let motivoParada = "";

  for (const { tabela, linhas } of lotes) {
    for (let i = 0; i < linhas.length; i += porParte) {
      const parte = linhas.slice(i, i + porParte);
      if (!interrompida && sinal?.parar) {
        interrompida = true;
        motivoParada = "A importação foi parada antes desta linha.";
      }
      if (interrompida) {
        for (const l of parte) erros.push({ linha: l.linha, msg: motivoParada });
        continue;
      }
      // Produto que não entrou no cadastro não recebe quantidade.
      const enviaveis = [];
      for (const l of parte) {
        if (l.chave && falhouChave.has(l.chave)) erros.push({ linha: l.linha, msg: "O produto não entrou no cadastro, então a quantidade também não." });
        else enviaveis.push(l);
      }
      let resposta = enviaveis.length ? null : [];
      let falha = null;
      for (let t = 1; !resposta && t <= tentativas; t++) {
        try {
          resposta = await enviar(tabela, enviaveis.map(({ linha, dados }) => ({ linha, dados })));
        } catch (e) {
          falha = e;
          if (t < tentativas) await espera(pausa * t);
        }
      }
      if (!resposta) {
        interrompida = true;
        motivoParada = `Não chegou a ser gravada: ${falha?.message || "a conexão caiu."}`;
        for (const l of enviaveis) erros.push({ linha: l.linha, msg: motivoParada });
        continue;
      }
      const porLinha = new Map(resposta.map((r) => [r.linha, r]));
      for (const l of enviaveis) {
        const r = porLinha.get(l.linha);
        if (r?.ok) gravadas.add(l.linha);
        else {
          erros.push({ linha: l.linha, msg: explicar(r || {}) || "Não foi possível gravar esta linha." });
          if (l.chave) falhouChave.add(l.chave);
        }
      }
      feitas += parte.length;
      aoProgresso?.({ feitas, total });
    }
  }
  // Uma linha do estoque grava em dois lugares: só conta como "entrou" se nada dela falhou.
  const comErro = new Set(erros.map((e) => e.linha));
  // A mesma linha pode falhar nos dois passos; um motivo basta.
  const unicos = [...new Map(erros.map((e) => [e.linha, e]).reverse()).values()].reverse();
  return { inseridos: [...gravadas].filter((l) => !comErro.has(l)).length, erros: unicos, interrompida };
}
