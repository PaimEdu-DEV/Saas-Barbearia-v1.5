require("dotenv").config();

const baseUrl = `http://localhost:${process.env.PORT || 3000}/api`;

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${response.status} ${data.erro || "Erro"}`);
  return data;
}

async function run() {
  const health = await request("/health");
  const login = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({
      email: process.env.ADMIN_EMAIL,
      senha: process.env.ADMIN_PASSWORD,
      slug: "garagem-barber"
    })
  });
  const headers = { Authorization: `Bearer ${login.token}` };
  const dashboard = await request("/admin/dashboard", { headers });
  const services = await request("/public/servicos?slug=garagem-barber");
  const barbers = await request("/public/barbeiros?slug=garagem-barber");

  console.log(JSON.stringify({
    ok: health.ok,
    banco: health.banco,
    perfil: login.usuario.role,
    servicos: services.length,
    barbeiros: barbers.length,
    clientes: dashboard.totalClientes
  }, null, 2));
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
