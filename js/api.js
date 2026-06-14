export const API_URL = localStorage.getItem("barbearia_api_url") || "http://localhost:3000/api";
export const BARBEARIA_SLUG = localStorage.getItem("barbearia_slug") || "garagem-barber";

const SESSION_KEYS = {
  client: {
    token: "barbearia_cliente_token",
    user: "barbearia_cliente_usuario"
  },
  staff: {
    token: "barbearia_staff_token",
    user: "barbearia_staff_usuario"
  }
};

export function currentSessionScope() {
  return window.location.pathname.toLowerCase().endsWith("/dashboard.html") ? "staff" : "client";
}

function sessionKeys(scope = currentSessionScope()) {
  const normalizedScope = typeof scope === "string" ? scope : currentSessionScope();
  return SESSION_KEYS[normalizedScope] || SESSION_KEYS.client;
}

function getToken(scope) {
  return localStorage.getItem(sessionKeys(scope).token);
}

export async function api(path, options = {}, scope = currentSessionScope()) {
  const headers = { ...(options.headers || {}) };
  const token = getToken(scope);
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, { ...options, headers });
  } catch {
    throw new Error("API indisponivel. Execute npm start em outro terminal.");
  }

  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : null;
  if (!response.ok) throw new Error(data?.erro || "Nao foi possivel concluir a operacao.");
  return data;
}

export function saveSession(data) {
  const scope = data.usuario.role === "cliente" ? "client" : "staff";
  const keys = sessionKeys(scope);
  localStorage.setItem(keys.token, data.token);
  localStorage.setItem(keys.user, JSON.stringify(data.usuario));
}

export function clearSession(scope = currentSessionScope()) {
  const keys = sessionKeys(scope);
  localStorage.removeItem(keys.token);
  localStorage.removeItem(keys.user);
}

export function cachedUser(scope = currentSessionScope()) {
  try {
    return JSON.parse(localStorage.getItem(sessionKeys(scope).user));
  } catch {
    return null;
  }
}

export function hasSession(scope = currentSessionScope()) {
  return Boolean(getToken(scope));
}

const legacyToken = localStorage.getItem("barbearia_token");
const legacyUserRaw = localStorage.getItem("barbearia_usuario");
if (legacyToken && legacyUserRaw) {
  try {
    const legacyUser = JSON.parse(legacyUserRaw);
    const keys = sessionKeys(legacyUser.role === "cliente" ? "client" : "staff");
    if (!localStorage.getItem(keys.token)) {
      localStorage.setItem(keys.token, legacyToken);
      localStorage.setItem(keys.user, legacyUserRaw);
    }
  } catch {
    // Sessao antiga invalida; apenas descarte as chaves compartilhadas.
  }
}
localStorage.removeItem("barbearia_token");
localStorage.removeItem("barbearia_usuario");

if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js").catch((error) => console.warn("PWA indisponivel:", error));
  });
}
