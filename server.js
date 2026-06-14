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
             h.IntervaloMinutos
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
  if (!nome || !email || !whatsapp || !senha || senha.length < 6) {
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
  if (!barbeiroId || !data || !hora || !nomeCliente || !servico || preco == null) {
    return res.status(400).json({ erro: "Dados do agendamento incompletos." });
  }

  const pool = await getPool();
  const current = await pool.request()
    .input("id", sql.Int, req.user.id)
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .query("SELECT Bloqueado, Perfil, Nome, Telefone FROM dbo.Usuarios WHERE Id=@id AND BarbeariaId=@barbeariaId");
  const user = current.recordset[0];
  if (!user || user.Bloqueado) return res.status(403).json({ erro: "Cliente bloqueado para novos agendamentos." });

  try {
    const result = await pool.request()
      .input("barbeariaId", sql.Int, req.user.barbeariaId)
      .input("clienteId", sql.Int, req.user.role === "cliente" ? req.user.id : null)
      .input("barbeiroId", sql.Int, Number(barbeiroId))
      .input("servicoId", sql.Int, servicoId ? Number(servicoId) : null)
      .input("nomeCliente", sql.NVarChar, nomeCliente)
      .input("telefone", sql.NVarChar, telefone || "")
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
    if ([50001, 50002, 50003, 50004, 50005, 50006, 50007, 50009].includes(error.number)) {
      return res.status(409).json({ erro: error.message });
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
      SELECT a.*, u.Nome AS BarbeiroNome
      FROM dbo.Agendamentos a
      JOIN dbo.Usuarios u ON u.Id = a.BarbeiroId
      WHERE a.BarbeariaId = @barbeariaId AND a.ClienteId = @clienteId
      ORDER BY a.Data DESC, a.Hora DESC
    `);
  res.json(result.recordset.map(appointmentDto));
}));

app.patch("/api/me/agendamentos/:id/cancelar", auth(["cliente"]), asyncRoute(async (req, res) => {
  const pool = await getPool();
  const result = await pool.request()
    .input("id", sql.Int, Number(req.params.id))
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("clienteId", sql.Int, req.user.id)
    .query(`
      UPDATE dbo.Agendamentos
      SET Status='Cancelado', AtualizadoEm=SYSUTCDATETIME()
      WHERE Id=@id AND BarbeariaId=@barbeariaId AND ClienteId=@clienteId
        AND Status='Confirmado'
        AND DATEADD(MINUTE, DATEDIFF(MINUTE, 0, Hora), CAST(Data AS DATETIME2)) > GETDATE();
      SELECT @@ROWCOUNT AS afetados;
    `);
  if (!result.recordset[0].afetados) {
    return res.status(409).json({ erro: "Este agendamento nao pode mais ser cancelado." });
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
          AND Status='Concluido' AND Avaliado=0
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
        UPDATE dbo.Agendamentos SET Avaliado=1, AtualizadoEm=SYSUTCDATETIME() WHERE Id=@agendamentoId;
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
    .input("status", sql.NVarChar, req.body.status)
    .query(`
      UPDATE dbo.Agendamentos SET Status=@status, AtualizadoEm=SYSUTCDATETIME()
      WHERE Id=@id AND BarbeariaId=@barbeariaId;
      SELECT @@ROWCOUNT AS afetados;
    `);
  if (!result.recordset[0].afetados) return res.status(404).json({ erro: "Agendamento nao encontrado." });
  res.json({ mensagem: "Status atualizado." });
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
  if (!String(nome || "").trim() || !Number.isFinite(Number(preco)) || Number(preco) < 0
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
      || !Number.isFinite(Number(preco)) || Number(preco) < 0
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
  if (!nome || !email || !senha || senha.length < 6) return res.status(400).json({ erro: "Dados invalidos." });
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
           IntervaloMinutos AS intervalo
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
  const { abertura, fechamento, almocoInicio, almocoFim } = req.body;
  const pool = await getPool();
  await pool.request()
    .input("barbeariaId", sql.Int, req.user.barbeariaId)
    .input("abertura", sql.Time, abertura)
    .input("fechamento", sql.Time, fechamento)
    .input("almocoInicio", sql.Time, almocoInicio)
    .input("almocoFim", sql.Time, almocoFim)
    .query(`
      UPDATE dbo.ConfiguracoesHorario
      SET Abertura=@abertura, Fechamento=@fechamento, AlmocoInicio=@almocoInicio, AlmocoFim=@almocoFim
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
