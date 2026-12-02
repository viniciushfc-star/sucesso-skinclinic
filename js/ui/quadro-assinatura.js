/**
 * Quadro de assinatura com dedo ou mouse (Pointer Events). Fundo branco para o PNG
 * ficar legível. Usado no contrato (portal) e na anamnese (clínica).
 */
export function criarQuadroAssinatura(canvas) {
  const ctx = canvas.getContext("2d");
  let desenhando = false;
  let tracos = 0;
  let ultimo = null;

  function ajustar() {
    const ratio = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const largura = canvas.clientWidth || 320;
    const altura = canvas.clientHeight || 160;
    canvas.width = Math.round(largura * ratio);
    canvas.height = Math.round(altura * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, largura, altura);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#1c1917";
    tracos = 0;
  }

  function ponto(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function inicio(e) {
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    desenhando = true;
    ultimo = ponto(e);
  }
  function mover(e) {
    if (!desenhando) return;
    e.preventDefault();
    const p = ponto(e);
    ctx.beginPath();
    ctx.moveTo(ultimo.x, ultimo.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    // Conta o comprimento desenhado, não o número de eventos: um traço rápido gera poucos eventos.
    tracos += Math.hypot(p.x - ultimo.x, p.y - ultimo.y);
    ultimo = p;
  }
  function fim() {
    desenhando = false;
    ultimo = null;
  }

  ajustar();
  // No celular a barra do navegador some ao rolar e dispara "resize" só na altura:
  // redesenhar nesse caso apagaria a assinatura.
  let larguraAtual = canvas.clientWidth;
  const aoRedimensionar = () => {
    if (canvas.clientWidth === larguraAtual) return;
    larguraAtual = canvas.clientWidth;
    ajustar();
  };
  canvas.addEventListener("pointerdown", inicio);
  canvas.addEventListener("pointermove", mover);
  canvas.addEventListener("pointerup", fim);
  canvas.addEventListener("pointercancel", fim);
  canvas.addEventListener("pointerleave", fim);
  window.addEventListener("resize", aoRedimensionar);

  return {
    limpar: ajustar,
    // Pelo menos ~60px de traço: evita assinar com um toque ou um risquinho sem querer.
    temTraco: () => tracos >= 60,
    imagem: () => canvas.toDataURL("image/png"),
    destruir: () => window.removeEventListener("resize", aoRedimensionar),
  };
}
