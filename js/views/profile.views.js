import { supabase } from "../core/supabase.js"
import { toast, toastErro } from "../ui/toast.js"
import { redirect } from "../core/base-path.js"

export async function loadProfile() {

  const { data:{ user }} =
    await supabase.auth.getUser()

  if (!user) {
    redirect("/index.html");
    return;
  }

  const { data } =
    await supabase
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .single()

  if (data)
    profileName.value = data.nome
}

export async function updateProfile() {

  const nome = profileName.value

  const { data:{ user }} =
    await supabase.auth.getUser()

  const { error } =
    await supabase
      .from("profiles")
      .update({ nome })
      .eq("id", user.id)

  if(error){
    toastErro(error)
  }else{
    toast("Perfil atualizado!")
  }
}
