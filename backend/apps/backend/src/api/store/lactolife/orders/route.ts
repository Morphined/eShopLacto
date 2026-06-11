import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { bearerToken, verifyJwt, getCustomerById } from "../../../../lib/lactolife-auth-v2"
import { createAvalPaySession, getAvalPaySession } from "../../../../lib/lactolife-avalpay"
import { buildMpItems, createMpPreference, mpSandboxMode } from "../../../../lib/lactolife-mercadopago"
import { calculateLactolifeOrder, type LactolifeOrderPayload } from "../../../../lib/lactolife-order"
import { notifyLactolifeOrder } from "../../../../lib/lactolife-storage"
import {
  createNativeOrder,
  listNativeOrders,
  markNativeOrderNotification,
  updateNativeOrderMetadata,
} from "../../../../lib/lactolife-orders-v2"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  // ?mine=1 → return only the authenticated customer's orders
  if (req.query.mine === "1") {
    const token = bearerToken(req.headers as any)
    const jwtPayload = token ? verifyJwt(req.scope, token) : null
    const customer = jwtPayload ? await getCustomerById(req.scope, jwtPayload.actor_id) : null
    if (!customer) {
      res.status(401).json({ errors: ["authentication required"] })
      return
    }
    const all = await listNativeOrders(req.scope, 500)
    const mine = all.filter((o: any) => o.customerId === customer.id)
    res.json({ orders: mine })
    return
  }
  const limit = Number(req.query.limit || 50)
  const orders = await listNativeOrders(req.scope, limit)
  res.json({ orders })
}

export async function POST(req: MedusaRequest<LactolifeOrderPayload>, res: MedusaResponse) {
  // ── Autenticación (JWT nativo) ────────────────────────────────────────────
  const token = bearerToken(req.headers as any)
  const jwtPayload = token ? verifyJwt(req.scope, token) : null
  const nativeCustomer = jwtPayload ? await getCustomerById(req.scope, jwtPayload.actor_id) : null

  if (!nativeCustomer) {
    res.status(401).json({ errors: ["authentication required"] })
    return
  }

  const m: any = nativeCustomer.metadata || {}
  const rawFullName = nativeCustomer.first_name ?? ""
  const nameParts   = rawFullName.trim().split(/\s+/)
  const firstName   = nameParts[0] || rawFullName
  const lastName    = nameParts.length > 1 ? nameParts.slice(1).join(" ") : ""
  const customer = {
    id:           nativeCustomer.id,
    email:        nativeCustomer.email ?? "",
    fullName:     rawFullName,
    firstName,
    lastName,
    phone:        nativeCustomer.phone ?? "",
    customerType: m.customerType ?? "",
    idType:       m.idType ?? "",
    idNumber:     m.idNumber ?? "",
    address:      m.address ?? "",
    cityZone:     m.cityZone ?? "",
    branch:       m.branch ?? "",
  }

  // ── Calcular y validar el pedido ──────────────────────────────────────────
  const result = calculateLactolifeOrder({ ...req.body, customer })

  if (!result.valid) {
    res.status(422).json({ errors: result.errors })
    return
  }

  const notifyTo: string[] = process.env.ORDER_NOTIFY_TO
    ? [process.env.ORDER_NOTIFY_TO]
    : []

  // ── Bloquear doble pago AvalPay ANTES de crear el pedido ─────────────────
  if (req.body.paymentMethod === "avalpay") {
    const existing = await listNativeOrders(req.scope, 500)
    const pending = existing.find((o: any) =>
      o.customerId === nativeCustomer.id &&
      o.paymentMethod === "avalpay" &&
      (o.status === "pending_payment")
    )
    if (pending) {
      // Verify actual status with AvalPay before blocking (stale pending_payment orders
      // happen when cancelUrl or rejection bypasses the return handler)
      let reallyPending = true
      if (pending.avalPayRequestId) {
        try {
          const session = await getAvalPaySession(pending.avalPayRequestId as string)
          const realStatus = session.status?.status || "PENDING"
          if (realStatus !== "PENDING" && realStatus !== "PENDING_VALIDATION") {
            // Not actually pending — auto-resolve the stale order
            const resolvedStatus = realStatus === "APPROVED" ? "paid" : "cancelled"
            await updateNativeOrderMetadata(req.scope, pending.id as string, {
              avalpay_status:   realStatus,
              lactolife_status: resolvedStatus,
            })
            reallyPending = false
          }
        } catch {
          // If we can't verify, play it safe and block
        }
      }
      if (reallyPending) {
        res.status(409).json({
          errors: [
            `Tu pedido ${pending.id} con AvalPay está pendiente de confirmación. ` +
            `Por favor espera unos minutos o contáctanos a info@lactolife.com.`
          ]
        })
        return
      }
    }
  }

  // ── Guardar en OrderModule nativo ─────────────────────────────────────────
  const lines = result.order.lines as any[]
  const order = await createNativeOrder(req.scope, {
    orderId:       result.order.id,
    paymentMethod: req.body.paymentMethod,
    customer,
    lines,
    summary:       result.order.summary as any,
    notifyTo,
    payload:       req.body,
  })

  const storeUrl = process.env.STORE_URL || "https://tienda.lactolife.com"

  // ── MercadoPago ───────────────────────────────────────────────────────────
  if (req.body.paymentMethod === "mercadopago") {
    try {
      if (!process.env.MP_ACCESS_TOKEN) {
        res.status(503).json({ errors: ["MercadoPago no está configurado."] })
        return
      }
      const preference = await createMpPreference({
        orderId: order.id as string,
        items: buildMpItems(lines),
        shipping: result.order.summary.shipping,
        payer: {
          name:           customer.fullName,
          email:          customer.email,
          phone:          customer.phone ? { area_code: "", number: customer.phone } as any : undefined,
          identification: customer.idNumber ? { type: customer.idType, number: customer.idNumber } : undefined,
          address:        customer.address ? { street_name: customer.address, city: customer.cityZone } : undefined,
        },
        backUrls: {
          success: `${storeUrl}/?mp_status=success&order=${order.id}`,
          failure: `${storeUrl}/?mp_status=failure&order=${order.id}`,
          pending: `${storeUrl}/?mp_status=pending&order=${order.id}`,
        },
      })

      await updateNativeOrderMetadata(req.scope, order.id as string, {
        mp_preference_id: preference.id,
      })

      const checkoutUrl = mpSandboxMode() ? preference.sandbox_init_point : preference.init_point
      res.status(201).json({ order, checkout_url: checkoutUrl, notification: { status: "pending" } })
    } catch (err) {
      const message = err instanceof Error ? err.message : "MercadoPago error"
      res.status(502).json({ errors: [`No se pudo iniciar el pago con MercadoPago: ${message}`] })
    }
    return
  }

  // ── AvalPay (PSE) ─────────────────────────────────────────────────────────
  if (req.body.paymentMethod === "avalpay") {
    try {
      if (!process.env.AVALPAY_LOGIN) {
        res.status(503).json({ errors: ["AvalPay no está configurado."] })
        return
      }
      const session = await createAvalPaySession({
        orderId:           order.id as string,
        description:       `Pedido Lactolife ${order.id}`,
        amount:            result.order.summary.total,
        currency:          "COP",
        taxableBase:       result.order.summary.taxableBase,
        vat:               result.order.summary.vat,
        buyerName:         customer.firstName,
        buyerLastName:     customer.lastName,
        buyerEmail:        customer.email,
        buyerPhone:        customer.phone,
        buyerDocument:     customer.idNumber,
        buyerDocumentType: customer.idType === "NIT" ? "NIT" : "CC",
        returnUrl:         `${storeUrl}/api/store/lactolife/payments/avalpay/return?orderId=${order.id}`,
        cancelUrl:         `${storeUrl}/api/store/lactolife/payments/avalpay/return?orderId=${order.id}`,
        notificationUrl:   `${storeUrl}/api/store/lactolife/payments/avalpay/notify`,
        ipAddress:         (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.socket.remoteAddress || "127.0.0.1",
        userAgent:         req.headers["user-agent"] as string,
      })

      await updateNativeOrderMetadata(req.scope, order.id as string, {
        avalpay_request_id: session.requestId,
        avalpay_status:     "PENDING",
      })

      res.status(201).json({ order, checkout_url: session.processUrl, notification: { status: "pending" } })
    } catch (err) {
      const message = err instanceof Error ? err.message : "AvalPay error"
      res.status(502).json({ errors: [`No se pudo iniciar el pago con AvalPay: ${message}`] })
    }
    return
  }

  // Método de pago no reconocido
  res.status(422).json({ errors: ["Método de pago no válido. Use 'mercadopago' o 'avalpay'."] })
}
