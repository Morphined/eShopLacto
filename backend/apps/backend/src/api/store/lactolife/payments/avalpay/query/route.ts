// AvalPay session query endpoint — migrado a OrderModule nativo
// Usado por el cronjob para verificar pagos pendientes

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
  const { requestId } = req.body as { requestId?: string }

  if (!requestId) {
    res.status(422).json({ errors: ["requestId is required"] }); return
  }

  let session: Awaited<ReturnType<typeof getAvalPaySession>>
  try {
    session = await getAvalPaySession(requestId)
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : "AvalPay query failed" }); return
  }

  const avalpayStatus = session.status?.status || "PENDING"
  const newOrderStatus = avalPayStatusToOrderStatus(avalpayStatus) as LactolifeStatus

  // Buscar pedido por avalpay_request_id en metadata
  const orders = await listNativeOrders(req.scope, 500)
  const order = orders.find((o: any) => o.avalPayRequestId === requestId)

  if (order && (order as any).status !== newOrderStatus) {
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
  }

  res.json({
    requestId,
    avalpayStatus,
    orderStatus: newOrderStatus,
    orderId: order?.id || null,
  })
}
