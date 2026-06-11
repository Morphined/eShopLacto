// Facebook OAuth - inicia el flujo de autorización
// GET /store/lactolife/auth/facebook → redirige a Facebook

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const clientId = process.env.FACEBOOK_APP_ID
  if (!clientId) {
    res.status(503).json({ errors: ["Facebook OAuth no está configurado"] })
    return
  }

  const storeUrl = process.env.STORE_URL || "https://tienda.lactolife.com"
  const redirectUri = `${storeUrl}/api/store/lactolife/auth/facebook/callback`

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "email,public_profile",
    response_type: "code",
  })

  res.redirect(`https://www.facebook.com/v18.0/dialog/oauth?${params.toString()}`)
}
