import { api, BARBEARIA_SLUG, cachedUser, clearSession, currentSessionScope, hasSession, saveSession } from "./api.js";

export async function cadastrarUsuario(nome, email, senha, whatsapp) {
  const data = await api("/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ nome, email, senha, whatsapp, slug: BARBEARIA_SLUG })
  });
  saveSession(data);
  return data.usuario;
}

export async function loginUsuario(email, senha) {
  const data = await api("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, senha, slug: BARBEARIA_SLUG })
  });
  saveSession(data);
  return data.usuario;
}

export function logoutUsuario(scope = currentSessionScope()) {
  clearSession(scope);
  window.location.href = "login.html";
}

export async function getUsuarioAtual(scope = currentSessionScope()) {
  if (!hasSession(scope)) return null;
  try {
    const user = await api("/auth/me", {}, scope);
    const userKey = scope === "staff" ? "barbearia_staff_usuario" : "barbearia_cliente_usuario";
    localStorage.setItem(userKey, JSON.stringify(user));
    return user;
  } catch {
    clearSession(scope);
    return null;
  }
}

export function getUsuarioCache(scope = currentSessionScope()) {
  return cachedUser(scope);
}
