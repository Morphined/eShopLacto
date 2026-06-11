// MercadoPago Checkout Pro integration via REST API (no SDK dependency)

const MP_API = "https://api.mercadopago.com"

export type MpPreferenceItem = {
  id: string
  title: string
  description?: string
  quantity: number
  unit_price: number
  currency_id: "COP"
}

export type MpPreferenceInput = {
  orderId: string
  items: MpPreferenceItem[]
  shipping: number
  payer: {
    name: string
    email: string
    phone?: string
    identification?: { type: string; number: string }
    address?: { street_name: string; city: string }
  }
  backUrls: {
    success: string
    failure: string
    pending: string
  }
}

export type MpPreferenceResult = {
  id: string
  init_point: string
  sandbox_init_point: string
}

function accessToken() {
  const token = process.env.MP_ACCESS_TOKEN
  if (!token) throw new Error("MP_ACCESS_TOKEN is not configured")
  return token
}

export function mpSandboxMode() {
  return process.env.MP_SANDBOX === "true"
}

export async function createMpPreference(input: MpPreferenceInput): Promise<MpPreferenceResult> {
  const token = accessToken()

  const notificationUrl = process.env.MP_WEBHOOK_URL

  const body: Record<string, unknown> = {
    external_reference: input.orderId,
    items: input.items,
    payer: input.payer,
    back_urls: input.backUrls,
    auto_return: "approved",
    statement_descriptor: "LACTOLIFE",
    binary_mode: false,
  }

  if (input.shipping > 0) {
    body.shipments = {
      cost: input.shipping,
      mode: "not_specified",
    }
  }

  if (notificationUrl) {
    body.notification_url = notificationUrl
  }

  const res = await fetch(`${MP_API}/checkout/preferences`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`MercadoPago preference error ${res.status}: ${text}`)
  }

  const data = (await res.json()) as MpPreferenceResult
  return data
}

export async function getMpPayment(paymentId: string) {
  const token = accessToken()

  const res = await fetch(`${MP_API}/v1/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${token}` },
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`MercadoPago payment fetch error ${res.status}: ${text}`)
  }

  return res.json() as Promise<{
    id: number
    status: string
    external_reference: string
    transaction_amount: number
    status_detail: string
  }>
}

export function buildMpItems(
  lines: Array<{ productId: string; name: string; variant: string; quantity: number; unitPrice: number }>
): MpPreferenceItem[] {
  return lines.map((line) => ({
    id: line.productId,
    title: line.name,
    description: line.variant,
    quantity: line.quantity,
    unit_price: line.unitPrice,
    currency_id: "COP",
  }))
}

// Map MercadoPago payment status to our internal order status
export function mpStatusToOrderStatus(mpStatus: string): string {
  switch (mpStatus) {
    case "approved":
      return "paid"
    case "rejected":
    case "cancelled":
      return "payment_failed"
    case "in_process":
    case "pending":
    default:
      return "pending_payment"
  }
}
