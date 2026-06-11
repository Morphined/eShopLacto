// MercadoPago IPN / webhook endpoint — migrado a OrderModule nativo
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMpPayment, mpStatusToOrderStatus } from "../../../../../../lib/lactolife-mercadopago"
import { notifyLactolifeOrder } from "../../../../../../lib/lactolife-storage"
import {
  getNativeOrder,
  updateNativeOrderStatus,
  updateNativeOrderMetadata,
  markNativeOrderNotification,
  type LactolifeStatus,
} from "../../../../../../lib/lactolife-orders-v2"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.body as Record<string, unknown>
  const topic = (body.type as string) || (req.query.topic as string)
  const resourceId =
    (body.data as any)?.id ||
    (req.query.id as string) ||
    (req.query["data.id"] as string)

  if (topic !== "payment" || !resourceId) {
    res.status(200).json({ received: true })
    return
  }

  let payment: Awaited<ReturnType<typeof getMpPayment>>
  try {
    payment = await getMpPayment(String(resourceId))
  } catch (err) {
    const message = err instanceof Error ? err.message : "fetch error"
    console.error(`[mp-webhook] Could not fetch payment ${resourceId}: ${message}`)
    res.status(200).json({ error: message })
    return
  }

  const orderId = payment.external_reference
  if (!orderId) { res.status(200).json({ received: true }); return }

  const newStatus = mpStatusToOrderStatus(payment.status) as LactolifeStatus
  await updateNativeOrderMetadata(req.scope, orderId, {
    mp_payment_id:    String(payment.id),
    lactolife_status: newStatus,
  })
  await updateNativeOrderStatus(req.scope, orderId, newStatus)

  if (newStatus === "paid") {
    const order = await getNativeOrder(req.scope, orderId)
    if (order) {
      notifyLactolifeOrder(order as any)
        .then((n) => markNativeOrderNotification(req.scope, orderId, n.skipped ? "skipped" : "sent"))
        .catch((e) => markNativeOrderNotification(req.scope, orderId, "failed",
          e instanceof Error ? e.message : "Unknown error"))
    }
  }

  res.status(200).json({ received: true, orderId, status: newStatus })
}
