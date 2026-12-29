import { getActiveOrg } from "../core/org.js";
import { listarMinhasClinicas, trocarDeClinica } from "../core/clinicas.js";
import { htmlListaClinicas } from "../ui/clinicas.js";
import { toast } from "../ui/toast.js";
import { userFacingError } from "../core/errors.js";

export async function init() {
  const box = document.getElementById("orgList");
  if (!box) return;
  try {
    const clinicas = await listarMinhasClinicas();
    box.innerHTML = htmlListaClinicas(clinicas, getActiveOrg());
    box.querySelectorAll("[data-clinica-id]").forEach((b) => {
      b.disabled = false; // aqui a atual também abre: a pessoa ainda não está dentro do app
      b.onclick = () =>
        trocarDeClinica(b.dataset.clinicaId).catch((err) =>
          toast(userFacingError(err, "Não foi possível abrir esta clínica. Tente de novo."), "error")
        );
    });
  } catch (err) {
    toast(userFacingError(err, "Não foi possível abrir esta clínica. Tente de novo."), "error");
  }
}
