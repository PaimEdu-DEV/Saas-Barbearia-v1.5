require("dotenv").config();

const path = require("path");
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { sql, getPool } = require("./db");

const app = express();
const port = Number(process.env.PORT || 3000);
const jwtSecret = process.env.JWT_SECRET || "altere-em-producao";

app.use(cors({ origin: true }));
app.use(express.json({ limit: "3mb" }));
app.use(express.static(__dirname));

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

function isValidPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

function validMoney(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 && number <= 999999.99;
}

function positiveMoney(value) {
  return validMoney(value) && Number(value) > 0;
}

function toDateString(value) {
  if (!value) return null;
  return new Date(value).toISOString().slice(0, 10);
}

function toTimeString(value) {
  if (!value) return null;
  return new Date(value).toISOString().slice(11, 16);
}

function userDto(row) {
  return {
    id: row.Id,
    barbeariaId: row.BarbeariaId,
    nome: row.Nome,
    email: row.Email,
    whatsapp: row.Telefone,
    role: row.Perfil,
    bloqueado: Boolean(row.Bloqueado),
    observacoes: row.Observacoes || "",
    fotoUrl: row.FotoUrl || "",
    barbeariaNome: row.BarbeariaNome
  };
}

function appointmentDto(row) {
  return {
    id: row.Id,
    clienteId: row.ClienteId,
    barbeiroId: row.BarbeiroId,
    barbeiroNome: row.BarbeiroNome,
    servicoId: row.ServicoId,
    servico: row.ServicoNome,
    nomeCliente: row.NomeCliente,
    telefone: row.TelefoneCliente,
    preco: Number(row.Preco),
    duracao: row.DuracaoMinutos,
    data: toDateString(row.Data),
    hora: toTimeString(row.Hora),
    status: row.Status,
    avaliado: Boolean(row.Avaliado),
    podeAvaliar: Boolean(row.PodeAvaliar),
    barbeariaNome: row.BarbeariaNome || "",
    canceladoPelaBarbearia: Boolean(row.CanceladoPelaBarbearia),
    observacoes: row.Observacoes || ""
  };
}

function signUser(row) {
  return jwt.sign(
    { id: row.Id, barbeariaId: row.BarbeariaId, role: row.Perfil },
    jwtSecret,
    { expiresIn: "12h" }
  );
}

function auth(requiredRoles = []) {
  return (req, res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!token) return res.status(401).json({ erro: "Faca login para continuar." });

    try {
      req.user = jwt.verify(token, jwtSecret);
      if (requiredRoles.length && !requiredRoles.includes(req.user.role)) {
        return res.status(403).json({ erro: "Voce nao tem permissao para esta acao." });
      }
      next();
    } catch {
      return res.status(401).json({ erro: "Sessao expirada ou invalida." });
    }
  };
}

async function ensureFinancialSchema(pool) {
  await pool.request().batch(`
    IF OBJECT_ID('dbo.FinanceiroMovimentacoes', 'U') IS NULL
    CREATE TABLE dbo.FinanceiroMovimentacoes (
      Id INT IDENTITY PRIMARY KEY,
      BarbeariaId INT NOT NULL,
      Data DATE NOT NULL,
      Tipo NVARCHAR(20) NOT NULL,
      Categoria NVARCHAR(80) NOT NULL,
      Descricao NVARCHAR(250) NOT NULL,
      Valor DECIMAL(10,2) NOT NULL,
      Status NVARCHAR(20) NOT NULL DEFAULT 'Confirmado',
      FormaPagamento NVARCHAR(30) NULL,
      CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
      CONSTRAINT FK_FinanceiroMovimentacoes_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id),
      CONSTRAINT CK_FinanceiroMovimentacoes_Tipo CHECK (Tipo IN ('Entrada','Saida'))
    );

    IF OBJECT_ID('dbo.FinanceiroDespesas', 'U') IS NULL
    CREATE TABLE dbo.FinanceiroDespesas (
      Id INT IDENTITY PRIMARY KEY,
      BarbeariaId INT NOT NULL,
      Descricao NVARCHAR(250) NOT NULL,
      Categoria NVARCHAR(80) NOT NULL,
      Data DATE NOT NULL,
      Valor DECIMAL(10,2) NOT NULL,
      Status NVARCHAR(20) NOT NULL DEFAULT 'Pendente',
      CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
      CONSTRAINT FK_FinanceiroDespesas_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id)
    );

    IF OBJECT_ID('dbo.FinanceiroContas', 'U') IS NULL
    CREATE TABLE dbo.FinanceiroContas (
      Id INT IDENTITY PRIMARY KEY,
      BarbeariaId INT NOT NULL,
      Conta NVARCHAR(250) NOT NULL,
      Categoria NVARCHAR(80) NOT NULL,
      Valor DECIMAL(10,2) NOT NULL,
      Vencimento DATE NOT NULL,
      Status NVARCHAR(20) NOT NULL DEFAULT 'Pendente',
      CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
      CONSTRAINT FK_FinanceiroContas_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id)
    );

    IF OBJECT_ID('dbo.FinanceiroMetas', 'U') IS NULL
    CREATE TABLE dbo.FinanceiroMetas (
      BarbeariaId INT PRIMARY KEY,
      MetaMensal DECIMAL(10,2) NOT NULL DEFAULT 10000,
      CONSTRAINT FK_FinanceiroMetas_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id)
    );
  `);
}

function dateKey(date) {
  return date.toLocaleDateString("en-CA");
}

function startOfWeek(date) {
  const copy = new Date(date);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

app.get("/api/health", asyncRoute(async (_req, res) => {
  const pool = await getPool();
  const result = await pool.request().query("SELECT DB_NAME() AS banco, @@SERVERNAME AS servidor");
  res.json({ ok: true, ...result.recordset[0] });
}));

app.get("/api/public/config", asyncRoute(async (req, res) => {
  const slug = String(req.query.slug || "garagem-barber");
  const pool = await getPool();
  const result = await pool.request()
    .input("slug", sql.NVarChar, slug)
    .query(`
      SELECT b.Id, b.Slug, b.Nome, b.NomeExibicao, b.CorPrimaria, b.Telefone,
             CONVERT(VARCHAR(5), h.Abertura, 108) AS Abertura,
             CONVERT(VARCHAR(5), h.Fechamento, 108) AS Fechamento,
             CONVERT(VARCHAR(5), h.AlmocoInicio, 108) AS AlmocoInicio,
             CONVERT(VARCHAR(5), h.AlmocoFim, 108) AS AlmocoFim,
             h.IntervaloMinutos,
             h.CancelamentoAntecedenciaDias
      FROM dbo.Barbearias b
      JOIN dbo.ConfiguracoesHorario h ON h.BarbeariaId = b.Id
      WHERE b.Slug = @slug AND b.Ativa = 1
    `);
  if (!result.recordset[0]) return res.status(404).json({ erro: "Barbearia nao encontrada." });
  res.json(result.recordset[0]);
}));

app.get("/api/public/servicos", asyncRoute(async (req, res) => {
  const slug = String(req.query.slug || "garagem-barber");
  const pool = await getPool();
  const result = await pool.request().input("slug", sql.NVarChar, slug).query(`
    SELECT s.Id AS id, s.Nome AS nome, s.Preco AS preco, s.DuracaoMinutos AS duracao, s.Ordem AS ordem
    FROM dbo.Servicos s
    JOIN dbo.Barbearias b ON b.Id = s.BarbeariaId
    WHERE b.Slug = @slug AND b.Ativa = 1 AND s.Ativo = 1
    ORDER BY s.Ordem, s.Nome
  `);
  res.json(result.recordset.map((row) => ({ ...row, preco: Number(row.preco) })));
}));

app.get("/api/public/barbeiros", asyncRoute(async (req, res) => {
  const slug = String(req.query.slug || "garagem-barber");
  const pool = await getPool();
  const result = await pool.request().input("slug", sql.NVarChar, slug).query(`
    SELECT u.Id AS id, u.Nome AS nome, u.FotoUrl AS fotoUrl,
           CAST(AVG(CAST(a.Nota AS DECIMAL(4,2))) AS DECIMAL(4,2)) AS media,
           COUNT(a.Id) AS totalAvaliacoes
    FROM dbo.Usuarios u
    JOIN dbo.Barbearias b ON b.Id = u.BarbeariaId
    LEFT JOIN dbo.Avaliacoes a ON a.BarbeiroId = u.Id
    WHERE b.Slug = @slug AND u.Perfil IN ('barbeiro', 'admin') AND u.Ativo = 1
    GROUP BY u.Id, u.Nome, u.FotoUrl
    ORDER BY u.Nome
  `);
  res.json(result.recordset.map((row) => ({
    ...row,
    media: row.media == null ? null : Number(row.media),
    totalAvaliacoes: Number(row.totalAvaliacoes)
  })));
}));

app.get("/api/public/dias-disponiveis", asyncRoute(async (req, res) => {
  const slug = String(req.query.slug || "garagem-barber");
  const barbeiroId = Number(req.query.barbeiroId);
  if (!barbeiroId) return res.status(400).json({ erro: "Barbeiro e obrigatorio." });

  const inicio = new Date();
  inicio.setHours(12, 0, 0, 0);
  const fim = new Date(inicio);
  fim.setMonth(fim.getMonth() + 3);
  const inicioString = inicio.toLocaleDateString("en-CA");
  const fimString = fim.toLocaleDateString("en-CA");

  const pool = await getPool();
  const result = await pool.request()
    .input("slug", sql.NVarChar, slug)
    .input("barbeiroId", sql.Int, barbeiroId)
    .input("inicio", sql.Date, inicioString)
    .input("fim", sql.Date, fimString)
    .query(`
      SELECT b.Id AS BarbeariaId,
             CONVERT(VARCHAR(5), h.Abertura, 108) AS Abertura,
             CONVERT(VARCHAR(5), h.Fechamento, 108) AS Fechamento,
             CONVERT(VARCHAR(5), h.AlmocoInicio, 108) AS AlmocoInicio,
             CONVERT(VARCHAR(5), h.AlmocoFim, 108) AS AlmocoFim,
             h.IntervaloMinutos
      FROM dbo.Barbearias b
      JOIN dbo.ConfiguracoesHorario h ON h.BarbeariaId = b.Id
      JOIN dbo.Usuarios u ON u.BarbeariaId = b.Id AND u.Id = @barbeiroId
        AND u.Perfil IN ('admin','barbeiro') AND u.Ativo = 1
      WHERE b.Slug = @slug AND b.Ativa = 1;

      SELECT CONVERT(VARCHAR(10), d.Data, 23) AS Data
      FROM dbo.DiasBloqueados d
      JOIN dbo.Barbearias b ON b.Id = d.BarbeariaId
      WHERE b.Slug = @slug AND d.Data BETWEEN @inicio AND @fim;

      SELECT ds.DiaSemana
      FROM dbo.DiasSemanaBloqueados ds
      JOIN dbo.Barbearias b ON b.Id = ds.BarbeariaId
      WHERE b.Slug = @slug;

      SELECT CONVERT(VARCHAR(10), a.Data, 23) AS Data, COUNT(*) AS Quantidade
      FROM dbo.Agendamentos a
      JOIN dbo.Barbearias b ON b.Id = a.BarbeariaId
      WHERE b.Slug = @slug AND a.BarbeiroId = @barbeiroId
        AND a.Data BETWEEN @inicio AND @fim
        AND a.Status IN ('Confirmado', 'Concluido')
        AND (a.Data > @inicio OR a.Hora > CONVERT(TIME(0), GETDATE()))
      GROUP BY a.Data;
    `);

  const config = result.recordsets[0][0];
  if (!config) return res.json([]);

  const minutes = (time) => {
    const [hour, minute] = time.split(":").map(Number);
    return hour * 60 + minute;
  };
  const opening = minutes(config.Abertura);
  const closing = minutes(config.Fechamento);
  const lunchStart = config.AlmocoInicio ? minutes(config.AlmocoInicio) : null;
  const lunchEnd = config.AlmocoFim ? minutes(config.AlmocoFim) : null;
  const blockedDates = new Set(result.recordsets[1].map((row) => row.Data));
  const blockedWeekdays = new Set(result.recordsets[2].map((row) => Number(row.DiaSemana)));
  const occupiedByDate = new Map(result.recordsets[3].map((row) => [row.Data, Number(row.Quantidade)]));
  const calendarDates = [];
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();

  for (const current = new Date(inicio); current <= fim; current.setDate(current.getDate() + 1)) {
    const date = current.toLocaleDateString("en-CA");
    const blocked = blockedDates.has(date) || blockedWeekdays.has(current.getDay());
    let slotsPerDay = 0;
    for (let slot = opening; slot < closing; slot += config.IntervaloMinutos) {
      if (lunchStart != null && slot >= lunchStart && slot < lunchEnd) continue;
      if (date === inicioString && slot <= nowMinutes) continue;
      slotsPerDay += 1;
    }
    const availableSlots = blocked ? 0 : Math.max(0, slotsPerDay - (occupiedByDate.get(date) || 0));
    calendarDates.push({
      data: date,
      horariosDisponiveis: availableSlots,
      status: blocked ? "bloqueado" : availableSlots > 0 ? "disponivel" : "lotado"
    });
  }

  res.json(calendarDates);
}));

app.get("/api/public/horarios", asyncRoute(async (req, res) => {
  const slug = String(req.query.slug || "garagem-barber");
  const data = String(req.query.data || "");
  const barbeiroId = Number(req.query.barbeiroId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !barbeiroId) {
    return res.status(400).json({ erro: "Data e barbeiro sao obrigatorios." });
  }

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const selecionada = new Date(`${data}T00:00:00`);
  if (selecionada < hoje) return res.json([]);

  const pool = await getPool();
  const result = await pool.request()
    .input("slug", sql.NVarChar, slug)
    .input("data", sql.Date, data)
    .input("barbeiroId", sql.Int, barbeiroId)
    .query(`
      SELECT b.Id AS BarbeariaId,
             CONVERT(VARCHAR(5), h.Abertura, 108) AS Abertura,
             CONVERT(VARCHAR(5), h.Fechamento, 108) AS Fechamento,
             CONVERT(VARCHAR(5), h.AlmocoInicio, 108) AS AlmocoInicio,
             CONVERT(VARCHAR(5), h.AlmocoFim, 108) AS AlmocoFim,
             h.IntervaloMinutos,
             CASE WHEN d.Id IS NULL AND ds.Id IS NULL THEN 0 ELSE 1 END AS DiaBloqueado
      FROM dbo.Barbearias b
      JOIN dbo.ConfiguracoesHorario h ON h.BarbeariaId = b.Id
      JOIN dbo.Usuarios u ON u.BarbeariaId = b.Id AND u.Id = @barbeiroId AND u.Ativo = 1
      LEFT JOIN dbo.DiasBloqueados d ON d.BarbeariaId = b.Id AND d.Data = @data
      LEFT JOIN dbo.DiasSemanaBloqueados ds ON ds.BarbeariaId = b.Id
        AND ds.DiaSemana = ((DATEDIFF(DAY, '19000107', @data) % 7) + 7) % 7
      WHERE b.Slug = @slug AND b.Ativa = 1
    `);
  const config = result.recordset[0];
  if (!config || config.DiaBloqueado) return res.json([]);

  const occupied = await pool.request()
    .input("barbeariaId", sql.Int, config.BarbeariaId)
    .input("barbeiroId", sql.Int, barbeiroId)
    .input("data", sql.Date, data)
    .query(`
      SELECT CONVERT(VARCHAR(5), Hora, 108) AS Hora
      FROM dbo.Agendamentos
      WHERE BarbeariaId = @barbeariaId AND BarbeiroId = @barbeiroId
        AND Data = @data AND Status IN ('Confirmado', 'Concluido')
    `);
  const occupiedSet = new Set(occupied.recordset.map((row) => row.Hora));

  const minutes = (time) => {
    const [hour, minute] = time.split(":").map(Number);
    return hour * 60 + minute;
  };
  const format = (value) => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
  const opening = minutes(config.Abertura);
  const closing = minutes(config.Fechamento);
  const lunchStart = config.AlmocoInicio ? minutes(config.AlmocoInicio) : null;
  const lunchEnd = config.AlmocoFim ? minutes(config.AlmocoFim) : null;
  const todayString = new Date().toLocaleDateString("en-CA");
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
  const slots = [];

  for (let current = opening; current < closing; current += config.IntervaloMinutos) {
    const time = format(current);
    if (lunchStart != null && current >= lunchStart && current < lunchEnd) continue;
    if (data === todayString && current <= nowMinutes) continue;
    if (!occupiedSet.has(time)) slots.push(time);
  }
  res.json(slots);
}));

app.post("/api/auth/cadastro", asyncRoute(async (req, res) => {
  const { nome, email, senha, whatsapp, slug = "garagem-barber" } = req.body;
  if (!String(nome || "").trim() || String(nome).trim().length > 150 || !isValidEmail(email)
      || !isValidPhone(whatsapp) || !senha || senha.length < 6) {
    return res.status(400).json({ erro: "Preencha os dados e use uma senha com pelo menos 6 caracteres." });
  }
  const pool = await getPool();
  const passwordHash = await bcrypt.hash(senha, 12);
  try {
    const result = await pool.request()
      .input("slug", sql.NVarChar, slug)
      .input("nome", sql.NVarChar, nome.trim())
      .input("email", sql.NVarChar, normalizeEmail(email))
      .input("telefone", sql.NVarChar, whatsapp.trim())
      .input("senhaHash", sql.NVarChar, passwordHash)
      .query(`
        INSERT INTO dbo.Usuarios (BarbeariaId, Nome, Email, Telefone, SenhaHash, Perfil)
        OUTPUT INSERTED.*
        SELECT Id, @nome, @email, @telefone, @senhaHash, 'cliente'
        FROM dbo.Barbearias WHERE Slug = @slug AND Ativa = 1
      `);
    const user = result.recordset[0];
    if (!user) return res.status(404).json({ erro: "Barbearia nao encontrada." });
    res.status(201).json({ token: signUser(user), usuario: userDto(user) });
  } catch (error) {
    if ([2601, 2627].includes(error.number)) return res.status(409).json({ erro: "Este e-mail ja esta cadastrado." });
    throw error;
  }
}));

app.post("/api/auth/login", asyncRoute(async (req, res) => {
  const { email, senha, slug = "garagem-barber" } = req.body;
  const pool = await getPool();
  const result = await pool.request()
    .input("slug", sql.NVarChar, slug)
    .input("email", sql.NVarChar, normalizeEmail(email))
    .query(`
      SELECT u.*, b.NomeExibicao AS BarbeariaNome
      FROM dbo.Usuarios u
      JOIN dbo.Barbearias b ON b.Id = u.BarbeariaId
      WHERE b.Slug = @slug AND u.Email = @email AND u.Ativo = 1
    `);
  const user = result.recordset[0];
  if (!user || !(await bcrypt.compare(String(senha || ""), user.SenhaHash))) {
    return res.status(401).json({ erro: "E-mail ou senha incorretos." });
  }
  res.json({ token: signUser(user), usuario: userDto(user) });
}));

app.get("/api/auth/me", auth(), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request()
    .input("id", sql.Int, req.user.id)
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .query(`
      SELECT u.*, b.NomeExibicao AS BarbeariaNome
      FROM dbo.Usuarios u JOIN dbo.Barbearias b ON b.Id = u.BarbeariaId
      WHERE u.Id = @id AND u.BarbeariaId = @barbeariaId AND u.Ativo = 1
    `);
  if (!result.recordset[0]) return res.status(404).json({ erro: "Usuario nao encontrado." });
  res.json(userDto(result.recordset[0]));
}));

app.post("/api/agendamentos", auth(), asyncRoute(async (req, res) => {
  const { barbeiroId, servicoId, data, hora, nomeCliente, telefone, preco, servico, duracao = 60 } = req.body;
  if (!barbeiroId || !data || !hora || !servico || preco == null || (req.user.role !== "cliente" && !nomeCliente)) {
    return res.status(400).json({ erro: "Dados do agendamento incompletos." });
  }

  const pool = await getPool();
  const current = await pool.request()
    .input("id", sql.Int, req.user.id)
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .query("SELECT Bloqueado, Perfil, Nome, Telefone FROM dbo.Usuarios WHERE Id=@id AND BarbeariaId=@barbeariaId");
  const user = current.recordset[0];
  if (!user || user.Bloqueado) return res.status(403).json({ erro: "Cliente bloqueado para novos agendamentos." });
  const isClientBooking = req.user.role === "cliente";
  const bookingClientId = isClientBooking ? req.user.id : null;
  const bookingName = isClientBooking ? user.Nome : nomeCliente;
  const bookingPhone = isClientBooking ? user.Telefone : (telefone || "");

  try {
    const result = await pool.request()
      .input("barbeariaId", sql.Int, req.user.barbeariaId)
      .input("clienteId", sql.Int, bookingClientId)
      .input("barbeiroId", sql.Int, Number(barbeiroId))
      .input("servicoId", sql.Int, servicoId ? Number(servicoId) : null)
      .input("nomeCliente", sql.NVarChar, bookingName)
      .input("telefone", sql.NVarChar, bookingPhone || "")
      .input("servico", sql.NVarChar, servico)
      .input("preco", sql.Decimal(10, 2), Number(preco))
      .input("data", sql.Date, data)
      .input("hora", sql.Time, hora)
      .input("duracao", sql.Int, Number(duracao))
      .query(`
        IF @data < CONVERT(date, GETDATE())
          THROW 50002, 'Nao e permitido agendar em uma data passada.', 1;

        IF @data = CONVERT(date, GETDATE()) AND @hora <= CONVERT(time(0), GETDATE())
          THROW 50007, 'Este horario ja passou.', 1;

        IF NOT EXISTS (
          SELECT 1 FROM dbo.Usuarios
          WHERE Id=@barbeiroId AND BarbeariaId=@barbeariaId
            AND Perfil IN ('admin','barbeiro') AND Ativo=1
        )
          THROW 50003, 'Barbeiro invalido para esta barbearia.', 1;

        IF @servicoId IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM dbo.Servicos
          WHERE Id=@servicoId AND BarbeariaId=@barbeariaId AND Ativo=1
        )
          THROW 50004, 'Servico invalido para esta barbearia.', 1;

        IF @clienteId IS NOT NULL AND EXISTS (
          SELECT 1 FROM dbo.Agendamentos WITH (UPDLOCK, HOLDLOCK)
          WHERE BarbeariaId=@barbeariaId AND ClienteId=@clienteId
            AND Status='Confirmado'
            AND (Data > CONVERT(date, GETDATE())
              OR (Data = CONVERT(date, GETDATE()) AND Hora > CONVERT(time(0), GETDATE())))
        )
          THROW 50009, 'Voce ja possui um agendamento ativo. Cancele ou conclua antes de marcar outro.', 1;

        IF EXISTS (SELECT 1 FROM dbo.DiasBloqueados WHERE BarbeariaId=@barbeariaId AND Data=@data)
          THROW 50001, 'Dia bloqueado para agendamentos.', 1;

        IF EXISTS (
          SELECT 1 FROM dbo.DiasSemanaBloqueados
          WHERE BarbeariaId=@barbeariaId
            AND DiaSemana=((DATEDIFF(DAY, '19000107', @data) % 7) + 7) % 7
        )
          THROW 50006, 'Este dia da semana nao aceita agendamentos.', 1;

        DECLARE @abertura TIME(0), @fechamento TIME(0), @almocoInicio TIME(0),
                @almocoFim TIME(0), @intervalo INT;
        SELECT @abertura=Abertura, @fechamento=Fechamento, @almocoInicio=AlmocoInicio,
               @almocoFim=AlmocoFim, @intervalo=IntervaloMinutos
        FROM dbo.ConfiguracoesHorario WHERE BarbeariaId=@barbeariaId;

        IF @hora < @abertura OR @hora >= @fechamento
           OR (@almocoInicio IS NOT NULL AND @hora >= @almocoInicio AND @hora < @almocoFim)
           OR DATEDIFF(MINUTE, @abertura, @hora) % @intervalo <> 0
          THROW 50005, 'Horario fora da grade de atendimento.', 1;

        INSERT INTO dbo.Agendamentos
          (BarbeariaId, ClienteId, BarbeiroId, ServicoId, NomeCliente, TelefoneCliente,
           ServicoNome, Preco, Data, Hora, DuracaoMinutos)
        OUTPUT INSERTED.Id
        VALUES
          (@barbeariaId, @clienteId, @barbeiroId, @servicoId, @nomeCliente, @telefone,
           @servico, @preco, @data, @hora, @duracao);
      `);
    res.status(201).json({ id: result.recordset[0].Id, mensagem: "Agendamento confirmado." });
  } catch (error) {
    if ([2601, 2627].includes(error.number)) {
      return res.status(409).json({ erro: "Este horario acabou de ser ocupado. Escolha outro." });
    }
    const knownBookingErrors = new Map([
      [50001, "Dia bloqueado para agendamentos."],
      [50002, "Nao e permitido agendar em uma data passada."],
      [50003, "Barbeiro invalido para esta barbearia."],
      [50004, "Servico invalido para esta barbearia."],
      [50005, "Horario fora da grade de atendimento."],
      [50006, "Este dia da semana nao aceita agendamentos."],
      [50007, "Este horario ja passou."],
      [50009, "Voce ja possui um agendamento ativo. Cancele ou conclua antes de marcar outro."]
    ]);
    if (knownBookingErrors.has(error.number)) {
      return res.status(409).json({ erro: knownBookingErrors.get(error.number) });
    }
    for (const message of knownBookingErrors.values()) {
      if (String(error.message || "").includes(message)) {
        return res.status(409).json({ erro: message });
      }
    }
    throw error;
  }
}));

app.get("/api/me/agendamentos", auth(), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("clienteId", sql.Int, req.user.id)
    .query(`
      SELECT a.*, u.Nome AS BarbeiroNome, b.NomeExibicao AS BarbeariaNome,
             CASE WHEN a.Observacoes LIKE N'%Cancelado por ' + b.NomeExibicao + N'%' THEN 1 ELSE 0 END AS CanceladoPelaBarbearia
           , CASE
               WHEN a.Avaliado = 0
                AND (
                  a.Status = 'Concluido'
                  OR (
                    a.Status = 'Confirmado'
                    AND DATEADD(MINUTE, DATEDIFF(MINUTE, 0, a.Hora) + a.DuracaoMinutos, CAST(a.Data AS DATETIME2)) <= GETDATE()
                  )
                )
               THEN 1 ELSE 0
             END AS PodeAvaliar
      FROM dbo.Agendamentos a
      JOIN dbo.Usuarios u ON u.Id = a.BarbeiroId
      JOIN dbo.Barbearias b ON b.Id = a.BarbeariaId
      WHERE a.BarbeariaId = @barbeariaId AND a.ClienteId = @clienteId
      ORDER BY
        CASE WHEN a.Status = 'Confirmado' THEN 0 ELSE 1 END,
        CASE WHEN a.Status = 'Confirmado' THEN a.Data END ASC,
        CASE WHEN a.Status = 'Confirmado' THEN a.Hora END ASC,
        a.Data DESC,
        a.Hora DESC
    `);
  res.json(result.recordset.map(appointmentDto));
}));

app.patch("/api/me/agendamentos/:id/cancelar", auth(["cliente"]), asyncRoute(async (req, res) => {
  const motivo = String(req.body?.motivo || "").trim().slice(0, 400);
  const pool = await getPool();
  const result = await pool.request()
    .input("id", sql.Int, Number(req.params.id))
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("clienteId", sql.Int, req.user.id)
    .input("motivo", sql.NVarChar, motivo)
    .query(`
      DECLARE @dias INT = 1;
      SELECT @dias = ISNULL(CancelamentoAntecedenciaDias, 1)
      FROM dbo.ConfiguracoesHorario
      WHERE BarbeariaId = @barbeariaId;

      UPDATE dbo.Agendamentos
      SET Status='Cancelado',
          Observacoes = CASE
            WHEN @motivo = '' THEN Observacoes
            WHEN Observacoes IS NULL OR Observacoes = '' THEN CONCAT('Cancelamento pelo cliente: ', @motivo)
            ELSE CONCAT(Observacoes, CHAR(10), 'Cancelamento pelo cliente: ', @motivo)
          END,
          AtualizadoEm=SYSUTCDATETIME()
      WHERE Id=@id AND BarbeariaId=@barbeariaId AND ClienteId=@clienteId
        AND Status='Confirmado'
        AND DATEADD(MINUTE, DATEDIFF(MINUTE, 0, Hora), CAST(Data AS DATETIME2)) >= DATEADD(DAY, @dias, GETDATE());
      SELECT @@ROWCOUNT AS afetados, @dias AS diasAntecedencia;
    `);
  if (!result.recordset[0].afetados) {
    return res.status(409).json({ erro: `Este agendamento so pode ser cancelado com pelo menos ${result.recordset[0].diasAntecedencia} dia(s) de antecedencia.` });
  }
  res.json({ mensagem: "Agendamento cancelado." });
}));

app.post("/api/avaliacoes", auth(["cliente"]), asyncRoute(async (req, res) => {
  const { agendamentoId, nota, comentario } = req.body;
  if (!agendamentoId || !Number.isInteger(Number(nota)) || nota < 1 || nota > 5) {
    return res.status(400).json({ erro: "Escolha uma nota de 1 a 5." });
  }
  const pool = await getPool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const appointment = await new sql.Request(transaction)
      .input("id", sql.Int, Number(agendamentoId))
      .input("clienteId", sql.Int, req.user.id)
      .input("barbeariaId", sql.Int, req.user.barbeariaId)
      .query(`
        SELECT * FROM dbo.Agendamentos
        WHERE Id=@id AND ClienteId=@clienteId AND BarbeariaId=@barbeariaId
          AND Avaliado=0
          AND (
            Status = 'Concluido'
            OR (
              Status = 'Confirmado'
              AND DATEADD(MINUTE, DATEDIFF(MINUTE, 0, Hora) + DuracaoMinutos, CAST(Data AS DATETIME2)) <= GETDATE()
            )
          )
      `);
    const row = appointment.recordset[0];
    if (!row) {
      await transaction.rollback();
      return res.status(409).json({ erro: "Atendimento nao disponivel para avaliacao." });
    }
    await new sql.Request(transaction)
      .input("barbeariaId", sql.Int, req.user.barbeariaId)
      .input("agendamentoId", sql.Int, row.Id)
      .input("clienteId", sql.Int, req.user.id)
      .input("barbeiroId", sql.Int, row.BarbeiroId)
      .input("nota", sql.TinyInt, Number(nota))
      .input("comentario", sql.NVarChar, comentario || "")
      .query(`
        INSERT INTO dbo.Avaliacoes
          (BarbeariaId, AgendamentoId, ClienteId, BarbeiroId, Nota, Comentario)
        VALUES (@barbeariaId, @agendamentoId, @clienteId, @barbeiroId, @nota, @comentario);
        UPDATE dbo.Agendamentos SET Avaliado=1, Status='Concluido', AtualizadoEm=SYSUTCDATETIME() WHERE Id=@agendamentoId;
      `);
    await transaction.commit();
    res.status(201).json({ mensagem: "Avaliacao enviada." });
  } catch (error) {
    await transaction.rollback();
    throw error;
  }
}));

app.get("/api/admin/dashboard", auth(["admin", "barbeiro"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const stats = await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .query(`
      SELECT
        SUM(CASE WHEN Data=CONVERT(date, GETDATE()) AND Status <> 'Cancelado' THEN 1 ELSE 0 END) AS AgendamentosHoje,
        SUM(CASE WHEN Data=CONVERT(date, GETDATE()) AND Status='Concluido' THEN Preco ELSE 0 END) AS FaturamentoHoje,
        SUM(CASE WHEN YEAR(Data)=YEAR(GETDATE()) AND MONTH(Data)=MONTH(GETDATE()) AND Status='Concluido' THEN Preco ELSE 0 END) AS FaturamentoMes
      FROM dbo.Agendamentos WHERE BarbeariaId=@barbeariaId;

      SELECT COUNT(*) AS TotalClientes FROM dbo.Usuarios
      WHERE BarbeariaId=@barbeariaId AND Perfil='cliente' AND Ativo=1;

      SELECT a.*, u.Nome AS BarbeiroNome
      FROM dbo.Agendamentos a JOIN dbo.Usuarios u ON u.Id=a.BarbeiroId
      WHERE a.BarbeariaId=@barbeariaId AND a.Data=CONVERT(date, GETDATE()) AND a.Status <> 'Cancelado'
      ORDER BY a.Hora;
    `);
  res.json({
    agendamentosHoje: Number(stats.recordsets[0][0].AgendamentosHoje || 0),
    faturamentoHoje: Number(stats.recordsets[0][0].FaturamentoHoje || 0),
    faturamentoMes: Number(stats.recordsets[0][0].FaturamentoMes || 0),
    totalClientes: Number(stats.recordsets[1][0].TotalClientes || 0),
    proximos: stats.recordsets[2].map(appointmentDto)
  });
}));

app.get("/api/admin/agendamentos", auth(["admin", "barbeiro"]), asyncRoute(async (req, res) => {
  const data = String(req.query.data || new Date().toISOString().slice(0, 10));
  const barbeiroId = Number(req.query.barbeiroId || 0);
  const pool = await getPool();
  const request = pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("data", sql.Date, data)
    .input("barbeiroId", sql.Int, barbeiroId);
  const result = await request.query(`
    SELECT a.*, u.Nome AS BarbeiroNome
    FROM dbo.Agendamentos a JOIN dbo.Usuarios u ON u.Id=a.BarbeiroId
    WHERE a.BarbeariaId=@barbeariaId AND a.Data=@data
      AND (@barbeiroId=0 OR a.BarbeiroId=@barbeiroId)
    ORDER BY a.Hora
  `);
  res.json(result.recordset.map(appointmentDto));
}));

app.patch("/api/admin/agendamentos/:id/status", auth(["admin", "barbeiro"]), asyncRoute(async (req, res) => {
  const allowed = ["Confirmado", "Concluido", "Cancelado", "Faltou"];
  if (!allowed.includes(req.body.status)) return res.status(400).json({ erro: "Status invalido." });
  const pool = await getPool();
  const result = await pool.request()
    .input("id", sql.Int, Number(req.params.id))
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("usuarioId", sql.Int, req.user.id)
    .input("isAdmin", sql.Bit, req.user.role === "admin")
    .input("status", sql.NVarChar, req.body.status)
    .query(`
      DECLARE @NomeBarbearia NVARCHAR(150);
      SELECT @NomeBarbearia = NomeExibicao FROM dbo.Barbearias WHERE Id=@barbeariaId;

      UPDATE dbo.Agendamentos
      SET Status=@status,
          Observacoes = CASE
            WHEN @status <> 'Cancelado' THEN Observacoes
            WHEN Observacoes IS NULL OR Observacoes = '' THEN CONCAT('Cancelado por ', @NomeBarbearia)
            WHEN Observacoes NOT LIKE N'%Cancelado por ' + @NomeBarbearia + N'%' THEN CONCAT(Observacoes, CHAR(10), 'Cancelado por ', @NomeBarbearia)
            ELSE Observacoes
          END,
          AtualizadoEm=SYSUTCDATETIME()
      WHERE Id=@id AND BarbeariaId=@barbeariaId
        AND (@isAdmin = 1 OR BarbeiroId = @usuarioId);
      SELECT @@ROWCOUNT AS afetados;
    `);
  if (!result.recordset[0].afetados) return res.status(404).json({ erro: "Agendamento nao encontrado ou fora da sua agenda." });
  res.json({ mensagem: "Status atualizado." });
}));

app.get("/api/admin/financeiro", auth(["admin"]), asyncRoute(async (req, res) => {
  const periodo = ["diario", "semanal", "mensal"].includes(req.query.periodo) ? req.query.periodo : "mensal";
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const amanha = new Date(hoje);
  amanha.setDate(amanha.getDate() + 1);
  const ontem = new Date(hoje);
  ontem.setDate(ontem.getDate() - 1);
  const semanaInicio = startOfWeek(hoje);
  const semanaFim = new Date(semanaInicio);
  semanaFim.setDate(semanaFim.getDate() + 7);
  const semanaAnteriorInicio = new Date(semanaInicio);
  semanaAnteriorInicio.setDate(semanaAnteriorInicio.getDate() - 7);
  const mesInicio = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const mesFim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 1);
  const mesAnteriorInicio = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
  const diasNoMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
  const periodoInicio = periodo === "diario" ? hoje : periodo === "semanal" ? semanaInicio : mesInicio;
  const periodoFim = periodo === "diario" ? amanha : periodo === "semanal" ? semanaFim : mesFim;

  const pool = await getPool();
  await ensureFinancialSchema(pool);

  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .query(`
      IF NOT EXISTS (SELECT 1 FROM dbo.FinanceiroMetas WHERE BarbeariaId=@barbeariaId)
        INSERT INTO dbo.FinanceiroMetas (BarbeariaId, MetaMensal) VALUES (@barbeariaId, 10000);
    `);

  const result = await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("hoje", sql.Date, dateKey(hoje))
    .input("amanha", sql.Date, dateKey(amanha))
    .input("ontem", sql.Date, dateKey(ontem))
    .input("semanaInicio", sql.Date, dateKey(semanaInicio))
    .input("semanaFim", sql.Date, dateKey(semanaFim))
    .input("semanaAnteriorInicio", sql.Date, dateKey(semanaAnteriorInicio))
    .input("mesInicio", sql.Date, dateKey(mesInicio))
    .input("mesFim", sql.Date, dateKey(mesFim))
    .input("mesAnteriorInicio", sql.Date, dateKey(mesAnteriorInicio))
    .input("periodoInicio", sql.Date, dateKey(periodoInicio))
    .input("periodoFim", sql.Date, dateKey(periodoFim))
    .query(`
      SELECT
        SUM(CASE WHEN Data >= @hoje AND Data < @amanha AND Status='Concluido' THEN Preco ELSE 0 END) AS Hoje,
        SUM(CASE WHEN Data >= @ontem AND Data < @hoje AND Status='Concluido' THEN Preco ELSE 0 END) AS Ontem,
        SUM(CASE WHEN Data >= @semanaInicio AND Data < @semanaFim AND Status='Concluido' THEN Preco ELSE 0 END) AS Semana,
        SUM(CASE WHEN Data >= @semanaAnteriorInicio AND Data < @semanaInicio AND Status='Concluido' THEN Preco ELSE 0 END) AS SemanaAnterior,
        SUM(CASE WHEN Data >= @mesInicio AND Data < @mesFim AND Status='Concluido' THEN Preco ELSE 0 END) AS Mes,
        SUM(CASE WHEN Data >= @mesAnteriorInicio AND Data < @mesInicio AND Status='Concluido' THEN Preco ELSE 0 END) AS MesAnterior,
        SUM(CASE WHEN Data >= @periodoInicio AND Data < @periodoFim AND Status='Concluido' THEN Preco ELSE 0 END) AS Periodo,
        COUNT(CASE WHEN Data >= @periodoInicio AND Data < @periodoFim AND Status='Concluido' THEN 1 END) AS AtendimentosPeriodo
      FROM dbo.Agendamentos WHERE BarbeariaId=@barbeariaId;

      SELECT SUM(CASE WHEN Tipo='Entrada' THEN Valor ELSE -Valor END) AS SaldoManual
      FROM dbo.FinanceiroMovimentacoes WHERE BarbeariaId=@barbeariaId AND Status <> 'Cancelado';

      SELECT SUM(Valor) AS DespesasMes
      FROM dbo.FinanceiroDespesas WHERE BarbeariaId=@barbeariaId AND Data >= @mesInicio AND Data < @mesFim AND Status <> 'Cancelado';

      SELECT MetaMensal FROM dbo.FinanceiroMetas WHERE BarbeariaId=@barbeariaId;

      SELECT TOP 120 Data, Tipo, Categoria, Descricao, Valor, Status, FormaPagamento
      FROM (
        SELECT Data, 'Entrada' AS Tipo, 'Servico' AS Categoria, ServicoNome AS Descricao, Preco AS Valor, Status, 'PIX' AS FormaPagamento
        FROM dbo.Agendamentos
        WHERE BarbeariaId=@barbeariaId AND Status='Concluido'
        UNION ALL
        SELECT Data, Tipo, Categoria, Descricao, Valor, Status, ISNULL(FormaPagamento, '') AS FormaPagamento
        FROM dbo.FinanceiroMovimentacoes
        WHERE BarbeariaId=@barbeariaId
        UNION ALL
        SELECT Data, 'Saida' AS Tipo, Categoria, Descricao, Valor, Status, '' AS FormaPagamento
        FROM dbo.FinanceiroDespesas
        WHERE BarbeariaId=@barbeariaId
      ) f
      ORDER BY Data DESC;

      SELECT TOP 80 Descricao, Categoria, CONVERT(VARCHAR(10), Data, 23) AS Data, Valor, Status
      FROM dbo.FinanceiroDespesas WHERE BarbeariaId=@barbeariaId ORDER BY Data DESC;

      SELECT TOP 80 Id, Conta, Categoria, Valor, CONVERT(VARCHAR(10), Vencimento, 23) AS Vencimento,
             CASE WHEN Status <> 'Pago' AND Vencimento < CONVERT(date, GETDATE()) THEN 'Atrasado' ELSE Status END AS Status
      FROM dbo.FinanceiroContas WHERE BarbeariaId=@barbeariaId ORDER BY Vencimento;

      SELECT COALESCE(FormaPagamento, 'PIX') AS FormaPagamento, SUM(Valor) AS Valor, COUNT(*) AS Quantidade
      FROM (
        SELECT 'PIX' AS FormaPagamento, Preco AS Valor
        FROM dbo.Agendamentos WHERE BarbeariaId=@barbeariaId AND Status='Concluido' AND Data >= @periodoInicio AND Data < @periodoFim
        UNION ALL
        SELECT FormaPagamento, Valor FROM dbo.FinanceiroMovimentacoes
        WHERE BarbeariaId=@barbeariaId AND Tipo='Entrada' AND Status <> 'Cancelado' AND Data >= @periodoInicio AND Data < @periodoFim
      ) p
      GROUP BY COALESCE(FormaPagamento, 'PIX');

      SELECT u.Nome AS Nome, COUNT(a.Id) AS ServicosRealizados, SUM(a.Preco) AS ReceitaGerada, AVG(a.Preco) AS TicketMedio
      FROM dbo.Agendamentos a JOIN dbo.Usuarios u ON u.Id=a.BarbeiroId
      WHERE a.BarbeariaId=@barbeariaId AND a.Status='Concluido' AND a.Data >= @periodoInicio AND a.Data < @periodoFim
      GROUP BY u.Nome ORDER BY ReceitaGerada DESC;

      SELECT ServicoNome AS Servico, COUNT(*) AS QuantidadeVendida, SUM(Preco) AS ReceitaGerada
      FROM dbo.Agendamentos
      WHERE BarbeariaId=@barbeariaId AND Status='Concluido' AND Data >= @periodoInicio AND Data < @periodoFim
      GROUP BY ServicoNome ORDER BY ReceitaGerada DESC;

      SELECT TOP 20 u.Nome, SUM(a.Preco) AS TotalGasto, COUNT(a.Id) AS QuantidadeVisitas, MAX(a.Data) AS UltimaVisita
      FROM dbo.Agendamentos a JOIN dbo.Usuarios u ON u.Id=a.ClienteId
      WHERE a.BarbeariaId=@barbeariaId AND a.Status='Concluido' AND a.ClienteId IS NOT NULL
      GROUP BY u.Nome ORDER BY TotalGasto DESC;

      SELECT CONVERT(VARCHAR(10), Data, 23) AS Data, SUM(Preco) AS Valor
      FROM dbo.Agendamentos
      WHERE BarbeariaId=@barbeariaId AND Status='Concluido' AND Data >= @periodoInicio AND Data < @periodoFim
      GROUP BY Data ORDER BY Data;
    `);

  const stats = result.recordsets[0][0] || {};
  const despesasMes = Number(result.recordsets[2][0]?.DespesasMes || 0);
  const saldoManual = Number(result.recordsets[1][0]?.SaldoManual || 0);
  const mes = Number(stats.Mes || 0);
  const periodoValor = Number(stats.Periodo || 0);
  const atendimentosPeriodo = Number(stats.AtendimentosPeriodo || 0);
  const metaMensal = Number(result.recordsets[3][0]?.MetaMensal || 10000);
  const percentualMeta = metaMensal ? Math.min(100, (mes / metaMensal) * 100) : 0;
  const projecaoMes = hoje.getDate() ? (mes / hoje.getDate()) * diasNoMes : mes;
  const compare = (atual, anterior) => anterior ? ((atual - anterior) / anterior) * 100 : atual ? 100 : 0;
  const contas = result.recordsets[6].map((row) => ({ ...row, valor: Number(row.Valor) }));
  const despesas = result.recordsets[5].map((row) => ({ ...row, valor: Number(row.Valor) }));
  const alertas = [];
  if (contas.some((conta) => conta.Status !== "Pago")) alertas.push("Contas vencendo nos proximos dias");
  if (mes + saldoManual - despesasMes < 0) alertas.push("Fluxo negativo no periodo");
  if (percentualMeta < (hoje.getDate() / diasNoMes) * 100) alertas.push("Meta abaixo do esperado");
  if (despesasMes > mes * 0.45 && despesasMes > 0) alertas.push("Aumento anormal de despesas");

  res.json({
    periodo,
    resumo: {
      faturamentoHoje: Number(stats.Hoje || 0),
      faturamentoSemana: Number(stats.Semana || 0),
      faturamentoMes: mes,
      lucroLiquido: mes + saldoManual - despesasMes,
      ticketMedio: atendimentosPeriodo ? periodoValor / atendimentosPeriodo : 0,
      caixaAtual: mes + saldoManual - despesasMes
    },
    evolucao: result.recordsets[11].map((row) => ({ data: row.Data, valor: Number(row.Valor || 0) })),
    fluxo: result.recordsets[4].map((row) => ({
      data: toDateString(row.Data),
      tipo: row.Tipo,
      categoria: row.Categoria,
      descricao: row.Descricao,
      valor: Number(row.Valor),
      status: row.Status
    })),
    despesas,
    contas,
    pagamentos: result.recordsets[7].map((row) => ({
      forma: row.FormaPagamento || "PIX",
      valor: Number(row.Valor || 0),
      quantidade: Number(row.Quantidade || 0)
    })),
    barbeiros: result.recordsets[8].map((row, index) => ({
      nome: row.Nome,
      servicos: Number(row.ServicosRealizados || 0),
      receita: Number(row.ReceitaGerada || 0),
      ticket: Number(row.TicketMedio || 0),
      destaque: index === 0 && Number(row.ReceitaGerada || 0) > 0
    })),
    servicos: result.recordsets[9].map((row, index) => ({
      servico: row.Servico,
      quantidade: Number(row.QuantidadeVendida || 0),
      receita: Number(row.ReceitaGerada || 0),
      ranking: index + 1
    })),
    clientesVip: result.recordsets[10].map((row, index) => ({
      nome: row.Nome,
      totalGasto: Number(row.TotalGasto || 0),
      visitas: Number(row.QuantidadeVisitas || 0),
      ultimaVisita: toDateString(row.UltimaVisita),
      top: index < 3
    })),
    metas: {
      metaMensal,
      valorAtual: mes,
      percentual: percentualMeta,
      restante: Math.max(0, metaMensal - mes)
    },
    comparativos: {
      hojeOntem: compare(Number(stats.Hoje || 0), Number(stats.Ontem || 0)),
      semana: compare(Number(stats.Semana || 0), Number(stats.SemanaAnterior || 0)),
      mes: compare(mes, Number(stats.MesAnterior || 0))
    },
    previsao: projecaoMes,
    alertas: alertas.length ? alertas : ["Nenhum alerta financeiro critico"]
  });
}));

app.post("/api/admin/financeiro/movimentacoes", auth(["admin"]), asyncRoute(async (req, res) => {
  const { data, tipo, categoria, descricao, valor, status = "Confirmado", formaPagamento = "" } = req.body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || "")) || !["Entrada", "Saida"].includes(tipo)
      || !String(categoria || "").trim() || String(categoria).length > 80
      || !String(descricao || "").trim() || String(descricao).length > 250
      || !positiveMoney(valor)) {
    return res.status(400).json({ erro: "Preencha a movimentacao corretamente." });
  }
  const pool = await getPool();
  await ensureFinancialSchema(pool);
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("data", sql.Date, data)
    .input("tipo", sql.NVarChar, tipo)
    .input("categoria", sql.NVarChar, categoria)
    .input("descricao", sql.NVarChar, descricao)
    .input("valor", sql.Decimal(10, 2), Number(valor))
    .input("status", sql.NVarChar, status)
    .input("formaPagamento", sql.NVarChar, formaPagamento)
    .query(`INSERT INTO dbo.FinanceiroMovimentacoes
      (BarbeariaId, Data, Tipo, Categoria, Descricao, Valor, Status, FormaPagamento)
      VALUES (@barbeariaId, @data, @tipo, @categoria, @descricao, @valor, @status, @formaPagamento)`);
  res.status(201).json({ mensagem: "Movimentacao cadastrada." });
}));

app.post("/api/admin/financeiro/despesas", auth(["admin"]), asyncRoute(async (req, res) => {
  const { data, categoria, descricao, valor, status = "Pendente" } = req.body;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ""))
      || !String(categoria || "").trim() || String(categoria).length > 80
      || !String(descricao || "").trim() || String(descricao).length > 250
      || !positiveMoney(valor)) {
    return res.status(400).json({ erro: "Preencha a despesa corretamente." });
  }
  const pool = await getPool();
  await ensureFinancialSchema(pool);
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("data", sql.Date, data)
    .input("categoria", sql.NVarChar, categoria)
    .input("descricao", sql.NVarChar, descricao)
    .input("valor", sql.Decimal(10, 2), Number(valor))
    .input("status", sql.NVarChar, status)
    .query(`INSERT INTO dbo.FinanceiroDespesas (BarbeariaId, Data, Categoria, Descricao, Valor, Status)
      VALUES (@barbeariaId, @data, @categoria, @descricao, @valor, @status)`);
  res.status(201).json({ mensagem: "Despesa cadastrada." });
}));

app.post("/api/admin/financeiro/contas", auth(["admin"]), asyncRoute(async (req, res) => {
  const { conta, categoria, valor, vencimento, status = "Pendente" } = req.body;
  if (!String(conta || "").trim() || String(conta).trim().length > 250
      || !String(categoria || "").trim() || String(categoria).trim().length > 80
      || !positiveMoney(valor) || !/^\d{4}-\d{2}-\d{2}$/.test(String(vencimento || ""))
      || !["Pago", "Pendente", "Atrasado"].includes(status)) {
    return res.status(400).json({ erro: "Preencha a conta a pagar corretamente." });
  }
  const pool = await getPool();
  await ensureFinancialSchema(pool);
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("conta", sql.NVarChar, String(conta).trim())
    .input("categoria", sql.NVarChar, String(categoria).trim())
    .input("valor", sql.Decimal(10, 2), Number(valor))
    .input("vencimento", sql.Date, vencimento)
    .input("status", sql.NVarChar, status)
    .query(`INSERT INTO dbo.FinanceiroContas (BarbeariaId, Conta, Categoria, Valor, Vencimento, Status)
      VALUES (@barbeariaId, @conta, @categoria, @valor, @vencimento, @status)`);
  res.status(201).json({ mensagem: "Conta cadastrada." });
}));

app.patch("/api/admin/financeiro/contas/:id", auth(["admin"]), asyncRoute(async (req, res) => {
  const status = String(req.body.status || "");
  if (!["Pago", "Pendente", "Atrasado"].includes(status)) {
    return res.status(400).json({ erro: "Status da conta invalido." });
  }
  const pool = await getPool();
  await ensureFinancialSchema(pool);
  const result = await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("id", sql.Int, Number(req.params.id))
    .input("status", sql.NVarChar, status)
    .query(`
      UPDATE dbo.FinanceiroContas SET Status=@status WHERE Id=@id AND BarbeariaId=@barbeariaId;
      SELECT @@ROWCOUNT AS afetados;
    `);
  if (!result.recordset[0].afetados) return res.status(404).json({ erro: "Conta nao encontrada." });
  res.json({ mensagem: "Conta atualizada." });
}));

app.put("/api/admin/financeiro/meta", auth(["admin"]), asyncRoute(async (req, res) => {
  const metaMensal = Number(req.body.metaMensal);
  if (!validMoney(metaMensal) || metaMensal <= 0) {
    return res.status(400).json({ erro: "Informe uma meta mensal valida." });
  }
  const pool = await getPool();
  await ensureFinancialSchema(pool);
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("metaMensal", sql.Decimal(10, 2), metaMensal)
    .query(`
      MERGE dbo.FinanceiroMetas AS alvo
      USING (SELECT @barbeariaId AS BarbeariaId, @metaMensal AS MetaMensal) AS origem
      ON alvo.BarbeariaId = origem.BarbeariaId
      WHEN MATCHED THEN UPDATE SET MetaMensal = origem.MetaMensal
      WHEN NOT MATCHED THEN INSERT (BarbeariaId, MetaMensal) VALUES (origem.BarbeariaId, origem.MetaMensal);
    `);
  res.json({ mensagem: "Meta financeira atualizada." });
}));

app.get("/api/admin/clientes", auth(["admin", "barbeiro"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request().input("barbeariaId", sql.Int, req.user.barbeariaId).query(`
    SELECT u.Id AS id, u.Nome AS nome, u.Email AS email, u.Telefone AS whatsapp,
           u.Bloqueado AS bloqueado, u.Observacoes AS observacoes,
           SUM(CASE WHEN a.Status='Concluido' THEN 1 ELSE 0 END) AS totalCortes,
           SUM(CASE WHEN a.Status='Concluido' THEN a.Preco ELSE 0 END) AS totalGasto
    FROM dbo.Usuarios u
    LEFT JOIN dbo.Agendamentos a ON a.ClienteId=u.Id
    WHERE u.BarbeariaId=@barbeariaId AND u.Perfil='cliente' AND u.Ativo=1
    GROUP BY u.Id, u.Nome, u.Email, u.Telefone, u.Bloqueado, u.Observacoes
    ORDER BY u.Nome
  `);
  res.json(result.recordset.map((row) => ({
    ...row,
    bloqueado: Boolean(row.bloqueado),
    totalCortes: Number(row.totalCortes || 0),
    totalGasto: Number(row.totalGasto || 0)
  })));
}));

app.get("/api/admin/clientes/:id", auth(["admin", "barbeiro"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("id", sql.Int, Number(req.params.id))
    .query(`
      SELECT Id AS id, Nome AS nome, Email AS email, Telefone AS whatsapp,
             Bloqueado AS bloqueado, Observacoes AS observacoes
      FROM dbo.Usuarios WHERE Id=@id AND BarbeariaId=@barbeariaId AND Perfil='cliente';

      SELECT a.*, u.Nome AS BarbeiroNome
      FROM dbo.Agendamentos a JOIN dbo.Usuarios u ON u.Id=a.BarbeiroId
      WHERE a.ClienteId=@id AND a.BarbeariaId=@barbeariaId
      ORDER BY a.Data DESC, a.Hora DESC;
    `);
  if (!result.recordsets[0][0]) return res.status(404).json({ erro: "Cliente nao encontrado." });
  res.json({
    ...result.recordsets[0][0],
    bloqueado: Boolean(result.recordsets[0][0].bloqueado),
    historico: result.recordsets[1].map(appointmentDto)
  });
}));

app.patch("/api/admin/clientes/:id", auth(["admin"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("id", sql.Int, Number(req.params.id))
    .input("bloqueado", sql.Bit, Boolean(req.body.bloqueado))
    .input("observacoes", sql.NVarChar, req.body.observacoes || "")
    .query(`
      UPDATE dbo.Usuarios SET Bloqueado=@bloqueado, Observacoes=@observacoes
      WHERE Id=@id AND BarbeariaId=@barbeariaId AND Perfil='cliente'
    `);
  res.json({ mensagem: "Cliente atualizado." });
}));

app.delete("/api/admin/clientes/:id", auth(["admin"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("id", sql.Int, Number(req.params.id))
    .query(`
      UPDATE dbo.Usuarios
      SET Ativo=0, Bloqueado=1
      WHERE Id=@id AND BarbeariaId=@barbeariaId AND Perfil='cliente' AND Ativo=1;
      SELECT @@ROWCOUNT AS afetados;
    `);
  if (!result.recordset[0].afetados) return res.status(404).json({ erro: "Cliente nao encontrado." });
  res.status(204).end();
}));

app.get("/api/admin/servicos", auth(["admin", "barbeiro"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request().input("barbeariaId", sql.Int, req.user.barbeariaId).query(`
    SELECT Id AS id, Nome AS nome, Preco AS preco, DuracaoMinutos AS duracao, Ordem AS ordem, Ativo AS ativo
    FROM dbo.Servicos WHERE BarbeariaId=@barbeariaId ORDER BY Ordem, Nome
  `);
  res.json(result.recordset.map((row) => ({ ...row, preco: Number(row.preco), ativo: Boolean(row.ativo) })));
}));

app.post("/api/admin/servicos", auth(["admin"]), asyncRoute(async (req, res) => {
  const { nome, preco, duracao } = req.body;
  if (!String(nome || "").trim() || String(nome).trim().length > 120 || !validMoney(preco)
      || !Number.isInteger(Number(duracao)) || Number(duracao) < 1) {
    return res.status(400).json({ erro: "Preencha os dados do servico corretamente." });
  }
  const pool = await getPool();
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("nome", sql.NVarChar, String(nome).trim())
    .input("preco", sql.Decimal(10, 2), Number(preco))
    .input("duracao", sql.Int, Number(duracao))
    .query(`
      INSERT INTO dbo.Servicos (BarbeariaId, Nome, Preco, DuracaoMinutos, Ordem)
      SELECT @barbeariaId, @nome, @preco, @duracao, ISNULL(MAX(Ordem), 0) + 1
      FROM dbo.Servicos
      WHERE BarbeariaId=@barbeariaId AND Ativo=1
    `);
  res.status(201).json({ mensagem: "Servico cadastrado." });
}));

app.put("/api/admin/servicos/:id", auth(["admin"]), asyncRoute(async (req, res) => {
  const { nome, preco, duracao } = req.body;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || !String(nome || "").trim()
      || String(nome).trim().length > 120 || !validMoney(preco)
      || !Number.isInteger(Number(duracao)) || Number(duracao) < 1) {
    return res.status(400).json({ erro: "Preencha os dados do servico corretamente." });
  }

  const pool = await getPool();
  const result = await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("id", sql.Int, id)
    .input("nome", sql.NVarChar, String(nome).trim())
    .input("preco", sql.Decimal(10, 2), Number(preco))
    .input("duracao", sql.Int, Number(duracao))
    .query(`
      UPDATE dbo.Servicos
      SET Nome=@nome, Preco=@preco, DuracaoMinutos=@duracao
      WHERE Id=@id AND BarbeariaId=@barbeariaId AND Ativo=1;
      SELECT @@ROWCOUNT AS afetados;
    `);
  if (!result.recordset[0].afetados) {
    return res.status(404).json({ erro: "Servico ativo nao encontrado." });
  }
  res.json({ mensagem: "Servico atualizado." });
}));

app.patch("/api/admin/servicos/reordenar", auth(["admin"]), asyncRoute(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number) : [];
  if (!ids.length || ids.some((id) => !Number.isInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
    return res.status(400).json({ erro: "Ordem de servicos invalida." });
  }

  const values = ids.map((id, index) => `(${id}, ${index + 1})`).join(",");
  const pool = await getPool();
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("total", sql.Int, ids.length)
    .query(`
      DECLARE @Ordem TABLE (Id INT PRIMARY KEY, Posicao INT NOT NULL);
      INSERT INTO @Ordem (Id, Posicao) VALUES ${values};

      IF (SELECT COUNT(*) FROM dbo.Servicos s JOIN @Ordem o ON o.Id=s.Id
          WHERE s.BarbeariaId=@barbeariaId AND s.Ativo=1) <> @total
        THROW 50008, 'A lista de servicos mudou. Atualize a pagina e tente novamente.', 1;

      UPDATE s SET Ordem=o.Posicao
      FROM dbo.Servicos s
      JOIN @Ordem o ON o.Id=s.Id
      WHERE s.BarbeariaId=@barbeariaId AND s.Ativo=1;
    `);
  res.json({ mensagem: "Ordem dos servicos atualizada." });
}));

app.delete("/api/admin/servicos/:id", auth(["admin"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("id", sql.Int, Number(req.params.id))
    .query("UPDATE dbo.Servicos SET Ativo=0 WHERE Id=@id AND BarbeariaId=@barbeariaId");
  res.status(204).end();
}));

app.get("/api/admin/equipe", auth(["admin", "barbeiro"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request().input("barbeariaId", sql.Int, req.user.barbeariaId).query(`
    SELECT u.Id AS id, u.Nome AS nome, u.Email AS email, u.Telefone AS whatsapp,
           u.FotoUrl AS fotoUrl, u.Perfil AS role,
           CAST(AVG(CAST(a.Nota AS DECIMAL(4,2))) AS DECIMAL(4,2)) AS media,
           COUNT(a.Id) AS totalAvaliacoes
    FROM dbo.Usuarios u LEFT JOIN dbo.Avaliacoes a ON a.BarbeiroId=u.Id
    WHERE u.BarbeariaId=@barbeariaId AND u.Perfil IN ('admin','barbeiro') AND u.Ativo=1
    GROUP BY u.Id, u.Nome, u.Email, u.Telefone, u.FotoUrl, u.Perfil ORDER BY u.Nome
  `);
  res.json(result.recordset.map((row) => ({
    ...row,
    media: row.media == null ? null : Number(row.media),
    totalAvaliacoes: Number(row.totalAvaliacoes)
  })));
}));

app.post("/api/admin/equipe", auth(["admin"]), asyncRoute(async (req, res) => {
  const { nome, email, senha, whatsapp, fotoUrl = "" } = req.body;
  if (!String(nome || "").trim() || String(nome).trim().length > 150 || !isValidEmail(email)
      || (whatsapp && !isValidPhone(whatsapp)) || !senha || senha.length < 6) {
    return res.status(400).json({ erro: "Dados invalidos." });
  }
  if (fotoUrl && (!/^data:image\/(jpeg|png|webp);base64,/i.test(fotoUrl) || fotoUrl.length > 2_500_000)) {
    return res.status(400).json({ erro: "Use uma foto JPG, PNG ou WebP de ate 1,5 MB." });
  }
  const pool = await getPool();
  try {
    await pool.request()
      .input("barbeariaId", sql.Int, req.user.barbeariaId)
      .input("nome", sql.NVarChar, nome)
      .input("email", sql.NVarChar, normalizeEmail(email))
      .input("telefone", sql.NVarChar, whatsapp || "")
      .input("fotoUrl", sql.NVarChar(sql.MAX), fotoUrl)
      .input("senhaHash", sql.NVarChar, await bcrypt.hash(senha, 12))
      .query(`
        INSERT INTO dbo.Usuarios (BarbeariaId, Nome, Email, Telefone, FotoUrl, SenhaHash, Perfil)
        VALUES (@barbeariaId, @nome, @email, @telefone, @fotoUrl, @senhaHash, 'barbeiro')
      `);
    res.status(201).json({ mensagem: "Barbeiro cadastrado." });
  } catch (error) {
    if ([2601, 2627].includes(error.number)) return res.status(409).json({ erro: "E-mail ja cadastrado." });
    throw error;
  }
}));

app.put("/api/admin/equipe/:id", auth(["admin"]), asyncRoute(async (req, res) => {
  const { nome, email, whatsapp, fotoUrl = "", senha = "" } = req.body;
  if (!String(nome || "").trim() || String(nome).trim().length > 150 || !isValidEmail(email)
      || (whatsapp && !isValidPhone(whatsapp))) {
    return res.status(400).json({ erro: "Nome, e-mail e telefone precisam ser validos." });
  }
  if (fotoUrl && (!/^data:image\/(jpeg|png|webp);base64,/i.test(fotoUrl) || fotoUrl.length > 2_500_000)) {
    return res.status(400).json({ erro: "Use uma foto JPG, PNG ou WebP de ate 1,5 MB." });
  }
  if (senha && senha.length < 6) return res.status(400).json({ erro: "A nova senha precisa ter pelo menos 6 caracteres." });

  const pool = await getPool();
  try {
    const request = pool.request()
      .input("barbeariaId", sql.Int, req.user.barbeariaId)
      .input("id", sql.Int, Number(req.params.id))
      .input("nome", sql.NVarChar, nome.trim())
      .input("email", sql.NVarChar, normalizeEmail(email))
      .input("telefone", sql.NVarChar, whatsapp || "")
      .input("fotoUrl", sql.NVarChar(sql.MAX), fotoUrl || null);

    if (senha) request.input("senhaHash", sql.NVarChar, await bcrypt.hash(senha, 12));

    const result = await request.query(`
      UPDATE dbo.Usuarios
      SET Nome=@nome,
          Email=@email,
          Telefone=@telefone,
          FotoUrl=@fotoUrl
          ${senha ? ", SenhaHash=@senhaHash" : ""}
      WHERE Id=@id AND BarbeariaId=@barbeariaId AND Perfil IN ('admin','barbeiro') AND Ativo=1;
      SELECT @@ROWCOUNT AS afetados;
    `);
    if (!result.recordset[0].afetados) return res.status(404).json({ erro: "Integrante nao encontrado." });
    res.json({ mensagem: "Integrante atualizado." });
  } catch (error) {
    if ([2601, 2627].includes(error.number)) return res.status(409).json({ erro: "E-mail ja cadastrado." });
    throw error;
  }
}));

app.delete("/api/admin/equipe/:id", auth(["admin"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("id", sql.Int, Number(req.params.id))
    .query("UPDATE dbo.Usuarios SET Ativo=0 WHERE Id=@id AND BarbeariaId=@barbeariaId AND Perfil='barbeiro'");
  res.status(204).end();
}));

app.get("/api/admin/horarios", auth(["admin", "barbeiro"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request().input("barbeariaId", sql.Int, req.user.barbeariaId).query(`
    SELECT CONVERT(VARCHAR(5), Abertura, 108) AS abertura,
           CONVERT(VARCHAR(5), Fechamento, 108) AS fechamento,
           CONVERT(VARCHAR(5), AlmocoInicio, 108) AS almocoInicio,
           CONVERT(VARCHAR(5), AlmocoFim, 108) AS almocoFim,
           IntervaloMinutos AS intervalo,
           CancelamentoAntecedenciaDias AS cancelamentoAntecedenciaDias
    FROM dbo.ConfiguracoesHorario WHERE BarbeariaId=@barbeariaId;
    SELECT Id AS id, CONVERT(VARCHAR(10), Data, 23) AS data, Motivo AS motivo
    FROM dbo.DiasBloqueados WHERE BarbeariaId=@barbeariaId ORDER BY Data;
    SELECT Id AS id, DiaSemana AS diaSemana
    FROM dbo.DiasSemanaBloqueados WHERE BarbeariaId=@barbeariaId ORDER BY DiaSemana;
  `);
  res.json({
    config: result.recordsets[0][0],
    diasBloqueados: result.recordsets[1],
    diasSemanaBloqueados: result.recordsets[2]
  });
}));

app.put("/api/admin/horarios", auth(["admin"]), asyncRoute(async (req, res) => {
  const { abertura, fechamento, almocoInicio, almocoFim, cancelamentoAntecedenciaDias = 2 } = req.body;
  const diasCancelamento = Number(cancelamentoAntecedenciaDias);
  if (!Number.isInteger(diasCancelamento) || diasCancelamento < 1 || diasCancelamento > 4) {
    return res.status(400).json({ erro: "Escolha uma antecedencia de cancelamento entre 1 e 4 dias." });
  }
  const pool = await getPool();
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("abertura", sql.Time, abertura)
    .input("fechamento", sql.Time, fechamento)
    .input("almocoInicio", sql.Time, almocoInicio)
    .input("almocoFim", sql.Time, almocoFim)
    .input("cancelamentoAntecedenciaDias", sql.Int, diasCancelamento)
    .query(`
      UPDATE dbo.ConfiguracoesHorario
      SET Abertura=@abertura,
          Fechamento=@fechamento,
          AlmocoInicio=@almocoInicio,
          AlmocoFim=@almocoFim,
          CancelamentoAntecedenciaDias=@cancelamentoAntecedenciaDias
      WHERE BarbeariaId=@barbeariaId
    `);
  res.json({ mensagem: "Horarios atualizados." });
}));

app.post("/api/admin/dias-bloqueados", auth(["admin"]), asyncRoute(async (req, res) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.body.data || ""))) {
    return res.status(400).json({ erro: "Selecione uma data valida." });
  }
  const pool = await getPool();
  try {
    await pool.request()
      .input("barbeariaId", sql.Int, req.user.barbeariaId)
      .input("data", sql.Date, req.body.data)
      .input("motivo", sql.NVarChar, req.body.motivo || "")
      .query("INSERT INTO dbo.DiasBloqueados (BarbeariaId, Data, Motivo) VALUES (@barbeariaId,@data,@motivo)");
    res.status(201).json({ mensagem: "Dia bloqueado." });
  } catch (error) {
    if ([2601, 2627].includes(error.number)) return res.status(409).json({ erro: "Este dia ja esta bloqueado." });
    throw error;
  }
}));

app.delete("/api/admin/dias-bloqueados/:id", auth(["admin"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("id", sql.Int, Number(req.params.id))
    .query("DELETE FROM dbo.DiasBloqueados WHERE Id=@id AND BarbeariaId=@barbeariaId");
  res.status(204).end();
}));

app.post("/api/admin/dias-semana-bloqueados", auth(["admin"]), asyncRoute(async (req, res) => {
  const diaSemana = Number(req.body.diaSemana);
  if (!Number.isInteger(diaSemana) || diaSemana < 0 || diaSemana > 6) {
    return res.status(400).json({ erro: "Dia da semana invalido." });
  }
  const pool = await getPool();
  try {
    await pool.request()
      .input("barbeariaId", sql.Int, req.user.barbeariaId)
      .input("diaSemana", sql.TinyInt, diaSemana)
      .query("INSERT INTO dbo.DiasSemanaBloqueados (BarbeariaId, DiaSemana) VALUES (@barbeariaId,@diaSemana)");
    res.status(201).json({ mensagem: "Dia da semana bloqueado permanentemente." });
  } catch (error) {
    if ([2601, 2627].includes(error.number)) {
      return res.status(409).json({ erro: "Este dia da semana ja esta bloqueado." });
    }
    throw error;
  }
}));

app.delete("/api/admin/dias-semana-bloqueados/:id", auth(["admin"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("id", sql.Int, Number(req.params.id))
    .query("DELETE FROM dbo.DiasSemanaBloqueados WHERE Id=@id AND BarbeariaId=@barbeariaId");
  res.status(204).end();
}));

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ erro: "Erro interno no servidor.", detalhe: process.env.NODE_ENV === "development" ? error.message : undefined });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`Barbearia Digital em http://localhost:${port}`);
});
