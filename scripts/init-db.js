require("dotenv").config();

const bcrypt = require("bcryptjs");
const sql = require("mssql/msnodesqlv8");
const { buildConfig, databaseName } = require("../db");

function safeDatabaseName(name) {
  if (!/^[A-Za-z0-9_]+$/.test(name)) {
    throw new Error("DB_NAME contem caracteres invalidos.");
  }
  return name;
}

async function ensureDatabase() {
  const name = safeDatabaseName(databaseName);
  const master = await new sql.ConnectionPool(buildConfig("master")).connect();
  try {
    await master.request().query(`
      IF DB_ID(N'${name}') IS NULL
      BEGIN
        CREATE DATABASE [${name}];
      END
    `);
  } finally {
    await master.close();
  }
}

async function initialize() {
  if (process.env.DB_CREATE_DATABASE !== "false") await ensureDatabase();

  const pool = await new sql.ConnectionPool(buildConfig()).connect();
  try {
    await pool.request().batch(`
      IF OBJECT_ID('dbo.Barbearias', 'U') IS NULL
      CREATE TABLE dbo.Barbearias (
        Id INT IDENTITY PRIMARY KEY,
        Slug NVARCHAR(80) NOT NULL UNIQUE,
        Nome NVARCHAR(150) NOT NULL,
        NomeExibicao NVARCHAR(150) NOT NULL,
        CorPrimaria NVARCHAR(20) NOT NULL DEFAULT '#d4af37',
        Telefone NVARCHAR(30) NULL,
        Ativa BIT NOT NULL DEFAULT 1,
        CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
      );

      IF OBJECT_ID('dbo.Usuarios', 'U') IS NULL
      CREATE TABLE dbo.Usuarios (
        Id INT IDENTITY PRIMARY KEY,
        BarbeariaId INT NOT NULL,
        Nome NVARCHAR(150) NOT NULL,
        Email NVARCHAR(255) NOT NULL,
        Telefone NVARCHAR(30) NULL,
        SenhaHash NVARCHAR(255) NOT NULL,
        Perfil NVARCHAR(20) NOT NULL,
        Bloqueado BIT NOT NULL DEFAULT 0,
        Observacoes NVARCHAR(1000) NULL,
        FotoUrl NVARCHAR(MAX) NULL,
        Ativo BIT NOT NULL DEFAULT 1,
        CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_Usuarios_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id),
        CONSTRAINT CK_Usuarios_Perfil CHECK (Perfil IN ('admin', 'barbeiro', 'cliente')),
        CONSTRAINT UQ_Usuarios_BarbeariaEmail UNIQUE (BarbeariaId, Email)
      );

      IF OBJECT_ID('dbo.Servicos', 'U') IS NULL
      CREATE TABLE dbo.Servicos (
        Id INT IDENTITY PRIMARY KEY,
        BarbeariaId INT NOT NULL,
        Nome NVARCHAR(120) NOT NULL,
        Preco DECIMAL(10,2) NOT NULL,
        DuracaoMinutos INT NOT NULL DEFAULT 60,
        Ordem INT NOT NULL DEFAULT 1,
        Ativo BIT NOT NULL DEFAULT 1,
        CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_Servicos_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id),
        CONSTRAINT CK_Servicos_Preco CHECK (Preco >= 0),
        CONSTRAINT CK_Servicos_Duracao CHECK (DuracaoMinutos > 0)
      );

      IF COL_LENGTH('dbo.Usuarios', 'FotoUrl') IS NULL
        ALTER TABLE dbo.Usuarios ADD FotoUrl NVARCHAR(MAX) NULL;

      IF OBJECT_ID('dbo.ConfiguracoesHorario', 'U') IS NULL
      CREATE TABLE dbo.ConfiguracoesHorario (
        BarbeariaId INT PRIMARY KEY,
        Abertura TIME(0) NOT NULL DEFAULT '09:00',
        Fechamento TIME(0) NOT NULL DEFAULT '19:00',
        AlmocoInicio TIME(0) NULL DEFAULT '12:00',
        AlmocoFim TIME(0) NULL DEFAULT '13:00',
        IntervaloMinutos INT NOT NULL DEFAULT 60,
        CancelamentoAntecedenciaDias INT NOT NULL DEFAULT 2,
        CONSTRAINT FK_ConfiguracoesHorario_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id)
      );

      IF COL_LENGTH('dbo.ConfiguracoesHorario', 'CancelamentoAntecedenciaDias') IS NULL
        ALTER TABLE dbo.ConfiguracoesHorario ADD CancelamentoAntecedenciaDias INT NOT NULL
          CONSTRAINT DF_ConfiguracoesHorario_CancelamentoAntecedenciaDias DEFAULT 2 WITH VALUES;

      IF OBJECT_ID('dbo.DiasBloqueados', 'U') IS NULL
      CREATE TABLE dbo.DiasBloqueados (
        Id INT IDENTITY PRIMARY KEY,
        BarbeariaId INT NOT NULL,
        Data DATE NOT NULL,
        Motivo NVARCHAR(250) NULL,
        CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_DiasBloqueados_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id),
        CONSTRAINT UQ_DiasBloqueados UNIQUE (BarbeariaId, Data)
      );

      IF OBJECT_ID('dbo.DiasSemanaBloqueados', 'U') IS NULL
      CREATE TABLE dbo.DiasSemanaBloqueados (
        Id INT IDENTITY PRIMARY KEY,
        BarbeariaId INT NOT NULL,
        DiaSemana TINYINT NOT NULL,
        CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_DiasSemanaBloqueados_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id),
        CONSTRAINT CK_DiasSemanaBloqueados_Dia CHECK (DiaSemana BETWEEN 0 AND 6),
        CONSTRAINT UQ_DiasSemanaBloqueados UNIQUE (BarbeariaId, DiaSemana)
      );

      IF OBJECT_ID('dbo.Agendamentos', 'U') IS NULL
      CREATE TABLE dbo.Agendamentos (
        Id INT IDENTITY PRIMARY KEY,
        BarbeariaId INT NOT NULL,
        ClienteId INT NULL,
        BarbeiroId INT NOT NULL,
        ServicoId INT NULL,
        NomeCliente NVARCHAR(150) NOT NULL,
        TelefoneCliente NVARCHAR(30) NULL,
        ServicoNome NVARCHAR(120) NOT NULL,
        Preco DECIMAL(10,2) NOT NULL,
        Data DATE NOT NULL,
        Hora TIME(0) NOT NULL,
        DuracaoMinutos INT NOT NULL DEFAULT 60,
        Status NVARCHAR(20) NOT NULL DEFAULT 'Confirmado',
        Avaliado BIT NOT NULL DEFAULT 0,
        Observacoes NVARCHAR(500) NULL,
        CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        AtualizadoEm DATETIME2 NULL,
        CONSTRAINT FK_Agendamentos_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id),
        CONSTRAINT FK_Agendamentos_Clientes FOREIGN KEY (ClienteId) REFERENCES dbo.Usuarios(Id),
        CONSTRAINT FK_Agendamentos_Barbeiros FOREIGN KEY (BarbeiroId) REFERENCES dbo.Usuarios(Id),
        CONSTRAINT FK_Agendamentos_Servicos FOREIGN KEY (ServicoId) REFERENCES dbo.Servicos(Id),
        CONSTRAINT CK_Agendamentos_Status CHECK (Status IN ('Confirmado', 'Concluido', 'Cancelado', 'Faltou'))
      );

      IF NOT EXISTS (
        SELECT 1 FROM sys.indexes
        WHERE name = 'UX_Agendamentos_HorarioAtivo' AND object_id = OBJECT_ID('dbo.Agendamentos')
      )
      CREATE UNIQUE INDEX UX_Agendamentos_HorarioAtivo
        ON dbo.Agendamentos (BarbeariaId, BarbeiroId, Data, Hora)
        WHERE Status IN ('Confirmado', 'Concluido');

      IF OBJECT_ID('dbo.Avaliacoes', 'U') IS NULL
      CREATE TABLE dbo.Avaliacoes (
        Id INT IDENTITY PRIMARY KEY,
        BarbeariaId INT NOT NULL,
        AgendamentoId INT NOT NULL UNIQUE,
        ClienteId INT NOT NULL,
        BarbeiroId INT NOT NULL,
        Nota TINYINT NOT NULL,
        Comentario NVARCHAR(1000) NULL,
        CriadoEm DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_Avaliacoes_Barbearias FOREIGN KEY (BarbeariaId) REFERENCES dbo.Barbearias(Id),
        CONSTRAINT FK_Avaliacoes_Agendamentos FOREIGN KEY (AgendamentoId) REFERENCES dbo.Agendamentos(Id),
        CONSTRAINT FK_Avaliacoes_Clientes FOREIGN KEY (ClienteId) REFERENCES dbo.Usuarios(Id),
        CONSTRAINT FK_Avaliacoes_Barbeiros FOREIGN KEY (BarbeiroId) REFERENCES dbo.Usuarios(Id),
        CONSTRAINT CK_Avaliacoes_Nota CHECK (Nota BETWEEN 1 AND 5)
      );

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

    const adminHash = await bcrypt.hash(process.env.ADMIN_PASSWORD || "Admin@123", 12);

    const seed = pool.request();
    seed.input("adminEmail", sql.NVarChar, (process.env.ADMIN_EMAIL || "admin@garagembarber.local").toLowerCase());
    seed.input("adminName", sql.NVarChar, process.env.ADMIN_NAME || "Administrador");
    seed.input("adminHash", sql.NVarChar, adminHash);
    await seed.batch(`
      DECLARE @BarbeariaId INT;

      SELECT @BarbeariaId = Id FROM dbo.Barbearias WHERE Slug = 'garagem-barber';
      IF @BarbeariaId IS NULL
      BEGIN
        INSERT INTO dbo.Barbearias (Slug, Nome, NomeExibicao, Telefone)
        VALUES ('garagem-barber', 'Developer Barber', 'Developer Barber', '(11) 99999-9999');
        SET @BarbeariaId = SCOPE_IDENTITY();
      END;
      ELSE
        UPDATE dbo.Barbearias
        SET Nome = 'Developer Barber', NomeExibicao = 'Developer Barber'
        WHERE Id = @BarbeariaId;

      IF NOT EXISTS (SELECT 1 FROM dbo.ConfiguracoesHorario WHERE BarbeariaId = @BarbeariaId)
        INSERT INTO dbo.ConfiguracoesHorario
          (BarbeariaId, Abertura, Fechamento, AlmocoInicio, AlmocoFim, IntervaloMinutos)
        VALUES (@BarbeariaId, '09:00', '19:00', '11:00', '12:00', 60);

      IF NOT EXISTS (SELECT 1 FROM dbo.FinanceiroMetas WHERE BarbeariaId = @BarbeariaId)
        INSERT INTO dbo.FinanceiroMetas (BarbeariaId, MetaMensal)
        VALUES (@BarbeariaId, 10000);

      IF NOT EXISTS (SELECT 1 FROM dbo.Usuarios WHERE BarbeariaId = @BarbeariaId AND Email = @adminEmail)
        INSERT INTO dbo.Usuarios (BarbeariaId, Nome, Email, Telefone, SenhaHash, Perfil)
        VALUES (@BarbeariaId, @adminName, @adminEmail, '(00) 00000-0000', @adminHash, 'admin');

      UPDATE dbo.Usuarios
      SET Nome = @adminName
      WHERE BarbeariaId = @BarbeariaId AND Email = @adminEmail AND Perfil = 'admin';

      IF NOT EXISTS (SELECT 1 FROM dbo.Servicos WHERE BarbeariaId = @BarbeariaId)
      BEGIN
        INSERT INTO dbo.Servicos (BarbeariaId, Nome, Preco, DuracaoMinutos, Ordem) VALUES
          (@BarbeariaId, 'Corte Tradicional', 45.00, 60, 1),
          (@BarbeariaId, 'Barba', 30.00, 60, 2),
          (@BarbeariaId, 'Corte + Barba', 70.00, 60, 3);
      END;
    `);

    console.log(`Banco ${databaseName} inicializado com sucesso.`);
  } finally {
    await pool.close();
  }
}

initialize().catch((error) => {
  console.error("Falha ao inicializar o banco:", error);
  process.exitCode = 1;
});
