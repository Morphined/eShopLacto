import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/utils"
import jwt from "jsonwebtoken"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const { password } = req.body as any

  const adminPassword = process.env.ADMIN_PASSWORD
  if (!adminPassword) {
    res.status(500).json({ error: "Panel no configurado" }); return
  }

  if (!password || password !== adminPassword) {
    res.status(401).json({ error: "Contraseña incorrecta" }); return
  }

  const cfg = (req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE) as any)
  const secret = cfg.projectConfig.http.jwtSecret as string

  const token = jwt.sign({ role: "admin" }, secret, { expiresIn: "12h" })
  res.json({ token })
}
