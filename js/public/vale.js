/**
 * Vale-presente (vale.html). Sem login.
 *   ?v=…    o vale: página bonita com a marca da clínica, para mandar no WhatsApp.
 *           O código só aparece depois de pago.
 *   ?org=…  compra pelo link: valor, para quem, mensagem e Pix (conta Asaas da clínica).
 *           Quando o Pix cai, o vale é emitido sozinho e esta página mostra o vale.
 */
import { getApiBase } from "../core/api-base.js";
import { t, usarIdioma } from "../i18n/index.js";
import { textoWhatsVale } from "../utils/vale-presente.js";
import { dinheiro } from "../utils/formato.js";

const app = document.getElementById("valeApp");
const qs = new URLSearchParams(window.location.search);
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Vale-presente só existe no Brasil: sempre em reais.
const brl = (v) => dinheiro(v, { moeda: "BRL" }, { idioma: "pt-BR", pais: "BR", moeda: "BRL" });
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("/") : "");

async function api(corpo) {
  const res = await fetch(`${getApiBase()}/api/vale-publico`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || t("Não foi possível concluir agora. Tente de novo."));
  return json;
}

function cartao(v) {
  const valor = v.tipo === "procedimento" ? esc(v.procedimento || t("Procedimento")) : brl(v.valor);
  const corOk = /^#[0-9a-f]{6}$/i.test(String(v.cor || ""));
  return `<div class="vp-cartao"${corOk ? ` style="--vp-cor:${v.cor}"` : ""}>
    ${v.logo_url ? `<img class="vp-logo" src="${esc(v.logo_url)}" alt="">` : ""}
    <p class="vp-clinica">${esc(v.clinica)}</p>
    <p class="vp-titulo">${esc(t("Vale-presente"))}</p>
    <p class="vp-valor">${valor}</p>
    ${v.para_nome ? `<p class="vp-para">${esc(t("Para"))} <strong>${esc(v.para_nome)}</strong>${v.de_nome ? `<br><span>${esc(t("com carinho de"))} ${esc(v.de_nome)}</span>` : ""}</p>` : ""}
    ${v.mensagem ? `<p class="vp-msg">${esc(v.mensagem)}</p>` : ""}
    ${v.codigo ? `<div class="vp-codigo">${esc(v.codigo)}</div>` : ""}
    <p class="vp-rodape">${esc(t("Válido até {data}", { data: dataBr(v.validade) }))}${v.tipo === "valor" && v.saldo < v.valor ? ` · ${esc(t("saldo"))} ${brl(v.saldo)}` : ""}</p>
  </div>`;
}

async function verVale(token) {
  let v;
  try {
    v = await api({ acao: "ver", v: token });
  } catch (err) {
    app.innerHTML = `<p class="vp-hint">${esc(err.message)}</p>`;
    return;
  }
  document.title = `${t("Vale-presente")} — ${v.clinica || ""}`;
  if (!v.pago) {
    app.innerHTML = `${cartao(v)}<p class="vp-hint">${esc(t("Aguardando a confirmação do Pix. Esta página atualiza sozinha."))}</p>`;
    setTimeout(() => verVale(token), 6000);
    return;
  }
  const aviso =
    v.situacao === "usado" ? t("Este vale já foi usado por inteiro.") : v.situacao === "vencido" ? t("Este vale passou da validade. Fale com a clínica.") : t("Mostre este código na recepção da clínica. Pode usar aos poucos: o saldo fica guardado.");
  const link = window.location.href;
  app.innerHTML = `${cartao(v)}
    <p class="vp-hint">${esc(aviso)}</p>
    <p class="vp-hint"><a class="btn-secondary" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(textoWhatsVale({ para_nome: v.para_nome, de_nome: v.de_nome, clinica: v.clinica, link }))}">${esc(t("Mandar no WhatsApp"))}</a></p>`;
}

async function loja(orgId) {
  let l;
  try {
    l = await api({ acao: "loja", org: orgId });
  } catch (err) {
    app.innerHTML = `<p class="vp-hint">${esc(err.message)}</p>`;
    return;
  }
  document.title = `${t("Vale-presente")} — ${l.clinica || ""}`;
  if (!l.ativa) {
    app.innerHTML = `${cartao({ clinica: l.clinica, logo_url: l.logo_url, tipo: "valor", valor: 0 }).replace(/<p class="vp-valor">[^<]*<\/p>/, "")}<p class="vp-hint">${esc(t("A venda de vale pelo link está desligada nesta clínica."))}</p>`;
    return;
  }
  app.innerHTML = `
    <div class="vp-cartao">${l.logo_url ? `<img class="vp-logo" src="${esc(l.logo_url)}" alt="">` : ""}<p class="vp-clinica">${esc(l.clinica)}</p><p class="vp-titulo">${esc(t("Vale-presente"))}</p><p class="vp-valor" id="vpValorShow">—</p></div>
    <form class="vp-form" id="vpForm" novalidate>
      <label>${esc(t("Valor"))} (${brl(l.valor_minimo)} – ${brl(l.valor_maximo)})<input type="number" id="vpValor" min="${esc(l.valor_minimo)}" max="${esc(l.valor_maximo)}" step="1" required></label>
      <label>${esc(t("Para quem é"))}<input type="text" id="vpPara" maxlength="80" required></label>
      <label>${esc(t("Seu nome (aparece no vale)"))}<input type="text" id="vpDe" maxlength="80"></label>
      <label>${esc(t("Mensagem (opcional)"))}<textarea id="vpMsg" maxlength="300" rows="3"></textarea></label>
      <label>${esc(t("Nome completo de quem paga"))}<input type="text" id="vpComprador" maxlength="100" required autocomplete="name"></label>
      <label>CPF<input type="text" id="vpCpf" inputmode="numeric" maxlength="14" required></label>
      <label>${esc(t("E-mail (opcional)"))}<input type="email" id="vpEmail" maxlength="120" autocomplete="email"></label>
      <p class="vp-hint">${esc(t("Vale por {n} dias. O CPF é pedido pelo banco para gerar o Pix.", { n: l.validade_dias }))}</p>
      <p class="vp-erro" id="vpErro" aria-live="polite"></p>
      <button type="submit" class="btn-primary">${esc(t("Gerar Pix"))}</button>
    </form>`;
  const valorEl = document.getElementById("vpValor");
  valorEl.addEventListener("input", () => {
    document.getElementById("vpValorShow").textContent = Number(valorEl.value) > 0 ? brl(valorEl.value) : "—";
  });
  document.getElementById("vpForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const erro = document.getElementById("vpErro");
    erro.textContent = "";
    const btn = e.target.querySelector("button[type=submit]");
    btn.disabled = true;
    try {
      const r = await api({
        acao: "comprar",
        org: orgId,
        vale: { valor: valorEl.value, para_nome: document.getElementById("vpPara").value, de_nome: document.getElementById("vpDe").value, mensagem: document.getElementById("vpMsg").value },
        comprador: { nome: document.getElementById("vpComprador").value, cpf: document.getElementById("vpCpf").value, email: document.getElementById("vpEmail").value },
      });
      mostrarPix(r);
    } catch (err) {
      erro.textContent = err.message;
      btn.disabled = false;
    }
  });
}

function mostrarPix(r) {
  const c = r.cobranca || {};
  const linkVale = `${window.location.origin}${window.location.pathname}?v=${encodeURIComponent(r.token)}`;
  app.innerHTML = `<div class="vp-form vp-pix">
    <h2>${esc(t("Pague {valor} por Pix", { valor: brl(r.valor) }))}</h2>
    ${c.qr_base64 ? `<img src="data:image/png;base64,${esc(c.qr_base64)}" alt="${esc(t("QR Code do Pix"))}">` : ""}
    <label>${esc(t("Pix copia e cola"))}<textarea readonly id="vpCopia">${esc(c.copia_e_cola || "")}</textarea></label>
    <button type="button" class="btn-secondary" id="vpCopiar">${esc(t("Copiar código"))}</button>
    ${r.teste ? `<p class="vp-hint">${esc(t("Modo de teste: este Pix não recebe dinheiro de verdade."))}</p>` : ""}
    <p class="vp-hint">${esc(t("Quando o pagamento cair, o vale aparece aqui. Guarde este link:"))}<br><a href="${esc(linkVale)}">${esc(linkVale)}</a></p>
  </div>`;
  document.getElementById("vpCopiar").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(c.copia_e_cola || "");
    } catch (_) {
      document.getElementById("vpCopia").select();
    }
  });
  const esperar = async () => {
    try {
      const v = await api({ acao: "ver", v: r.token });
      if (v.pago) {
        history.replaceState(null, "", linkVale);
        return verVale(r.token);
      }
    } catch (_) {}
    setTimeout(esperar, 6000);
  };
  setTimeout(esperar, 6000);
}

usarIdioma("pt-BR");
if (qs.get("v")) verVale(qs.get("v"));
else if (qs.get("org")) loja(qs.get("org"));
else app.innerHTML = `<p class="vp-hint">${esc(t("Link inválido."))}</p>`;
