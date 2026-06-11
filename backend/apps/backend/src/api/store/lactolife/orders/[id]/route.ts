import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { notifyLactolifeOrder } from "../../../../../lib/lactolife-storage"
import {
  getNativeOrder,
  updateNativeOrderStatus,
  markNativeOrderNotification,
  type LactolifeStatus,
} from "../../../../../lib/lactolife-orders-v2"
import { sendOrderPush } from "../../../../../lib/lactolife-push"

const allowedStatuses = new Set<LactolifeStatus>([
  "pending_payment", "paid", "preparing", "sent", "cancelled",
])

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const order = await getNativeOrder(req.scope, req.params.id)
  if (!order) { res.status(404).json({ message: "Order not found" }); return }
  res.json({ order })
}

export async function PATCH(req: MedusaRequest, res: MedusaResponse) {
  const body = req.body as { status?: string; resendNotification?: boolean }
  let order = await getNativeOrder(req.scope, req.params.id)
  if (!order) { res.status(404).json({ message: "Order not found" }); return }

  if (body.status) {
    if (!allowedStatuses.has(body.status as LactolifeStatus)) {
      res.status(422).json({ errors: ["status is invalid"] }); return
    }
    order = await updateNativeOrderStatus(req.scope, req.params.id, body.status as LactolifeStatus) || order

    // Enviar push notification al cliente si tiene suscripción
    const customerId = (order as any)?.customerId || (order as any)?.customer_id
    if (customerId) {
      const orderId = (order as any)?.id || req.params.id
      sendOrderPush(customerId, orderId, body.status).catch(() => {/* fire-and-forget */})
    }
  }

  if (body.resendNotification && order) {
    try {
      const notification = await notifyLactolifeOrder(order as any)
      await markNativeOrderNotification(req.scope, req.params.id, notification.skipped ? "skipped" : "sent")
    } catch (error) {
      await markNativeOrderNotification(req.scope, req.params.id, "failed",
        error instanceof Error ? error.message : "Unknown error")
    }
    order = await getNativeOrder(req.scope, req.params.id) || order
  }

  res.json({ order })
}
