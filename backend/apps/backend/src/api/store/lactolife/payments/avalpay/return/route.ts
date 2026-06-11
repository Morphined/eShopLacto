// AvalPay returnUrl handler — migrado a OrderModule nativo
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

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const storeUrl = process.env.STORE_URL || "https://tienda.lactolife.com"

  console.log("[avalpay/return] query params:", JSON.stringify(req.query))

  // AvalPay does NOT append requestId to returnUrl — we pass orderId ourselves
  const orderId = req.query.orderId as string | undefined
  if (!orderId) {
    console.log("[avalpay/return] no orderId — redirecting to store")
    res.redirect(storeUrl)
    return
  }

  let avalpayStatus = "PENDING"

  try {
    // Get the order to find its avalpay_request_id
    const order = await getNativeOrder(req.scope, orderId)
    console.log("[avalpay/return] order found:", order?.id, "avalPayRequestId:", (order as any)?.avalPayRequestId)

    if (order && (order as any).avalPayRequestId) {
      const requestId = (order as any).avalPayRequestId as string
      const session = await getAvalPaySession(requestId)
      avalpayStatus = session.status?.status || "PENDING"
      console.log("[avalpay/return] avalpay status:", avalpayStatus)

      const newStatus = avalPayStatusToOrderStatus(avalpayStatus) as LactolifeStatus
      await updateNativeOrderMetadata(req.scope, orderId, {
        avalpay_status:   avalpayStatus,
        lactolife_status: newStatus,
      })
      await updateNativeOrderStatus(req.scope, orderId, newStatus)

      if (newStatus === "paid" && (order as any).notificationStatus !== "sent") {
        const updated = await getNativeOrder(req.scope, orderId)
        if (updated) {
          notifyLactolifeOrder(updated as any)
            .then((n) => markNativeOrderNotification(req.scope, orderId!, n.skipped ? "skipped" : "sent"))
            .catch((e) => markNativeOrderNotification(req.scope, orderId!, "failed",
              e instanceof Error ? e.message : "Unknown error"))
        }
      }
    } else {
      console.log("[avalpay/return] order not found or no avalPayRequestId")
    }
  } catch (err) {
    console.error("[avalpay/return] error:", err)
  }

  const mpStatus =
    avalpayStatus === "APPROVED"     ? "success"  :
    avalpayStatus === "PENDING" ||
    avalpayStatus === "PENDING_VALIDATION" ? "pending" : "failure"

  const redirectUrl = new URL(storeUrl)
  redirectUrl.searchParams.set("mp_status", mpStatus)
  redirectUrl.searchParams.set("order", orderId)
  res.redirect(redirectUrl.toString())
}
