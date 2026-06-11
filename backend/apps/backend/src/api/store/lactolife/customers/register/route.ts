import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  registerEmailPass,
  createNativeCustomer,
  linkAuthIdentityToCustomer,
  issueJwt,
  publicCustomer,
} from "../../../../../lib/lactolife-auth-v2"

const REQUIRED = ["customerType","fullName","idType","idNumber","email","phone","address","cityZone"]

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.body as any
  const errors: string[] = []

  for (const field of REQUIRED) {
    if (!String(body[field] || "").trim()) errors.push(`${field} es requerido`)
  }
  if (!String(body.email || "").includes("@")) errors.push("email inválido")
  if (String(body.password || "").length < 8) errors.push("la contraseña debe tener al menos 8 caracteres")
  if (body.password !== body.passwordConfirm) errors.push("las contraseñas no coinciden")
  if (errors.length) { res.status(422).json({ errors }); return }

  const email = String(body.email).trim().toLowerCase()

  // 1. Crear auth identity con emailpass
  const { authIdentity, error } = await registerEmailPass(req.scope, email, body.password)
  if (error) {
    res.status(422).json({ errors: [error === "Identity with email already exists" ? "El correo ya está registrado" : error] })
    return
  }

  // 2. Crear customer en CustomerModule
  const customer = await createNativeCustomer(req.scope, {
    email,
    fullName: body.fullName,
    phone: body.phone,
    customerType: body.customerType,
    idType: body.idType,
    idNumber: body.idNumber,
    address: body.address,
    cityZone: body.cityZone,
    branch: body.branch || "",
  })

  // 3. Vincular auth identity → customer
  await linkAuthIdentityToCustomer(req.scope, authIdentity.id, customer.id)

  // 4. Emitir JWT
  const token = issueJwt(req.scope, customer.id, authIdentity.id)

  res.status(201).json({ customer: publicCustomer(customer), token })
}
