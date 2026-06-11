import type { MedusaContainer } from "@medusajs/framework"
import { ContainerRegistrationKeys, Modules } from "@medusajs/utils"
import jwt from "jsonwebtoken"

// ── JWT ────────────────────────────────────────────────────────────────────────

export function jwtSecret(container: MedusaContainer): string {
  const cfg = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE) as any
  return cfg.projectConfig.http.jwtSecret as string
}

export function issueJwt(container: MedusaContainer, actorId: string, authIdentityId: string): string {
  return jwt.sign(
    { actor_id: actorId, actor_type: "customer", auth_identity_id: authIdentityId },
    jwtSecret(container),
    { expiresIn: "30d" }
  )
}

export function verifyJwt(container: MedusaContainer, token: string): { actor_id: string; auth_identity_id: string } | null {
  try {
    return jwt.verify(token, jwtSecret(container)) as any
  } catch {
    return null
  }
}

export function bearerToken(headers: Record<string, any>): string {
  const h = Array.isArray(headers.authorization) ? headers.authorization[0] : headers.authorization
  const custom = Array.isArray(headers["x-lactolife-session"])
    ? headers["x-lactolife-session"][0]
    : headers["x-lactolife-session"]
  const raw = String(h || "").replace(/^Bearer\s+/i, "").trim()
  return raw || String(custom || "").trim()
}

// ── Customer format ────────────────────────────────────────────────────────────

export function publicCustomer(c: any): Record<string, unknown> {
  const m: any = c.metadata || {}
  return {
    id: c.id,
    email: c.email ?? "",
    fullName: c.first_name ?? "",
    phone: c.phone ?? "",
    customerType: m.customerType ?? "",
    idType: m.idType ?? "",
    idNumber: m.idNumber ?? "",
    address: m.address ?? "",
    cityZone: m.cityZone ?? "",
    branch: m.branch ?? "",
    oauthProvider: m.oauthProvider ?? null,
  }
}

// ── CustomerModule helpers ─────────────────────────────────────────────────────

export async function getCustomerById(container: MedusaContainer, id: string) {
  const svc = container.resolve(Modules.CUSTOMER) as any
  try {
    return await svc.retrieveCustomer(id, { relations: [] })
  } catch {
    return null
  }
}

export async function createNativeCustomer(
  container: MedusaContainer,
  fields: {
    email: string
    fullName: string
    phone?: string
    customerType?: string
    idType?: string
    idNumber?: string
    address?: string
    cityZone?: string
    branch?: string
    oauthProvider?: string
  }
) {
  const svc = container.resolve(Modules.CUSTOMER) as any
  return svc.createCustomers({
    email: fields.email,
    first_name: fields.fullName,
    phone: fields.phone || "",
    metadata: {
      customerType: fields.customerType || "",
      idType: fields.idType || "",
      idNumber: fields.idNumber || "",
      address: fields.address || "",
      cityZone: fields.cityZone || "",
      branch: fields.branch || "",
      oauthProvider: fields.oauthProvider || null,
    },
  })
}

export async function updateNativeCustomer(
  container: MedusaContainer,
  id: string,
  fields: Record<string, string>
) {
  const svc = container.resolve(Modules.CUSTOMER) as any
  const metaKeys = ["customerType", "idType", "idNumber", "address", "cityZone", "branch"]
  const topKeys = ["phone"]

  const top: Record<string, string> = {}
  const meta: Record<string, string> = {}

  for (const [k, v] of Object.entries(fields)) {
    if (topKeys.includes(k)) top[k] = v
    else if (metaKeys.includes(k)) meta[k] = v
    else if (k === "fullName") top["first_name"] = v
  }

  const current = await svc.retrieveCustomer(id, { relations: [] })
  const merged = { ...((current.metadata as any) || {}), ...meta }

  return svc.updateCustomers(id, { ...top, metadata: merged })
}

// ── AuthModule helpers ─────────────────────────────────────────────────────────

const EMAIL_PROVIDER = "emailpass"

export async function registerEmailPass(
  container: MedusaContainer,
  email: string,
  password: string
): Promise<{ authIdentity?: any; error?: string }> {
  const authSvc = container.resolve(Modules.AUTH) as any
  const result = await authSvc.register(EMAIL_PROVIDER, {
    body: { email, password },
    headers: {},
    query: {},
    url: "",
    authScope: "store",
    protocol: "https",
  })
  if (!result.success) return { error: result.error }
  return { authIdentity: result.authIdentity }
}

export async function authenticateEmailPass(
  container: MedusaContainer,
  email: string,
  password: string
): Promise<{ authIdentity?: any; error?: string }> {
  const authSvc = container.resolve(Modules.AUTH) as any
  const result = await authSvc.authenticate(EMAIL_PROVIDER, {
    body: { email, password },
    headers: {},
    query: {},
    url: "",
    authScope: "store",
    protocol: "https",
  })
  if (!result.success) return { error: result.error }
  return { authIdentity: result.authIdentity }
}

export async function linkAuthIdentityToCustomer(
  container: MedusaContainer,
  authIdentityId: string,
  customerId: string
) {
  const authSvc = container.resolve(Modules.AUTH) as any
  await authSvc.updateAuthIdentities({ id: authIdentityId, app_metadata: { customer_id: customerId } })
}

export async function getAuthIdentityByEmail(
  container: MedusaContainer,
  email: string,
  provider = EMAIL_PROVIDER
): Promise<any | null> {
  const authSvc = container.resolve(Modules.AUTH) as any
  try {
    const [identity] = await authSvc.listAuthIdentities({
      provider_identities: { entity_id: email, provider },
    })
    return identity ?? null
  } catch {
    return null
  }
}

export async function createOAuthIdentity(
  container: MedusaContainer,
  provider: string,
  entityId: string,
  customerId: string
) {
  const authSvc = container.resolve(Modules.AUTH) as any
  const existing = await getAuthIdentityByEmail(container, entityId, provider)
  if (existing) {
    if (!existing.app_metadata?.customer_id) {
      await authSvc.updateAuthIdentities({
        id: existing.id,
        app_metadata: { customer_id: customerId },
      })
    }
    return existing
  }
  const identity = await authSvc.createAuthIdentities({
    provider_identities: [{ provider, entity_id: entityId }],
    app_metadata: { customer_id: customerId },
  })
  return identity
}

export async function updateAuthIdentityPassword(
  container: MedusaContainer,
  email: string,
  newPassword: string
): Promise<boolean> {
  const authSvc = container.resolve(Modules.AUTH) as any
  const result = await authSvc.update(EMAIL_PROVIDER, {
    entity_id: email,
    password: newPassword,
  })
  return result.success === true
}

// ── Password change codes (in-memory, same as before) ─────────────────────────

export const passwordCodes = new Map<string, { code: string; expiresAt: number; email: string }>()

setInterval(() => {
  const now = Date.now()
  for (const [k, v] of passwordCodes) {
    if (now > v.expiresAt) passwordCodes.delete(k)
  }
}, 30 * 60 * 1000)

export function generatePasswordCode(email: string): string {
  const code = String(Math.floor(100000 + Math.random() * 900000))
  passwordCodes.set(email.toLowerCase().trim(), {
    code,
    expiresAt: Date.now() + 15 * 60 * 1000,
    email: email.toLowerCase().trim(),
  })
  return code
}

export function consumePasswordCode(email: string, code: string): boolean {
  const entry = passwordCodes.get(email.toLowerCase().trim())
  if (!entry || entry.code !== String(code).trim() || Date.now() > entry.expiresAt) return false
  passwordCodes.delete(email.toLowerCase().trim())
  return true
}
