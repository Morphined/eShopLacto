import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/utils"
import {
  bearerToken,
  verifyJwt,
  getCustomerById,
  updateNativeCustomer,
  publicCustomer,
} from "../../../../../lib/lactolife-auth-v2"

async function resolveCustomer(req: MedusaRequest) {
  const token = bearerToken(req.headers as any)
  if (!token) return null
  const payload = verifyJwt(req.scope, token)
  if (!payload) return null
  return getCustomerById(req.scope, payload.actor_id)
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const customer = await resolveCustomer(req)
  if (!customer) { res.status(401).json({ errors: ["authentication required"] }); return }
  res.json({ customer: publicCustomer(customer) })
}

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const customer = await resolveCustomer(req)
  if (!customer) { res.status(401).json({ errors: ["authentication required"] }); return }

  const allowed = ["fullName","customerType","idType","idNumber","phone","address","cityZone","branch"]
  const updates: Record<string, string> = {}
  for (const k of allowed) {
    if ((req.body as any)[k] !== undefined) updates[k] = String((req.body as any)[k])
  }

  const updated = await updateNativeCustomer(req.scope, customer.id, updates)
  res.json({ customer: publicCustomer(updated) })
}

export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const token = bearerToken(req.headers as any)
  if (token) {
    const payload = verifyJwt(req.scope, token)
    if (payload?.auth_identity_id) {
      const authSvc = req.scope.resolve(Modules.AUTH) as any
      await authSvc.deleteAuthIdentities([payload.auth_identity_id]).catch(() => {})
    }
  }
  res.status(204).send()
}
