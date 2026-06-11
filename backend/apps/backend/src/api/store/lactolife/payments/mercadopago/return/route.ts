// MercadoPago back_urls redirect handler — migrado a OrderModule nativo
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getMpPayment, mpStatusToOrderStatus } from "../../../../../../lib/lactolife-mercadopago"
import { updateNativeOrderMetadata, updateNativeOrderStatus, type LactolifeStatus } from "../../../../../../lib/lactolife-orders-v2"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const collectionStatus = req.query.collection_status as string | undefined
  const orderId = (req.query.external_reference || req.query.order) as string | undefined
  const paymentId = req.query.collection_id as string | undefined

  const storeUrl = process.env.STORE_URL || "https://tienda.lactolife.com"

  if (paymentId && orderId) {
    try {
      const payment = await getMpPayment(paymentId)
      const newStatus = mpStatusToOrderStatus(payment.status) as LactolifeStatus
      await updateNativeOrderMetadata(req.scope, orderId, {
        mp_payment_id:    paymentId,
        lactolife_status: newStatus,
      })
      await updateNativeOrderStatus(req.scope, orderId, newStatus)
    } catch {
      // Non-fatal: el webhook es la fuente autoritativa
    }
  }

  const mpStatus =
    collectionStatus === "approved"                                    ? "success" :
    collectionStatus === "pending" || collectionStatus === "in_process" ? "pending" : "failure"

  const redirectUrl = new URL(storeUrl)
  redirectUrl.searchParams.set("mp_status", mpStatus)
  if (orderId) redirectUrl.searchParams.set("order", orderId)
  res.redirect(redirectUrl.toString())
}
