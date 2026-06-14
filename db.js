require("dotenv").config();

const sql = require("mssql/msnodesqlv8");

const databaseName = process.env.DB_NAME || "BarbeariaDigital";
const trustedConnection = process.env.DB_TRUSTED_CONNECTION !== "false";

function buildConfig(database = databaseName) {
  const server = process.env.DB_SERVER || "localhost";
  const instance = process.env.DB_INSTANCE || "";
  const encrypt = process.env.DB_ENCRYPT === "true";
  const trustCert = process.env.DB_TRUST_CERT !== "false";

  const config = {
    server,
    database,
    options: {
      trustedConnection,
      encrypt,
      trustServerCertificate: trustCert,
      instanceName: instance || undefined,
      enableArithAbort: true
    },
    pool: {
      max: 10,
      min: 0,
      idleTimeoutMillis: 30000
    }
  };

  if (trustedConnection) {
    const serverAddress = instance
      ? `${server}\\${instance}`
      : process.env.DB_PORT
        ? `${server},${process.env.DB_PORT}`
        : server;
    config.driver = "msnodesqlv8";
    config.connectionString =
      `Driver={ODBC Driver 18 for SQL Server};Server={${serverAddress}};Database={${database}};` +
      `Trusted_Connection={Yes};Encrypt={${encrypt ? "Yes" : "No"}};` +
      `TrustServerCertificate={${trustCert ? "Yes" : "No"}};`;
  } else {
    config.user = process.env.DB_USER;
    config.password = process.env.DB_PASSWORD;
    if (!instance) config.port = Number(process.env.DB_PORT || 1433);
  }

  return config;
}

let poolPromise;

function getPool() {
  if (!poolPromise) {
    poolPromise = new sql.ConnectionPool(buildConfig()).connect().catch((error) => {
      poolPromise = null;
      throw error;
    });
  }
  return poolPromise;
}

module.exports = { sql, buildConfig, getPool, databaseName };
