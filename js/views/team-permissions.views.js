/**
 * Equipe → ⋮ → Permissões: o administrador escolhe o que uma pessoa vê ou faz
 * além (ou aquém) da função dela. Ex.: profissional que virou líder ganha "Ver equipe".
 * Grava só as diferenças em organization_user_permissions; o banco só aceita
 * gravação de quem é administrador ou gestor.
 */
import { invalidatePermissionCache } from "../core/permissions.js";
import { getUserPermissionOverrides, saveUserPermissionOverride, deleteUserPermissionOverrides } from "../services/permissions.service.js";
import { inviteRoleLabel } from "../core/permissions.map.js";
import { audit } from "../services/audit.service.js";
import { openModal, closeModal } from "../ui/modal.js";
import { toast, toastErro } from "../ui/toast.js";
import { permissoesPorGrupo, permissoesDaFuncao, permissoesEfetivas, mudancasDePermissao } from "../utils/permissoes-pessoa.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * @param {{ userId: string, nome: string, papel: string }} pessoa
 */
export async function abrirPermissoesDaPessoa({ userId, nome, papel }) {
  const excecoes = await getUserPermissionOverrides(userId);
  const daFuncao = permissoesDaFuncao(papel);
  const efetivas = permissoesEfetivas(papel, excecoes);
  const funcao = inviteRoleLabel(papel);

  const grupos = permissoesPorGrupo().map((g) => `
    <fieldset class="perm-pessoa-grupo">
      <legend>${esc(g.titulo)}</legend>
      ${g.itens.map((p) => {
        const tem = efetivas.has(p.key);
        const padrao = daFuncao.has(p.key);
        const selo = tem === padrao ? "" : tem ? ' <span class="perm-pessoa-selo perm-pessoa-selo--extra">a mais</span>' : ' <span class="perm-pessoa-selo perm-pessoa-selo--tirada">tirada</span>';
        return `<label class="perm-pessoa-item"><input type="checkbox" name="permPessoa" value="${esc(p.key)}"${tem ? " checked" : ""}> ${esc(p.label)}${selo}</label>`;
      }).join("")}
    </fieldset>`).join("");

  openModal(
    `Permissões de ${nome || "membro"}`,
    `<p class="perm-pessoa-hint">Função: <strong>${esc(funcao)}</strong>. O que vem marcado é o que a pessoa tem hoje. Marque o que deve ganhar a mais ou desmarque o que deve perder. Vale só para esta pessoa; a função das outras não muda.</p>
     ${grupos}
     <p class="perm-pessoa-hint">Para voltar ao padrão da função, deixe igual ao que a função dá. Fica registrado na Auditoria.</p>`,
    async () => {
      const marcadas = [...document.querySelectorAll("input[name=permPessoa]:checked")].map((i) => i.value);
      const { gravar, apagar } = mudancasDePermissao(papel, marcadas, excecoes);
      if (!gravar.length && !apagar.length) {
        closeModal();
        return;
      }
      try {
        for (const g of gravar) await saveUserPermissionOverride({ userId, ...g });
        await deleteUserPermissionOverrides(userId, apagar);
        invalidatePermissionCache();
        await audit({
          action: "team.permissions.update",
          tableName: "organization_user_permissions",
          recordId: userId,
          permissionUsed: "team:permissions",
          metadata: { papel, gravadas: gravar, voltaram_ao_padrao: apagar },
        }).catch(() => {});
        closeModal();
        toast(`Permissões de ${nome || "membro"} atualizadas. A mudança vale quando a pessoa recarregar o app.`);
      } catch (err) {
        toastErro(err, "Não foi possível salvar as permissões.");
      }
    },
    null,
    { submitLabel: "Salvar permissões" }
  );
}
