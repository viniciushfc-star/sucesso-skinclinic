/**
 * Empresa → Idioma, país e moeda.
 * A clínica escolhe o idioma das telas, o país (liga ou desliga Pix, nota fiscal,
 * CPF…), a moeda e o fuso. Cada pessoa pode ainda escolher o próprio idioma.
 */
import { toast } from "../ui/toast.js";
import {
  IDIOMAS,
  MOEDA_DO_PAIS,
  MOEDAS,
  NOMES_IDIOMAS,
  PAISES,
  getIdiomaUsuario,
  getRegiao,
  t,
} from "../i18n/index.js";
import { carregarRegiaoClinica, salvarIdiomaUsuario, salvarRegiaoClinica } from "../services/regiao-clinica.service.js";
import { dinheiro, data } from "../utils/formato.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const FUSOS = [
  "America/Sao_Paulo", "America/Manaus", "America/Mexico_City", "America/Bogota", "America/Lima",
  "America/Santiago", "America/Argentina/Buenos_Aires", "America/Montevideo", "America/New_York",
  "America/Chicago", "America/Los_Angeles", "Europe/Lisbon", "Europe/Madrid", "Europe/London",
];

const opcoes = (lista, atual) =>
  lista.map(([v, rotulo]) => `<option value="${esc(v)}"${v === atual ? " selected" : ""}>${esc(rotulo)}</option>`).join("");

export async function montarRegiao(el) {
  if (!el) return;
  await carregarRegiaoClinica().catch(() => null);
  const r = getRegiao();
  const meu = getIdiomaUsuario() || "";
  el.innerHTML = `
    <p class="view-hint">${esc(t("O idioma das telas, a moeda dos valores e o formato das datas. Pix, nota fiscal, CPF e WhatsApp da Meta só aparecem quando o país é Brasil."))}</p>
    <div class="empresa-field">
      <label for="regiaoIdioma">${esc(t("Idioma da clínica"))}</label>
      <select id="regiaoIdioma">${opcoes(IDIOMAS.map((i) => [i, NOMES_IDIOMAS[i]]), r.idioma)}</select>
    </div>
    <div class="empresa-field">
      <label for="regiaoPais">${esc(t("País"))}</label>
      <select id="regiaoPais">${opcoes(PAISES.map(([c, n]) => [c, t(n)]), r.pais)}</select>
    </div>
    <div class="empresa-field">
      <label for="regiaoMoeda">${esc(t("Moeda"))}</label>
      <select id="regiaoMoeda">${opcoes(MOEDAS.map((m) => [m, m]), r.moeda)}</select>
    </div>
    <div class="empresa-field">
      <label for="regiaoFuso">${esc(t("Fuso horário"))}</label>
      <select id="regiaoFuso">
        <option value="">${esc(t("O do aparelho (como sempre foi)"))}</option>
        ${opcoes(FUSOS.map((f) => [f, f.replace(/_/g, " ")]), r.fuso || "")}
      </select>
    </div>
    <p class="view-hint" id="regiaoExemplo"></p>
    <button type="button" class="btn-primary" id="regiaoSalvar">${esc(t("Salvar idioma e moeda"))}</button>
    <div class="empresa-field" style="margin-top:1rem">
      <label for="regiaoMeuIdioma">${esc(t("Meu idioma (só para mim)"))}</label>
      <select id="regiaoMeuIdioma">
        <option value="">${esc(t("Igual ao da clínica"))}</option>
        ${opcoes(IDIOMAS.map((i) => [i, NOMES_IDIOMAS[i]]), meu)}
      </select>
    </div>`;

  const $ = (id) => el.querySelector("#" + id);
  const valores = () => ({
    idioma: $("regiaoIdioma").value,
    pais: $("regiaoPais").value,
    moeda: $("regiaoMoeda").value,
    fuso: $("regiaoFuso").value || null,
  });
  const exemplo = () => {
    const v = valores();
    const reg = { ...v, fuso: v.fuso };
    $("regiaoExemplo").textContent = `${t("Exemplo")}: ${dinheiro(1234.5, {}, reg)} · ${data(new Date(), undefined, reg)}`;
  };
  // Trocar o país sugere a moeda dele (dá para mudar depois).
  $("regiaoPais").addEventListener("change", () => {
    const m = MOEDA_DO_PAIS[$("regiaoPais").value];
    if (m && MOEDAS.includes(m)) $("regiaoMoeda").value = m;
    exemplo();
  });
  ["regiaoIdioma", "regiaoMoeda", "regiaoFuso"].forEach((id) => $(id).addEventListener("change", exemplo));
  exemplo();

  $("regiaoSalvar").addEventListener("click", async () => {
    const btn = $("regiaoSalvar");
    btn.disabled = true;
    try {
      const antes = getRegiao();
      const novo = await salvarRegiaoClinica(valores());
      toast(t("Idioma e moeda salvos."), "success");
      // A tela inteira muda de idioma/país: recarrega para tudo sair certo.
      if (novo.idioma !== antes.idioma || novo.pais !== antes.pais) setTimeout(() => location.reload(), 600);
    } catch (err) {
      toast(err?.message || t("Não foi possível salvar."), "error");
    } finally {
      btn.disabled = false;
    }
  });

  $("regiaoMeuIdioma").addEventListener("change", async () => {
    try {
      await salvarIdiomaUsuario($("regiaoMeuIdioma").value || null);
      setTimeout(() => location.reload(), 300);
    } catch (err) {
      toast(err?.message || t("Não foi possível salvar."), "error");
    }
  });
}
