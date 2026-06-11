import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/utils"
import { generatePasswordCode } from "../../../../../lib/lactolife-auth-v2"
import { sendPasswordCode } from "../../../../../lib/lactolife-storage"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { email } = req.body as any
  if (!email) { res.status(400).json({ errors: ["email requerido"] }); return }

  const normalEmail = String(email).trim().toLowerCase()

  // Verificar que el email existe en CustomerModule
  const customerSvc = req.scope.resolve(Modules.CUSTOMER) as any
  const [customer] = await customerSvc.listCustomers({ email: normalEmail }).catch(() => [[]])

  // Siempre responder igual (no revelar si existe)
  if (customer) {
    const code = generatePasswordCode(normalEmail)
    sendPasswordCode(normalEmail, code).catch((err) =>
      console.error("[password-change] email send failed:", err)
    )
  }

  res.json({ sent: true })
}
