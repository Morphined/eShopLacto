import products from "../data/lactolife-products.json"

export type LactolifeCartItem = {
  productId: string
  variant: string
  quantity: number
}

export type LactolifeCustomer = {
  customerType: string
  fullName: string
  idType: string
  idNumber: string
  email: string
  phone: string
  address: string
  cityZone: string
  branch?: string
}

export type LactolifeOrderPayload = {
  customer: LactolifeCustomer
  items: LactolifeCartItem[]
  paymentMethod: "avalpay" | "mercadopago" | "transferencia"
}

const allowedZones = new Set(["bogota", "chia", "cajica", "sopo", "briceno", "tocancipa"])
const paymentMethods = new Set(["avalpay", "mercadopago", "transferencia"])
const catalog = products as Array<{
  id: string
  name: string
  category: string
  taxLabel: string
  variants: { label: string; price: number }[]
}>

function zoneKey(value: string) {
  return value
    .replace(/\u00c3\u00a1/g, "a")
    .replace(/\u00c3\u00ad/g, "i")
    .replace(/\u00c3\u00b3/g, "o")
    .replace(/\u00c3\u00b1/g, "n")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "")
}

export function shippingFor(subtotal: number) {
  if (!subtotal) return 0
  return subtotal >= 150000 ? 0 : 7500
}

function orderRecipients() {
  const configured = process.env.ORDER_NOTIFY_TO
  if (!configured) {
    return ["info@lactolife.com", "facturador@lactolife.com"]
  }

  return configured
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export function calculateLactolifeOrder(payload: LactolifeOrderPayload) {
  const errors: string[] = []

  if (!payload?.customer) errors.push("customer is required")
  if (!Array.isArray(payload?.items) || !payload.items.length) errors.push("items are required")
  if (!paymentMethods.has(payload?.paymentMethod)) errors.push("paymentMethod is invalid")

  const customer = payload?.customer || ({} as LactolifeCustomer)
  const requiredCustomerFields: Array<keyof LactolifeCustomer> = [
    "customerType",
    "fullName",
    "idType",
    "idNumber",
    "email",
    "phone",
    "address",
    "cityZone",
  ]

  requiredCustomerFields.forEach((field) => {
    if (!String(customer[field] || "").trim()) {
      errors.push(`${field} is required`)
    }
  })

  if (customer.cityZone && !allowedZones.has(zoneKey(customer.cityZone))) {
    errors.push("cityZone is outside the delivery coverage")
  }

  const lines = (payload.items || []).flatMap((item) => {
    const product = catalog.find((entry) => entry.id === item.productId)
    if (!product) {
      errors.push(`product not found: ${item.productId}`)
      return []
    }

    const variant = product.variants.find((entry) => entry.label === item.variant)
    if (!variant) {
      errors.push(`variant not found: ${item.productId} / ${item.variant}`)
      return []
    }

    const quantity = Number(item.quantity)
    if (!Number.isInteger(quantity) || quantity < 1) {
      errors.push(`quantity is invalid: ${item.productId}`)
      return []
    }

    const lineTotal = variant.price * quantity
    return [
      {
        productId: product.id,
        name: product.name,
        category: product.category,
        taxLabel: product.taxLabel,
        variant: variant.label,
        unitPrice: variant.price,
        quantity,
        lineTotal,
      },
    ]
  })

  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0)
  if (subtotal > 0 && subtotal < 120000) {
    errors.push("minimum order total is 120000 COP")
  }

  const tax = lines.reduce(
    (summary, line) => {
      if (line.taxLabel === "IVA incluido") {
        const base = Math.round(line.lineTotal / 1.19)
        summary.taxableBase += base
        summary.vat += line.lineTotal - base
      } else {
        summary.taxFree += line.lineTotal
      }
      return summary
    },
    { taxFree: 0, taxableBase: 0, vat: 0 }
  )

  const shipping = shippingFor(subtotal)

  return {
    valid: errors.length === 0,
    errors,
    order: {
      id: `ll_${Date.now()}`,
      status: "pending_payment",
      paymentMethod: payload.paymentMethod,
      customer,
      lines,
      summary: {
        subtotal,
        shipping,
        total: subtotal + shipping,
        ...tax,
      },
      createdAt: new Date().toISOString(),
      notifyTo: orderRecipients(),
    },
  }
}
