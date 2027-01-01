/** Cadastro criado pelos testes do sistema (scripts/e2e-golden-flow.js): fica fora das listas e das cópias. */
export function isCadastroTesteE2e(name) {
  return /^E2E-GF-/i.test(String(name || "").trim());
}
