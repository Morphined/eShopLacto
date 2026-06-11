import { randomBytes, timingSafeEqual, pbkdf2 as pbkdf2Callback } from "node:crypto"
import { promisify } from "node:util"

import type { LactolifeCustomer } from "./lactolife-order"

const { Pool } = require("pg")

const pbkdf2 = promisify(pbkdf2Callback)

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
})

type CustomerRecord = LactolifeCustomer & {
  id: string
  createdAt: string
  updatedAt: string
}

type RegisterInput = LactolifeCustomer & {
  password: string
}

let schemaReady: Promise<void> | null = null

function ensureSchema() {
  if (!schemaReady) {
    schemaReady = pool.query(`
      CREATE TABLE IF NOT EXISTS lactolife_customers (
        id text PRIMARY KEY,
        email text NOT NULL UNIQUE,
        password_hash text NOT NULL,
        customer jsonb NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS lactolife_customer_sessions (
        token_hash text PRIMARY KEY,
        customer_id text NOT NULL REFERENCES lactolife_customers(id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL
      );

      CREATE INDEX IF NOT EXISTS lactolife_customers_email_idx
        ON lactolife_customers (email);
      CREATE INDEX IF NOT EXISTS lactolife_customer_sessions_customer_idx
        ON lactolife_customer_sessions (customer_id);
    `).then(() => undefined)
  }

  return schemaReady
}

function normalizeEmail(email: string) {
  return String(email || "").trim().toLowerCase()
}

function publicCustomer(row: any): CustomerRecord {
  return {
    id: row.id,
    ...row.customer,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function validateCustomer(input: RegisterInput) {
  const errors: string[] = []
  const required: Array<keyof LactolifeCustomer> = [
    "customerType",
    "fullName",
    "idType",
    "idNumber",
    "email",
    "phone",
    "address",
    "cityZone",
  ]

  required.forEach((field) => {
    if (!String(input[field] || "").trim()) errors.push(`${field} is required`)
  })

  if (!String(input.email || "").includes("@")) errors.push("email is invalid")
  if (String(input.password || "").length < 8) errors.push("password must have at least 8 characters")

  return errors
}

async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex")
  const derived = await pbkdf2(password, salt, 210000, 32, "sha256")
  return `pbkdf2_sha256$210000$${salt}$${derived.toString("hex")}`
}

async function verifyPassword(password: string, stored: string) {
  const [algorithm, iterations, salt, hash] = stored.split("$")
  if (algorithm !== "pbkdf2_sha256" || !iterations || !salt || !hash) return false
  const derived = await pbkdf2(password, salt, Number(iterations), 32, "sha256")
  const expected = Buffer.from(hash, "hex")
  return expected.length === derived.length && timingSafeEqual(expected, derived)
}

async function createSession(customerId: string) {
  const token = randomBytes(32).toString("base64url")
  const tokenHash = await hashSessionToken(token)

  await pool.query(
    `
      INSERT INTO lactolife_customer_sessions (token_hash, customer_id, expires_at)
      VALUES ($1, $2, now() + interval '30 days')
    `,
    [tokenHash, customerId]
  )

  return token
}

async function hashSessionToken(token: string) {
  const derived = await pbkdf2(token, "lactolife-session", 100000, 32, "sha256")
  return derived.toString("hex")
}

export async function registerLactolifeCustomer(input: RegisterInput) {
  await ensureSchema()
  const errors = validateCustomer(input)
  if (errors.length) return { errors }

  const email = normalizeEmail(input.email)
  const customer: LactolifeCustomer = {
    customerType: input.customerType,
    fullName: input.fullName,
    idType: input.idType,
    idNumber: input.idNumber,
    email,
    phone: input.phone,
    address: input.address,
    cityZone: input.cityZone,
    branch: input.branch || "",
  }
  const passwordHash = await hashPassword(input.password)
  const id = `lc_${Date.now()}_${randomBytes(4).toString("hex")}`

  try {
    const result = await pool.query(
      `
        INSERT INTO lactolife_customers (id, email, password_hash, customer, updated_at)
        VALUES ($1, $2, $3, $4::jsonb, now())
        RETURNING id, customer, created_at, updated_at
      `,
      [id, email, passwordHash, JSON.stringify(customer)]
    )
    const token = await createSession(id)
    return { customer: publicCustomer(result.rows[0]), token }
  } catch (error: any) {
    if (error?.code === "23505") return { errors: ["email already registered"] }
    throw error
  }
}

export async function loginLactolifeCustomer(emailInput: string, password: string) {
  await ensureSchema()
  const email = normalizeEmail(emailInput)
  const result = await pool.query(
    `
      SELECT id, password_hash, customer, created_at, updated_at
      FROM lactolife_customers
      WHERE email = $1
      LIMIT 1
    `,
    [email]
  )
  const row = result.rows[0]
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    return { errors: ["invalid credentials"] }
  }

  const token = await createSession(row.id)
  return { customer: publicCustomer(row), token }
}

export async function getLactolifeCustomerByToken(token: string) {
  await ensureSchema()
  const tokenHash = await hashSessionToken(token)
  const result = await pool.query(
    `
      SELECT c.id, c.customer, c.created_at, c.updated_at
      FROM lactolife_customer_sessions s
      JOIN lactolife_customers c ON c.id = s.customer_id
      WHERE s.token_hash = $1
        AND s.expires_at > now()
      LIMIT 1
    `,
    [tokenHash]
  )

  return result.rows[0] ? publicCustomer(result.rows[0]) : null
}

export async function logoutLactolifeCustomer(token: string) {
  await ensureSchema()
  const tokenHash = await hashSessionToken(token)
  await pool.query("DELETE FROM lactolife_customer_sessions WHERE token_hash = $1", [tokenHash])
}

export function bearerToken(authHeader?: string | string[]) {
  const value = Array.isArray(authHeader) ? authHeader[0] : authHeader
  const match = String(value || "").match(/^Bearer\s+(.+)$/i)
  return match?.[1] || ""
}

export function sessionToken(headers: Record<string, any>) {
  const custom = headers["x-lactolife-session"]
  const value = Array.isArray(custom) ? custom[0] : custom
  return String(value || "").trim() || bearerToken(headers.authorization)
}

// OAuth: crea o actualiza un cliente desde un proveedor externo (Google, Facebook)
export async function upsertLactolifeCustomerFromOAuth(input: {
  email: string
  fullName: string
  provider: string
  providerId: string
}) {
  await ensureSchema()

  // Agregar columna oauth si no existe
  await pool.query(`
    ALTER TABLE lactolife_customers ADD COLUMN IF NOT EXISTS oauth_provider text;
    ALTER TABLE lactolife_customers ADD COLUMN IF NOT EXISTS oauth_provider_id text;
    ALTER TABLE lactolife_customers ADD COLUMN IF NOT EXISTS password_hash_nullable text;
  `).catch(() => {})

  const email = normalizeEmail(input.email)

  // Buscar si ya existe
  const existing = await pool.query(
    `SELECT id, customer, created_at, updated_at FROM lactolife_customers WHERE email = $1 LIMIT 1`,
    [email]
  )

  if (existing.rows[0]) {
    // Actualizar provider info si no lo tiene
    await pool.query(
      `UPDATE lactolife_customers SET oauth_provider = $2, oauth_provider_id = $3, updated_at = now() WHERE id = $1`,
      [existing.rows[0].id, input.provider, input.providerId]
    )
    return { ...existing.rows[0], ...publicCustomer(existing.rows[0]) }
  }

  // Crear nuevo cliente OAuth (sin contraseña por ahora, con datos mínimos)
  const id = `lc_${Date.now()}_${randomBytes(4).toString("hex")}`
  const customer = {
    customerType: "Persona natural",
    fullName: input.fullName,
    idType: "",
    idNumber: "",
    email,
    phone: "",
    address: "",
    cityZone: "",
    branch: "",
    oauthProvider: input.provider,
  }

  const result = await pool.query(
    `INSERT INTO lactolife_customers (id, email, password_hash, customer, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, now())
     RETURNING id, customer, created_at, updated_at`,
    [id, email, "oauth_no_password", JSON.stringify(customer)]
  )

  return publicCustomer(result.rows[0])
}

// Alias público para crear sesión (usado por OAuth callbacks)
export async function createLactolifeCustomerSession(customerId: string) {
  await ensureSchema()
  const token = await createSession(customerId)
  return { token }
}

export async function updateLactolifeCustomer(customerId: string, fields: Partial<{
  customerType: string
  fullName: string
  idType: string
  idNumber: string
  phone: string
  address: string
  cityZone: string
  branch: string
}>) {
  await ensureSchema()

  // Merge fields into existing customer jsonb
  const allowed = ["customerType", "fullName", "idType", "idNumber", "phone", "address", "cityZone", "branch"]
  const updates: Record<string, string> = {}
  for (const key of allowed) {
    if (fields[key as keyof typeof fields] !== undefined) {
      updates[key] = String(fields[key as keyof typeof fields] ?? "")
    }
  }

  if (Object.keys(updates).length === 0) {
    const row = await pool.query(
      `SELECT id, customer, created_at, updated_at FROM lactolife_customers WHERE id = $1`,
      [customerId]
    )
    return publicCustomer(row.rows[0])
  }

  const result = await pool.query(
    `UPDATE lactolife_customers
     SET customer = customer || $2::jsonb,
         updated_at = now()
     WHERE id = $1
     RETURNING id, customer, created_at, updated_at`,
    [customerId, JSON.stringify(updates)]
  )

  return publicCustomer(result.rows[0])
}

export async function getLactolifeCustomerByEmail(email: string) {
  await ensureSchema()
  const result = await pool.query(
    `SELECT id, customer, created_at, updated_at FROM lactolife_customers WHERE email = $1 LIMIT 1`,
    [normalizeEmail(email)]
  )
  return result.rows[0] ? publicCustomer(result.rows[0]) : null
}

// ─── Cambio de contraseña por código de verificación ─────────────────────────

const passwordChangeCodes = new Map<string, { code: string; expiresAt: number; customerId: string }>()

// Limpia códigos expirados cada 30 min (evita que crezca indefinidamente)
setInterval(() => {
  const now = Date.now()
  for (const [key, entry] of passwordChangeCodes) {
    if (now > entry.expiresAt) passwordChangeCodes.delete(key)
  }
}, 30 * 60 * 1000)

export async function requestPasswordChange(email: string): Promise<{ sent: boolean; code?: string; customerId?: string }> {
  await ensureSchema()
  const normalEmail = normalizeEmail(email)
  const result = await pool.query(
    'SELECT id FROM lactolife_customers WHERE email = $1 LIMIT 1',
    [normalEmail]
  )
  if (!result.rows[0]) return { sent: true } // No revelar si el correo existe

  const code = String(Math.floor(100000 + Math.random() * 900000))
  const expiresAt = Date.now() + 15 * 60 * 1000 // 15 minutos
  passwordChangeCodes.set(normalEmail, { code, expiresAt, customerId: result.rows[0].id })
  return { sent: true, code, customerId: result.rows[0].id }
}

export async function confirmPasswordChange(
  email: string,
  code: string,
  newPassword: string
): Promise<{ success?: boolean; errors?: string[] }> {
  const normalEmail = normalizeEmail(email)
  const entry = passwordChangeCodes.get(normalEmail)

  if (!entry || entry.code !== String(code).trim() || Date.now() > entry.expiresAt) {
    return { errors: ['Código inválido o expirado'] }
  }
  if (String(newPassword || '').length < 8) {
    return { errors: ['La contraseña debe tener al menos 8 caracteres'] }
  }

  passwordChangeCodes.delete(normalEmail)
  const newHash = await hashPassword(newPassword)
  await pool.query(
    'UPDATE lactolife_customers SET password_hash = $1, updated_at = now() WHERE id = $2',
    [newHash, entry.customerId]
  )
  return { success: true }
}

export async function changePasswordAuthenticated(
  customerId: string,
  newPassword: string
): Promise<{ success?: boolean; errors?: string[] }> {
  if (String(newPassword || '').length < 8) {
    return { errors: ['La contraseña debe tener al menos 8 caracteres'] }
  }
  const newHash = await hashPassword(newPassword)
  await pool.query(
    'UPDATE lactolife_customers SET password_hash = $1, updated_at = now() WHERE id = $2',
    [newHash, customerId]
  )
  return { success: true }
}
