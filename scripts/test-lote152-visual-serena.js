/**
 * Lote 152 — visual "Serena" (escolhido pela dona).
 * 1) Um conjunto só de ícones de linha: js/ui/icones.js, no mesmo traço do menu (.sc-ico).
 * 2) Nenhum emoji serve de ícone na interface (dashboard.html, js/views, js/ui).
 *    Ficam só os da lista de exceções: conteúdo, não ícone.
 * 3) Acabamento: cartões 14px, linha 0.10, "Próximo passo" verde-petróleo com botão branco,
 *    ícones dos cartões de Configurações soltos (40×40, cor da marca), botões com 44px.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { icone, ICONES, NOMES_ICONES } from "../js/ui/icones.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (p) => readFileSync(join(ROOT, p), "utf8");

function arquivos(dir) {
  const out = [];
  for (const nome of readdirSync(join(ROOT, dir))) {
    const p = join(dir, nome);
    if (statSync(join(ROOT, p)).isDirectory()) out.push(...arquivos(p));
    else if (/\.(js|html)$/.test(nome)) out.push(p.replace(/\\/g, "/"));
  }
  return out;
}

const ALVOS = ["dashboard.html", "index.html", "new-password.html", ...arquivos("js/views"), ...arquivos("js/ui")];
const EMOJI = /(\p{Extended_Pictographic}|[☀-➿])️?/gu;

/** Emojis que são conteúdo (não ícone da interface). Arquivo → trechos permitidos na linha. */
const EXCECOES = {
  // Nota da avaliação da paciente: estrelas são o valor (1 a 5), não um ícone.
  "js/views/avaliacoes-indicacao.views.js": ['"★".repeat('],
  // Exemplo de tom de voz que a clínica escreve para o robô mandar à paciente.
  "js/views/robo-atendimento.views.js": ['placeholder="Ex.: Mensagens curtas e carinhosas'],
};

describe("lote152 — ícones de linha", () => {
  it("icones.js devolve SVG de linha 24×24 com currentColor", () => {
    const svg = icone("camera", { tamanho: 20 });
    assert.match(svg, /^<svg class="sc-ico"/);
    assert.match(svg, /viewBox="0 0 24 24"/);
    assert.match(svg, /width="20" height="20"/);
    assert.match(svg, /fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/);
    assert.match(svg, /aria-hidden="true"/);
    assert.match(icone("lixo", { rotulo: "Apagar" }), /role="img" aria-label="Apagar"/);
    assert.ok(!EMOJI.test(Object.values(ICONES).join("")));
  });

  it("todo nome usado com icone(...) existe no módulo", () => {
    const usados = new Set();
    for (const f of ALVOS) {
      for (const m of ler(f).matchAll(/\bicone\(\s*(?:isPassword \? )?"([\w-]+)"(?: : "([\w-]+)")?/g)) {
        usados.add(m[1]);
        if (m[2]) usados.add(m[2]);
      }
    }
    assert.ok(usados.size >= 15, `poucos ícones encontrados: ${[...usados]}`);
    for (const nome of usados) assert.ok(NOMES_ICONES.includes(nome), `ícone sem desenho: ${nome}`);
  });

  it("views que usam icone() importam o módulo", () => {
    for (const f of ALVOS.filter((f) => f.endsWith(".js") && f !== "js/ui/icones.js")) {
      const src = ler(f);
      if (/\bicone\(/.test(src)) assert.match(src, /import \{ icone \} from "\.\.?\/(ui\/)?icones\.js"/, f);
    }
  });

  it("nenhum emoji serve de ícone em dashboard.html, js/views e js/ui", () => {
    const sobras = [];
    for (const f of ALVOS) {
      ler(f).split("\n").forEach((linha, i) => {
        if (!linha.match(EMOJI)) return;
        if ((EXCECOES[f] || []).some((trecho) => linha.includes(trecho))) return;
        sobras.push(`${relative(ROOT, join(ROOT, f))}:${i + 1} ${linha.trim().slice(0, 80)}`);
      });
    }
    assert.deepEqual(sobras, []);
  });

  it("Configurações: os 19 cartões usam ícone de linha", () => {
    const html = ler("dashboard.html");
    const icones = [...html.matchAll(/<span class="master-settings-icon">(<svg class="sc-ico[^]*?<\/svg>)<\/span>/g)];
    assert.equal(icones.length, 19);
    assert.ok(icones.every((m) => /stroke="currentColor"/.test(m[1])));
  });

  it("botões só com ícone têm aria-label", () => {
    const agenda = ler("js/views/agenda.views.js");
    assert.match(agenda, /title="E-mail" aria-label="Lembrete por e-mail">\$\{icone\("email"/);
    assert.match(agenda, /aria-label="Lembrete por WhatsApp">\$\{icone\("whatsapp"/);
    assert.match(agenda, /aria-label="Apagar bloqueio">\$\{icone\("x"/);
    assert.match(ler("js/views/notificacoes.views.js"), /aria-label="Excluir aviso"/);
    assert.match(ler("js/views/logs.views.js"), /aria-label="\$\{isStarred \? "Remover estrela" : "Marcar como importante"\}"/);
  });
});

describe("lote152 — acabamento Serena", () => {
  const ds = ler("js/css/design-system.css");
  const style = ler("js/css/style.css");
  const tema = ler("js/css/tema-claro.css");

  it("cores, linha 0.10, raio 14px e títulos em Plus Jakarta Sans", () => {
    assert.match(ds, /--sc-paper: #f4efe8/);
    assert.match(ds, /--sc-surface: #fffcf8/);
    assert.match(ds, /--sc-teal: #0f5c62/);
    assert.match(ds, /--sc-line: rgba\(28, 22, 18, 0\.10\)/);
    assert.match(ds, /--sc-radius: 14px/);
    assert.match(ds, /\.cockpit-title \{\s*font-family: var\(--sc-display\);\s*font-weight: 700;\s*letter-spacing: -0\.02em;/);
    assert.match(ds, /\.master-settings-card,/);
  });

  it("Próximo passo do Hoje: verde-petróleo sólido, texto branco, botão branco de 44px", () => {
    assert.match(style, /\.cockpit-reuniao\{[^}]*background:#0f5c62;[^}]*color:#fff;[^}]*border-radius:14px;/);
    assert.match(tema, /\.cockpit-reuniao \.cockpit-reuniao-acoes \.btn-primary \{ background: #fff; color: #0f5c62;[^}]*min-height: 44px;/);
  });

  it("ícones de Configurações soltos, 40×40, na cor da marca", () => {
    assert.match(style, /\.master-settings-icon\{[^}]*width:40px; height:40px;[^}]*color:var\(--sc-teal\);/);
    assert.match(style, /body\.dark \.master-settings-icon\{ color:#8fd8dc; \}/);
  });

  it("botões em pílula com 44px de toque e principal em verde-petróleo", () => {
    assert.match(tema, /min-height: 44px;\s*padding: 0\.5rem 1\.15rem;/);
    assert.match(tema, /:not\(\.dark\) \.btn-primary \{ background: var\(--sc-teal\)/);
  });

  it("avisos (toast) com contraste: cores escuras da paleta, ícone de linha", () => {
    assert.match(style, /\.toast-success\{ background:var\(--sc-ok, #2d6a4f\) \}/);
    assert.match(ler("js/ui/toast.js"), /success:icone\("check"/);
  });

  it("?v= do CSS atualizado e icones.js no cache do service worker", () => {
    assert.match(ler("dashboard.html"), /style\.css\?v=(serena-1|hoje-funcao-1|importar-1|importar-2)/);
    assert.match(ler("dashboard.html"), /tema-claro\.css\?v=serena-1/);
    assert.match(style, /@import url\('\.\/design-system\.css\?v=serena-1'\)/);
    const sw = ler("sw.js");
    assert.match(sw, /"skinclinic-v8"/);
    assert.match(sw, /"\/js\/ui\/icones\.js"/);
  });
});

describe("Lote 152 — um tom de destaque só", () => {
  it("as cores antigas de ameixa agora são o verde-petróleo", () => {
    const ds = readFileSync(join(ROOT, "js/css/design-system.css"), "utf8");
    const tc = readFileSync(join(ROOT, "js/css/tema-claro.css"), "utf8");
    assert.match(ds, /--sc-violet: #0f5c62;/);
    assert.match(tc, /--sc-ameixa: #0f5c62;/);
    assert.doesNotMatch(ds + tc, /#5c5270;/);
  });
});
