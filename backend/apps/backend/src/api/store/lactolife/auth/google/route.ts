// Google OAuth - inicia el flujo de autorización
// GET /store/lactolife/auth/google → redirige a Google

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const clientId = process.env.GOOGLE_CLIENT_ID
  if (!clientId) {
    res.status(503).json({ errors: ["Google OAuth no está configurado"] })
    return
  }

  const storeUrl = process.env.STORE_URL || "https://tienda.lactolife.com"
  const redirectUri = `${storeUrl}/api/store/lactolife/auth/google/callback`

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    access_type: "offline",
    prompt: "select_account",
  })

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`)
}
