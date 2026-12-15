import { icone } from "./icones.js";
import { userFacingError, mensagemDeErro } from "../core/errors.js";

let container;

function createContainer(){

 if(container) return;

 container = document.createElement("div");
 container.id = "toast-container";
 document.body.append(container);
}

export function toast(
 msg,
 type="info",
 time=3000
){

 createContainer();

 const t = document.createElement("div");
 t.className = `toast toast-${type}`;

 const icons = {
  success:icone("check", { tamanho: 18 }),
  error:icone("alerta", { tamanho: 18 }),
  info:icone("info", { tamanho: 18 })
 };

 const visivel = userFacingError(msg, String(msg ?? ""));

 t.innerHTML = `
  <span class="toast-icon">
   ${icons[type] || icons.info}
  </span>
  <span></span>
 `;
 t.lastElementChild.textContent = visivel;

 container.append(t);

 setTimeout(()=>{
  t.classList.add("show");
 },50);

 setTimeout(()=>{
  t.classList.remove("show");
  setTimeout(()=>t.remove(),300);
 }, time);
}

/**
 * Mostra um erro em português simples (o que aconteceu e o que fazer), nunca o texto técnico cru.
 * `contexto` é a frase usada quando o erro não diz nada útil (ex.: "Não foi possível salvar.").
 */
export function toastErro(err, contexto, type = "info", time = 3000) {
 toast(mensagemDeErro(err, contexto), type, time);
}
