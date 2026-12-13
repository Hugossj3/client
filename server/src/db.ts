import fs from 'node:fs';
import mysql, { type PoolConnection, type RowDataPacket, type SslOptions } from 'mysql2/promise';

function sslConfig(): SslOptions | undefined {
  if (process.env.DB_SSL !== 'true') return undefined;

  const caPath = process.env.DB_SSL_CA;
  return {
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    ...(caPath ? { ca: fs.readFileSync(caPath) } : {}),
  };
}

export const pool = mysql.createPool({
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME ?? 'salarioapp',
  ssl: sslConfig(),
  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: true,
  dateStrings: true,
});

export async function query<T = mysql.RowDataPacket[]>(
  sql: string,
  params?: Record<string, unknown> | unknown[],
): Promise<T> {
  const [rows] = await pool.query(sql, params as never);
  return rows as T;
}

export async function withTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function insertWithId(
  conn: PoolConnection,
  table: 'nominas' | 'nomina_conceptos' | 'deducciones' | 'contratos',
  pk: 'id_nomina' | 'id_nomina_concepto' | 'id_deduccion' | 'id_contrato',
  data: Record<string, unknown>,
) {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(\`${pk}\`), 0) + 1 AS id FROM \`${table}\` FOR UPDATE`,
  );
  const id = Number(rows[0]?.id ?? 1);
  const payload = { ...data, [pk]: id };
  const fields = Object.keys(payload);
  await conn.query(
    `INSERT INTO \`${table}\` (${fields.map((field) => `\`${field}\``).join(', ')})
     VALUES (${fields.map((field) => `:${field}`).join(', ')})`,
    payload as never,
  );
  return id;
}
