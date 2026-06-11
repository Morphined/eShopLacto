// AvalPay (PlacetoPay / Evertec) Webcheckout integration
// Docs: https://docs.placetopay.dev/checkout

import { createHash } from "node:crypto"

function config() {
  const baseUrl = process.env.AVALPAY_BASE_URL
  const login = process.env.AVALPAY_LOGIN
  const secretKey = process.env.AVALPAY_SECRET_KEY
  if (!baseUrl || !login || !secretKey) {
    throw new Error("AvalPay no está configurado (AVALPAY_BASE_URL, AVALPAY_LOGIN, AVALPAY_SECRET_KEY)")
  }
  return { baseUrl, login, secretKey }
}

function buildAuth(login: string, secretKey: string) {
  const seed = new Date().toISOString()
  const nonce = Math.random().toString(36).substring(2)
  const raw = nonce + seed + secretKey
  const tranKey = createHash("sha256").update(raw).digest("base64")
  const nonceB64 = Buffer.from(nonce).toString("base64")
  return { login, tranKey, seed, nonce: nonceB64 }
}

export type AvalPaySessionInput = {
  orderId: string
  description: string
  amount: number
  currency: "COP"
  taxableBase?: number  // base gravada (sin IVA)
  vat?: number          // valor del IVA
  buyerName: string
  buyerLastName?: string
  buyerEmail: string
  buyerPhone?: string
  buyerDocument?: string
  buyerDocumentType?: string
  returnUrl: string
  cancelUrl: string
  notificationUrl?: string
  ipAddress?: string
  userAgent?: string
}

export type AvalPaySessionResult = {
  requestId: string
  processUrl: string
  status: string
}

export async function createAvalPaySession(
  input: AvalPaySessionInput
): Promise<AvalPaySessionResult> {
  const { baseUrl, login, secretKey } = config()
  const auth = buildAuth(login, secretKey)

  const body = {
    locale: "es_CO",
    auth,
    payment: {
      reference: input.orderId,
      description: input.description,
      amount: {
        currency: input.currency,
        total: input.amount,
        ...(input.vat && input.taxableBase ? {
          taxes: [{ kind: "IVA", amount: input.vat, base: input.taxableBase }],
        } : {}),
      },
    },
    buyer: {
      name:    input.buyerName,
      surname: input.buyerLastName || ".",
      email:   input.buyerEmail,
      ...(input.buyerPhone ? { mobile: input.buyerPhone } : {}),
      ...(input.buyerDocument
        ? {
            document: input.buyerDocument,
            documentType: input.buyerDocumentType || "CC",
          }
        : {}),
    },
    returnUrl: input.returnUrl,
    cancelUrl: input.cancelUrl,
    ...(input.notificationUrl ? { notificationUrl: input.notificationUrl } : {}),
    ipAddress: input.ipAddress || "127.0.0.1",
    userAgent: input.userAgent || "Lactolife-Tienda/1.0",
    expiration: new Date(Date.now() + 30 * 60 * 1000).toISOString(), // 30 min
  }

  const res = await fetch(`${baseUrl}/api/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`AvalPay session error ${res.status}: ${text}`)
  }

  const data = (await res.json()) as {
    status: { status: string; message?: string }
    requestId?: string
    processUrl?: string
  }

  if (data.status?.status !== "OK" || !data.requestId || !data.processUrl) {
    throw new Error(
      `AvalPay session failed: ${data.status?.message || JSON.stringify(data.status)}`
    )
  }

  return {
    requestId: String(data.requestId),
    processUrl: data.processUrl,
    status: data.status.status,
  }
}

export async function getAvalPaySession(requestId: string) {
  const { baseUrl, login, secretKey } = config()
  const auth = buildAuth(login, secretKey)

  const res = await fetch(`${baseUrl}/api/session/${requestId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ auth }),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`AvalPay query error ${res.status}: ${text}`)
  }

  const data = (await res.json()) as {
    status: { status: string; message?: string }
    payment?: Array<{ status: { status: string }; paymentMethod?: string }>
    request?: { payment?: { reference?: string } }
  }

  return data
}

// Map AvalPay session status to our internal order status
export function avalPayStatusToOrderStatus(status: string): string {
  switch (status) {
    case "APPROVED":
      return "paid"
    case "REJECTED":
    case "FAILED":
      return "payment_failed"
    case "PENDING":
    case "PENDING_VALIDATION":
    default:
      return "pending_payment"
  }
}
