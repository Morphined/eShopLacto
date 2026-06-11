/**
 * GET  /api/store/lactolife/push  → devuelve la VAPID public key (sin auth)
 * POST /api/store/lactolife/push  → guarda suscripción push del cliente autenticado
 * DELETE /api/store/lactolife/push → elimina suscripción (logout)
 */

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { bearerToken, verifyJwt, getCustomerById } from "../../../../lib/lactolife-auth-v2"
import { saveSubscription, removeSubscription, getVapidPublicKey } from "../../../../lib/lactolife-push"

// GET  → devuelve la VAPID public key para que el frontend pueda suscribirse
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ vapidPublicKey: getVapidPublicKey() })
}

// POST → guarda suscripción push asociada al cliente
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const token = bearerToken(req.headers as any)
  if (!token) { res.status(401).json({ message: "No autorizado" }); return }

  const payload = verifyJwt(req.scope, token)
  if (!payload) { res.status(401).json({ message: "Token inválido" }); return }

  const customer = await getCustomerById(req.scope, payload.actor_id)
  if (!customer) { res.status(401).json({ message: "Cliente no encontrado" }); return }

  const { subscription } = req.body as { subscription: any }
  if (!subscription?.endpoint || !subscription?.keys) {
    res.status(422).json({ message: "Suscripción inválida" }); return
  }

  saveSubscription(customer.id, subscription)
  res.json({ ok: true })
}

// DELETE → elimina suscripción (al cerrar sesión)
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const token = bearerToken(req.headers as any)
  if (!token) { res.status(401).json({ message: "No autorizado" }); return }

  const payload = verifyJwt(req.scope, token)
  if (!payload) { res.status(401).json({ message: "Token inválido" }); return }

  removeSubscription(payload.actor_id)
  res.json({ ok: true })
}
