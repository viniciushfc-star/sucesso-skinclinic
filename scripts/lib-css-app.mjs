/**
 * CSS do app inteiro para os testes que procuram uma regra: style.css (comum)
 * mais js/css/telas/*.css (o que é só de uma tela, carregado ao abrir a tela — lote 151).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export function lerCssDoApp(root) {
  const pasta = join(root, "js/css/telas");
  const telas = readdirSync(pasta).filter((f) => f.endsWith(".css")).sort();
  return [join(root, "js/css/style.css"), ...telas.map((f) => join(pasta, f))]
    .map((p) => readFileSync(p, "utf8"))
    .join("\n");
}
