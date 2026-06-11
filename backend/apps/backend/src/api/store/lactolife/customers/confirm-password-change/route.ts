import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  bearerToken,
  verifyJwt,
  getCustomerById,
  consumePasswordCode,
  updateAuthIdentityPassword,
} from "../../../../../lib/lactolife-auth-v2"
import { Modules } from "@medusajs/utils"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { email, code, newPassword } = req.body as any

  // Resolución de email: desde sesión activa o del body
  let resolvedEmail = String(email || "").trim().toLowerCase()
  let resolvedCustomerId: string | null = null

  const token = bearerToken(req.headers as any)
  if (token) {
    const payload = verifyJwt(req.scope, token)
    if (payload) {
      const customer = await getCustomerById(req.scope, payload.actor_id)
      if (customer) {
        resolvedEmail = customer.email
        resolvedCustomerId = customer.id
      }
    }
  }

  if (!resolvedEmail || !code || !newPassword) {
    res.status(400).json({ errors: ["email, code y newPassword son requeridos"] }); return
  }
  if (String(newPassword).length < 8) {
    res.status(400).json({ errors: ["La contraseña debe tener al menos 8 caracteres"] }); return
  }

  if (!consumePasswordCode(resolvedEmail, code)) {
    res.status(400).json({ errors: ["Código inválido o expirado"] }); return
  }

  const ok = await updateAuthIdentityPassword(req.scope, resolvedEmail, newPassword)
  if (!ok) { res.status(500).json({ errors: ["No se pudo actualizar la contraseña"] }); return }

  res.json({ success: true })
}
