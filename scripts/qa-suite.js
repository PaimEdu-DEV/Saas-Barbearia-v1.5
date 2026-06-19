require("dotenv").config();

const bcrypt = require("bcryptjs");
const { getPool, sql } = require("../db");

const baseUrl = `http://localhost:${process.env.PORT || 3000}/api`;
const runId = `qa${Date.now()}`;
const slug = "garagem-barber";
const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;

const state = {
  createdEmails: [],
  createdServiceNames: [],
  createdFinanceText: `QA-${runId}`,
  adminToken: "",
  staffToken: ""
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function request(path, options = {}, expectedStatus = null) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (expectedStatus != null) {
    assert(response.status === expectedStatus, `${path} esperava ${expectedStatus}, recebeu ${response.status}: ${JSON.stringify(data)}`);
  } else if (!response.ok) {
    throw new Error(`${path} ${response.status}: ${JSON.stringify(data)}`);
  }
  return { status: response.status, data };
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

function isoDate(offsetDays) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

async function cleanup() {
  const pool = await getPool();
  const emailList = state.createdEmails.map((email) => `'${email.replace(/'/g, "''")}'`).join(",") || "''";
  const serviceList = state.createdServiceNames.map((name) => `N'${name.replace(/'/g, "''")}'`).join(",") || "N''";
  const marker = state.createdFinanceText.replace(/'/g, "''");
  await pool.request().query(`
    DELETE av FROM dbo.Avaliacoes av
    JOIN dbo.Agendamentos ag ON ag.Id = av.AgendamentoId
    LEFT JOIN dbo.Usuarios uc ON uc.Id = ag.ClienteId
    LEFT JOIN dbo.Usuarios ub ON ub.Id = ag.BarbeiroId
    WHERE uc.Email IN (${emailList}) OR ub.Email IN (${emailList}) OR ag.ServicoNome IN (${serviceList});

    DELETE ag FROM dbo.Agendamentos ag
    LEFT JOIN dbo.Usuarios uc ON uc.Id = ag.ClienteId
    LEFT JOIN dbo.Usuarios ub ON ub.Id = ag.BarbeiroId
    WHERE uc.Email IN (${emailList}) OR ub.Email IN (${emailList}) OR ag.ServicoNome IN (${serviceList});

    DELETE FROM dbo.FinanceiroMovimentacoes WHERE Descricao LIKE N'%${marker}%';
    DELETE FROM dbo.FinanceiroDespesas WHERE Descricao LIKE N'%${marker}%';
    DELETE FROM dbo.FinanceiroContas WHERE Conta LIKE N'%${marker}%';
    DELETE FROM dbo.Usuarios WHERE Email IN (${emailList});
    DELETE FROM dbo.Servicos WHERE Nome IN (${serviceList});
  `);
}

async function createClient(name, email, phone = "11988887777") {
  state.createdEmails.push(email);
  const response = await request("/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ nome: name, email, senha: "Cliente@123", whatsapp: phone, slug })
  });
  return response.data;
}

async function createStaff(name, email) {
  state.createdEmails.push(email);
  await request("/admin/equipe", {
    method: "POST",
    headers: auth(state.adminToken),
    body: JSON.stringify({ nome: name, email, senha: "Barbeiro@123", whatsapp: "11977776666", fotoUrl: "" })
  }, 201);
  const login = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, senha: "Barbeiro@123", slug })
  });
  state.staffToken = login.data.token;
  return login.data.usuario;
}

async function createService(nome, preco, duracao) {
  state.createdServiceNames.push(nome);
  await request("/admin/servicos", {
    method: "POST",
    headers: auth(state.adminToken),
    body: JSON.stringify({ nome, preco, duracao })
  }, 201);
  const services = await request("/admin/servicos", { headers: auth(state.adminToken) });
  return services.data.find((service) => service.nome === nome);
}

async function findSlots(barberId, needed = 3) {
  for (let offset = 1; offset <= 60; offset += 1) {
    const date = isoDate(offset);
    const slots = await request(`/public/horarios?slug=${slug}&data=${date}&barbeiroId=${barberId}`);
    if (slots.data.length >= needed) return { date, slots: slots.data };
  }
  throw new Error("Nao encontrei data com horarios suficientes para QA.");
}

async function book(clientToken, barber, service, date, time, expectedStatus = 201) {
  return request("/agendamentos", {
    method: "POST",
    headers: auth(clientToken),
    body: JSON.stringify({
      barbeiroId: barber.id,
      servicoId: service.id,
      servico: service.nome,
      preco: service.preco,
      duracao: service.duracao,
      data: date,
      hora: time,
      nomeCliente: "Nome que nao deve ser confiado",
      telefone: "0000000000"
    })
  }, expectedStatus);
}

async function run() {
  const report = { passed: [], fixedCoverage: [], warnings: [] };

  await cleanup().catch(() => {});

  const health = await request("/health");
  assert(health.data.ok, "Health check falhou");
  report.passed.push("API health");

  const adminLogin = await request("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: adminEmail, senha: adminPassword, slug })
  });
  state.adminToken = adminLogin.data.token;
  assert(adminLogin.data.usuario.role === "admin", "Login admin nao retornou admin");
  report.passed.push("Login admin");

  await request("/auth/login", { method: "POST", body: JSON.stringify({ email: "email-invalido", senha: "x", slug }) }, 401);
  await request("/auth/cadastro", { method: "POST", body: JSON.stringify({ nome: "Sem Email", email: "errado", senha: "123456", whatsapp: "11999999999", slug }) }, 400);
  await request("/auth/cadastro", { method: "POST", body: JSON.stringify({ nome: "Telefone Ruim", email: `${runId}-phone@local.test`, senha: "123456", whatsapp: "abc", slug }) }, 400);
  report.passed.push("Erros de login/cadastro invalidos");

  const clientAEmail = `${runId}.ana.clara@local.test`;
  const clientBEmail = `${runId}.joao-silva@local.test`;
  const clientCEmail = `${runId}.maria.acentuada@local.test`;
  const clientA = await createClient("Ana Clara QA", clientAEmail, "11988887771");
  const clientB = await createClient("Joao QA Caracteres & Acentos", clientBEmail, "11988887772");
  const clientC = await createClient("Maria QA Çãõ", clientCEmail, "11988887773");
  report.passed.push("Cadastro de varios clientes com acentos e caracteres");

  const barber = await createStaff("Rafael QA Barbeiro", `${runId}.rafael@local.test`);
  await request("/admin/financeiro?periodo=mensal", { headers: auth(state.staffToken) }, 403);
  report.passed.push("Cadastro barbeiro e bloqueio de financeiro para staff");

  const serviceNormal = await createService(`Corte QA ${runId}`, 47.5, 45);
  const serviceZero = await createService(`Cortesia QA ${runId}`, 0, 30);
  const serviceHigh = await createService(`Pacote Premium QA ${runId}`, 999999.99, 120);
  await request("/admin/servicos", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ nome: "", preco: 10, duracao: 30 }) }, 400);
  await request("/admin/servicos", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ nome: "X".repeat(121), preco: 10, duracao: 30 }) }, 400);
  await request("/admin/servicos", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ nome: `Muito caro ${runId}`, preco: 1000000, duracao: 30 }) }, 400);
  assert(serviceNormal && serviceZero && serviceHigh, "Servicos QA nao apareceram");
  report.passed.push("Servicos normal, zero, alto e invalidos");

  const publicServices = await request(`/public/servicos?slug=${slug}`);
  assert(publicServices.data.some((service) => service.nome === serviceZero.nome && service.preco === 0), "Servico valor zero quebrou listagem publica");
  const publicBarbers = await request(`/public/barbeiros?slug=${slug}`);
  assert(publicBarbers.data.some((person) => person.id === barber.id), "Barbeiro QA nao apareceu no publico");

  const { date, slots } = await findSlots(barber.id, 3);
  await book(clientA.token, barber, serviceNormal, date, slots[0], 201);
  const secondSameClient = await book(clientA.token, barber, serviceNormal, date, slots[1], 409);
  assert(!String(secondSameClient.data.erro).includes("ODBC"), "Erro de um agendamento ativo vazou driver SQL");
  await book(clientB.token, barber, serviceNormal, date, slots[1], 201);
  await book(clientB.token, barber, serviceNormal, date, slots[1], 409);
  await book(clientA.token, barber, serviceNormal, isoDate(-1), "09:00", 409);
  report.passed.push("Agendamentos, um ativo por cliente, horario ocupado e data passada");

  const adminAppointments = await request(`/admin/agendamentos?data=${date}&barbeiroId=${barber.id}`, { headers: auth(state.adminToken) });
  assert(adminAppointments.data.length >= 2, "Agenda admin nao mostrou agendamentos QA");
  const appointmentA = adminAppointments.data.find((item) => item.clienteId === clientA.usuario.id);
  const appointmentB = adminAppointments.data.find((item) => item.clienteId === clientB.usuario.id);
  assert(appointmentA.nomeCliente === clientA.usuario.nome, "Backend aceitou nome falso do browser no agendamento");
  await request(`/admin/agendamentos/${appointmentA.id}/status`, { method: "PATCH", headers: auth(state.adminToken), body: JSON.stringify({ status: "Concluido" }) });
  await request(`/admin/agendamentos/${appointmentB.id}/status`, { method: "PATCH", headers: auth(state.adminToken), body: JSON.stringify({ status: "Cancelado" }) });
  report.passed.push("Concluir e cancelar agendamento pelo admin");

  const clientAMy = await request("/me/agendamentos", { headers: auth(clientA.token) });
  assert(clientAMy.data.some((item) => item.id === appointmentA.id && item.podeAvaliar), "Servico concluido nao liberou avaliacao");
  await request("/avaliacoes", { method: "POST", headers: auth(clientA.token), body: JSON.stringify({ agendamentoId: appointmentA.id, nota: 5, comentario: "Excelente QA" }) }, 201);
  report.passed.push("Avaliacao pos-conclusao");

  const dashboard = await request("/admin/dashboard", { headers: auth(state.adminToken) });
  assert(Number(dashboard.data.faturamentoMes) >= Number(serviceNormal.preco), "Dashboard nao refletiu servico concluido");
  report.passed.push("Dashboard atualizado apos conclusao");

  await request("/admin/financeiro/movimentacoes", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ data: date, tipo: "Entrada", categoria: "Produto", descricao: `${state.createdFinanceText} entrada PIX`, valor: 320.75, status: "Confirmado", formaPagamento: "PIX" }) }, 201);
  await request("/admin/financeiro/movimentacoes", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ data: date, tipo: "Saida", categoria: "Operacional", descricao: `${state.createdFinanceText} saida caixa`, valor: 20, status: "Confirmado" }) }, 201);
  await request("/admin/financeiro/despesas", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ data: date, categoria: "Produtos", descricao: `${state.createdFinanceText} pomada`, valor: 85.4, status: "Pendente" }) }, 201);
  await request("/admin/financeiro/contas", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ conta: `${state.createdFinanceText} internet vencida`, categoria: "Internet", valor: 120, vencimento: isoDate(-2), status: "Pendente" }) }, 201);
  await request("/admin/financeiro/contas", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ conta: `${state.createdFinanceText} aluguel proximo`, categoria: "Aluguel", valor: 1500, vencimento: isoDate(2), status: "Pendente" }) }, 201);
  await request("/admin/financeiro/meta", { method: "PUT", headers: auth(state.adminToken), body: JSON.stringify({ metaMensal: 20000 }) }, 200);
  await request("/admin/financeiro/despesas", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ data: date, categoria: "Produtos", descricao: "", valor: 10 }) }, 400);
  await request("/admin/financeiro/movimentacoes", { method: "POST", headers: auth(state.adminToken), body: JSON.stringify({ data: date, tipo: "Entrada", categoria: "Produto", descricao: `${state.createdFinanceText} invalida`, valor: 0 }) }, 400);
  report.passed.push("Financeiro entradas, saidas, despesas, contas, meta e invalidos");

  const finance = await request("/admin/financeiro?periodo=mensal", { headers: auth(state.adminToken) });
  assert(finance.data.resumo.faturamentoMes >= Number(serviceNormal.preco), "Faturamento mes incorreto");
  assert(finance.data.resumo.ticketMedio >= 0, "Ticket medio invalido");
  assert(finance.data.fluxo.some((item) => item.descricao.includes(state.createdFinanceText)), "Fluxo nao trouxe movimentacoes QA");
  assert(finance.data.despesas.some((item) => item.Descricao.includes(state.createdFinanceText)), "Despesas QA nao apareceram");
  assert(finance.data.contas.some((item) => item.Conta.includes("vencida") && item.Status === "Atrasado"), "Conta vencida nao destacou Atrasado");
  assert(finance.data.barbeiros.some((item) => item.nome === barber.nome && item.receita >= Number(serviceNormal.preco)), "Faturamento por barbeiro falhou");
  assert(finance.data.servicos.some((item) => item.servico === serviceNormal.nome), "Faturamento por servico falhou");
  assert(finance.data.clientesVip.some((item) => item.nome === clientA.usuario.nome), "Clientes VIP nao incluiu cliente concluido");
  assert(finance.data.metas.metaMensal === 20000, "Meta mensal nao atualizou");
  assert(finance.data.previsao >= 0, "Previsao invalida");
  assert(Array.isArray(finance.data.alertas) && finance.data.alertas.length, "Alertas financeiros vazios");
  const accountToPay = finance.data.contas.find((item) => item.Conta.includes("aluguel proximo"));
  await request(`/admin/financeiro/contas/${accountToPay.Id}`, { method: "PATCH", headers: auth(state.adminToken), body: JSON.stringify({ status: "Pago" }) }, 200);
  report.passed.push("KPIs financeiros, contas atrasadas/proximas e marcar pago");

  const schedule = await request("/admin/horarios", { headers: auth(state.adminToken) });
  assert(schedule.data.config.abertura && Array.isArray(schedule.data.diasBloqueados), "Horarios admin quebrados");
  await request("/admin/horarios", { method: "PUT", headers: auth(state.adminToken), body: JSON.stringify({ abertura: "09:00", fechamento: "19:00", almocoInicio: "11:00", almocoFim: "12:00", cancelamentoAntecedenciaDias: 5 }) }, 400);
  report.passed.push("Horarios e validacao de cancelamento");

  await request(`/admin/servicos/${serviceZero.id}`, { method: "DELETE", headers: auth(state.adminToken) }, 204);
  await request(`/admin/equipe/${barber.id}`, { method: "DELETE", headers: auth(state.adminToken) }, 204);
  await request(`/admin/clientes/${clientC.usuario.id}`, { method: "DELETE", headers: auth(state.adminToken) }, 204);
  report.passed.push("Exclusoes soft delete de servico, barbeiro e cliente");

  const htmlChecks = [
    ["dashboard.html", "tab-financeiro"],
    ["dashboard.html", "modal-financeiro"],
    ["css/dashboard.css", "@media (max-width: 720px)"],
    ["css/dashboard.css", "dark-mode"],
    ["css/index.css", "mobile-calendar"],
    ["css/login.css", "current-account"]
  ];
  const fs = require("fs");
  for (const [file, needle] of htmlChecks) {
    assert(fs.readFileSync(file, "utf8").includes(needle), `${file} nao contem ${needle}`);
  }
  report.passed.push("Checagens estaticas de UI, responsividade, tema e modais");

  await cleanup();
  console.log(JSON.stringify(report, null, 2));
}

run().catch(async (error) => {
  console.error(error.message);
  await cleanup().catch(() => {});
  process.exit(1);
});
