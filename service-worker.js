const CACHE_NAME = "barbearia-digital-v7";
const APP_SHELL = [
  "./",
  "./index.html",
  "./login.html",
  "./meus-agendamentos.html",
  "./dashboard.html",
  "./manifest.json",
  "./css/global.css",
  "./css/index.css",
  "./css/login.css",
  "./css/agendamentos.css",
  "./css/dashboard.css",
  "./js/api.js",
  "./js/auth.js",
  "./js/app.js",
  "./js/agendamento.js",
  "./js/admin.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || event.request.url.includes("/api/")) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
