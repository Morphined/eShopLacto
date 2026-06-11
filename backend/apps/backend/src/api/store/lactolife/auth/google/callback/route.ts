import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import {
  createOAuthIdentity,
  createNativeCustomer,
  getCustomerById,
  issueJwt,
} from "../../../../../../lib/lactolife-auth-v2"
import { Modules } from "@medusajs/utils"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const code = req.query.code as string | undefined
  const storeUrl = process.env.STORE_URL || "https://tienda.lactolife.com"
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  const redirectUri = `${storeUrl}/api/store/lactolife/auth/google/callback`

  if (!code || !clientId || !clientSecret) {
    res.redirect(`${storeUrl}/?oauth_error=google_missing_config`); return
  }

  // 1. Intercambiar code → access_token
  let accessToken: string
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }).toString(),
    })
    const tokenData = await tokenRes.json() as any
    if (!tokenData.access_token) throw new Error(tokenData.error || "no access_token")
    accessToken = tokenData.access_token
  } catch { res.redirect(`${storeUrl}/?oauth_error=google_token`); return }

  // 2. Obtener perfil
  let profile: { email: string; name: string; sub: string }
  try {
    const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    profile = await profileRes.json() as any
    if (!profile.email) throw new Error("no email")
  } catch { res.redirect(`${storeUrl}/?oauth_error=google_profile`); return }

  const email = profile.email.toLowerCase().trim()

  // 3. Buscar si ya hay auth identity con Google para este email
  const authSvc = req.scope.resolve(Modules.AUTH) as any
  let authIdentity: any = null
  let customerId: string | null = null

  try {
    const [existing] = await authSvc.listAuthIdentities({
      provider_identities: { entity_id: email, provider: "google" },
    })
    authIdentity = existing ?? null
    customerId = authIdentity?.app_metadata?.customer_id ?? null
  } catch { /* no existe */ }

  // 4. Si no existe el cliente, crearlo
  if (!customerId) {
    // ¿Hay customer por email (registro previo con emailpass)?
    const customerSvc = req.scope.resolve(Modules.CUSTOMER) as any
    const [byEmail] = await customerSvc.listCustomers({ email }).catch(() => [[]])
    
    let customer: any
    if (byEmail) {
      customer = byEmail
    } else {
      customer = await createNativeCustomer(req.scope, {
        email,
        fullName: profile.name,
        oauthProvider: "google",
      })
    }
    customerId = customer.id

    authIdentity = await createOAuthIdentity(req.scope, "google", email, customerId!)
  }

  const customer = await getCustomerById(req.scope, customerId!)
  const token = issueJwt(req.scope, customerId!, authIdentity.id)

  // 5. Redirigir con JWT
  const needsProfile = !customer?.metadata || !(customer.metadata as any).address
  const redirectUrl = new URL(storeUrl)
  redirectUrl.searchParams.set("oauth_session", token)
  redirectUrl.searchParams.set("oauth_provider", "google")
  if (needsProfile) redirectUrl.searchParams.set("oauth_complete_profile", "1")

  res.redirect(redirectUrl.toString())
}
