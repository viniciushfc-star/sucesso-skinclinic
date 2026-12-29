/**
 * Lê todas as linhas de uma consulta. O banco devolve no máximo 1000 por vez;
 * sem isto, uma clínica com muitos dados via contas pela metade, sem aviso.
 * montar(de, ate) devolve a consulta já com .range(de, ate) e uma ordem fixa.
 */
export async function lerTodas(montar, porVez = 1000) {
  const tudo = [];
  for (let de = 0; ; de += porVez) {
    const { data, error } = await montar(de, de + porVez - 1);
    if (error) return { data: null, error };
    tudo.push(...(data || []));
    if (!data || data.length < porVez) return { data: tudo, error: null };
  }
}
