// AvalPay notification webhook — receives POST from AvalPay when a PENDING
// transaction reaches a final state (APPROVED or REJECTED).
// AvalPay sends: { status, requestId, reference, signature }

import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { avalPayStatusToOrderStatus, getAvalPaySession } from "../../../../../../lib/lactolife-avalpay"
import { notifyLactolifeOrder } from "../../../../../../lib/lactolife-storage"
import {
  listNativeOrders,
  getNativeOrder,
  updateNativeOrderStatus,
  updateNativeOrderMetadata,
  markNativeOrderNotification,
  type LactolifeStatus,
} from "../../../../../../lib/lactolife-orders-v2"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = req.body as { requestId?: string | number; status?: { status?: string } }
  const requestId = body?.requestId ? String(body.requestId) : undefined

  console.log("[avalpay/notify] received:", JSON.stringify(body))

  if (!requestId) {
    res.status(200).json({ received: true }); return
  }

  try {
    const session = await getAvalPaySession(requestId)
    const avalpayStatus = session.status?.status || "PENDING"
    const newOrderStatus = avalPayStatusToOrderStatus(avalpayStatus) as LactolifeStatus

    const orders = await listNativeOrders(req.scope, 500)
    const order = orders.find((o: any) => o.avalPayRequestId === requestId)

    if (order) {
      const orderId = order.id as string
      await updateNativeOrderMetadata(req.scope, orderId, {
        avalpay_status:   avalpayStatus,
        lactolife_status: newOrderStatus,
      })
      await updateNativeOrderStatus(req.scope, orderId, newOrderStatus)

      if (newOrderStatus === "paid" && (order as any).notificationStatus !== "sent") {
        const updated = await getNativeOrder(req.scope, orderId)
        if (updated) {
          notifyLactolifeOrder(updated as any)
            .then((n) => markNativeOrderNotification(req.scope, orderId, n.skipped ? "skipped" : "sent"))
            .catch((e) => markNativeOrderNotification(req.scope, orderId, "failed",
              e instanceof Error ? e.message : "Unknown error"))
        }
      }
      console.log("[avalpay/notify] updated order:", orderId, "→", newOrderStatus)
    } else {
      console.log("[avalpay/notify] no order found for requestId:", requestId)
    }
  } catch (err) {
    console.error("[avalpay/notify] error:", err)
  }

  // Always return 200 so AvalPay doesn't retry
  res.status(200).json({ received: true })
}
