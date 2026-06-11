// Facebook OAuth callback — migrado a Medusa native (CustomerModule + AuthModule)
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/utils"
import {
  createOAuthIdentity,
  createNativeCustomer,
  getCustomerById,
  issueJwt,
} from "../../../../../../lib/lactolife-auth-v2"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const code = req.query.code as string | undefined
  const storeUrl = process.env.STORE_URL || "https://tienda.lactolife.com"
  const appId = process.env.FACEBOOK_APP_ID
  const appSecret = process.env.FACEBOOK_APP_SECRET
  const redirectUri = `${storeUrl}/api/store/lactolife/auth/facebook/callback`

  if (!code || !appId || !appSecret) {
    res.redirect(`${storeUrl}/?oauth_error=facebook_missing_config`); return
  }

  // 1. Intercambiar code → access_token
  let accessToken: string
  try {
    const tokenParams = new URLSearchParams({
      client_id: appId,
      client_secret: appSecret,
      redirect_uri: redirectUri,
      code,
    })
    const tokenRes = await fetch(
      `https://graph.facebook.com/v18.0/oauth/access_token?${tokenParams.toString()}`
    )
    const tokenData = await tokenRes.json() as any
    if (!tokenData.access_token) throw new Error(tokenData.error?.message || "no access_token")
    accessToken = tokenData.access_token
  } catch { res.redirect(`${storeUrl}/?oauth_error=facebook_token`); return }

  // 2. Obtener perfil
  let profile: { id: string; name: string; email?: string }
  try {
    const profileRes = await fetch(
      `https://graph.facebook.com/me?fields=id,name,email&access_token=${accessToken}`
    )
    profile = await profileRes.json() as any
    if (!profile.id) throw new Error("no profile id")
  } catch { res.redirect(`${storeUrl}/?oauth_error=facebook_profile`); return }

  // Facebook puede no entregar email → derivamos uno del ID
  const email = (profile.email || `fb_${profile.id}@facebook.lactolife.local`).toLowerCase().trim()

  // 3. Buscar auth identity existente para Facebook
  const authSvc = req.scope.resolve(Modules.AUTH) as any
  let authIdentity: any = null
  let customerId: string | null = null

  try {
    const [existing] = await authSvc.listAuthIdentities({
      provider_identities: { entity_id: email, provider: "facebook" },
    })
    authIdentity = existing ?? null
    customerId = authIdentity?.app_metadata?.customer_id ?? null
  } catch { /* no existe */ }

  // 4. Si no hay customer, crear o vincular
  if (!customerId) {
    const customerSvc = req.scope.resolve(Modules.CUSTOMER) as any
    const [byEmail] = await customerSvc.listCustomers({ email }).catch(() => [[]])

    let customer: any
    if (byEmail) {
      customer = byEmail
    } else {
      customer = await createNativeCustomer(req.scope, {
        email,
        fullName: profile.name,
        oauthProvider: "facebook",
      })
    }
    customerId = customer.id
    authIdentity = await createOAuthIdentity(req.scope, "facebook", email, customerId!)
  }

  const customer = await getCustomerById(req.scope, customerId!)
  const token = issueJwt(req.scope, customerId!, authIdentity.id)

  // 5. Redirigir con JWT
  const needsProfile = !customer?.metadata || !(customer.metadata as any).address
  const redirectUrl = new URL(storeUrl)
  redirectUrl.searchParams.set("oauth_session", token)
  redirectUrl.searchParams.set("oauth_provider", "facebook")
  if (needsProfile) redirectUrl.searchParams.set("oauth_complete_profile", "1")

  res.redirect(redirectUrl.toString())
}
