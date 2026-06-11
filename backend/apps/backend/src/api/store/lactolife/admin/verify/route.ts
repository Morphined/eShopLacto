import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/utils"
import jwt from "jsonwebtoken"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const auth = req.headers.authorization as string | undefined
  const token = String(auth || "").replace(/^Bearer\s+/i, "").trim()

  if (!token) { res.status(401).json({ error: "Sin token" }); return }

  const cfg = (req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE) as any)
  const secret = cfg.projectConfig.http.jwtSecret as string

  try {
    const payload = jwt.verify(token, secret) as any
    if (payload.role !== "admin") throw new Error("not admin")
    res.json({ ok: true })
  } catch {
    res.status(401).json({ error: "Token inválido o expirado" })
  }
}
