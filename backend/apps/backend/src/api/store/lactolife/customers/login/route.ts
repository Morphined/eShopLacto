import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  authenticateEmailPass,
  getCustomerById,
  issueJwt,
  publicCustomer,
} from "../../../../../lib/lactolife-auth-v2"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { email, password } = req.body as any

  const { authIdentity, error } = await authenticateEmailPass(req.scope, email || "", password || "")
  if (error) { res.status(401).json({ errors: ["Correo o contraseña incorrectos"] }); return }

  const customerId = authIdentity.app_metadata?.customer_id
  if (!customerId) { res.status(401).json({ errors: ["Cuenta sin perfil asociado"] }); return }

  const customer = await getCustomerById(req.scope, customerId)
  if (!customer) { res.status(401).json({ errors: ["Cliente no encontrado"] }); return }

  const token = issueJwt(req.scope, customer.id, authIdentity.id)
  res.json({ customer: publicCustomer(customer), token })
}
