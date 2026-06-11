/**
 * lactolife-orders-v2.ts
 * Capa de acceso a pedidos usando el OrderModule nativo de Medusa v2.
 * Reemplaza las funciones de lactolife-storage.ts relacionadas con órdenes.
 *
 * Mapeo de estados:
 *   pending_payment / paid / preparing / sent → metadata.lactolife_status
 *   Medusa status "pending"   → cuando el pedido se crea
 *   Medusa status "completed" → cuando se marca como enviado
 *   Medusa status "canceled"  → cuando se cancela
 */

import type { MedusaContainer } from "@medusajs/framework"
import { Modules } from "@medusajs/utils"
import type { LactolifeOrderPayload } from "./lactolife-order"
import pg from "pg"

function dbPool(): pg.Pool {
  if (!(globalThis as any).__lactolife_pg_pool) {
    ;(globalThis as any).__lactolife_pg_pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
    })
  }
  return (globalThis as any).__lactolife_pg_pool
}

// ─── Constantes de la tienda ──────────────────────────────────────────────────
export const REGION_ID    = "reg_01KSVECCP7NAD79XM516DB0BXY"
export const SC_ID        = "sc_01KSVECCMKM6ETZZ4JVQ4E2KP7"
export const CURRENCY     = "cop"

// Estado propio de Lactolife guardado en metadata
export type LactolifeStatus = "pending_payment" | "paid" | "preparing" | "sent" | "cancelled" | "payment_failed"

// ─── Helpers internos ─────────────────────────────────────────────────────────

function orderSvc(scope: MedusaContainer): any {
  return scope.resolve(Modules.ORDER)
}

/** Convierte estado Lactolife → status nativo de Medusa */
function toMedusaStatus(status: LactolifeStatus): string {
  if (status === "sent")           return "completed"
  if (status === "cancelled")      return "canceled"
  if (status === "payment_failed") return "canceled"
  return "pending"
}

/** Forma pública del pedido que espera el frontend y los correos */
function publicOrder(o: any): Record<string, unknown> {
  const m: any = o.metadata || {}
  return {
    id:                  o.custom_display_id || o.id,
    status:              m.lactolife_status  || "pending_payment",
    paymentMethod:       m.payment_method    || "",
    customer: {
      fullName:     o.shipping_address?.first_name || m.customer_fullName || "",
      email:        o.email || "",
      phone:        o.shipping_address?.phone || m.customer_phone || "",
      idType:       m.customer_idType     || "",
      idNumber:     m.customer_idNumber   || "",
      address:      o.shipping_address?.address_1 || m.customer_address || "",
      cityZone:     o.shipping_address?.city      || m.customer_cityZone || "",
      branch:       m.customer_branch     || "",
      customerType: m.customer_type       || "",
    },
    lines:               m.lines          || [],
    summary:             m.summary        || {},
    notifyTo:            m.notify_to      || [],
    notificationStatus:  m.notification_status || "pending",
    notificationError:   m.notification_error  || null,
    mpPreferenceId:      m.mp_preference_id    || null,
    mpPaymentId:         m.mp_payment_id       || null,
    avalPayRequestId:    m.avalpay_request_id  || null,
    avalPayStatus:       m.avalpay_status      || null,
    customerId:          o.customer_id || null,
    createdAt:           o.created_at,
    updatedAt:           o.updated_at,
  }
}

// ─── API pública ──────────────────────────────────────────────────────────────

export interface CreateNativeOrderInput {
  orderId: string           // ID custom (ej. LC-20260602-XXXX)
  paymentMethod: string
  customer: {
    id: string
    email: string
    fullName: string
    phone: string
    customerType: string
    idType: string
    idNumber: string
    address: string
    cityZone: string
    branch: string
  }
  lines: Array<{
    productId: string
    variantId?: string
    name: string
    variant: string
    quantity: number
    unitPrice: number
    lineTotal: number
    taxLabel: string
  }>
  summary: {
    subtotal: number
    shipping: number
    total: number
    taxFree: number
    taxableBase: number
    vat: number
  }
  notifyTo: string[]
  payload: LactolifeOrderPayload
}

export async function createNativeOrder(
  scope: MedusaContainer,
  input: CreateNativeOrderInput
): Promise<Record<string, unknown>> {
  const svc = orderSvc(scope)

  const order = await svc.createOrders({
    region_id:        REGION_ID,
    sales_channel_id: SC_ID,
    currency_code:    CURRENCY,
    customer_id:      input.customer.id,
    email:            input.customer.email,
    custom_display_id: input.orderId,
    status:           "pending",
    no_notification:  true,
    shipping_address: {
      first_name: input.customer.fullName,
      address_1:  input.customer.address,
      city:       input.customer.cityZone,
      country_code: "co",
      phone:      input.customer.phone,
    },
    items: input.lines.map((l) => ({
      title:        l.name,
      subtitle:     l.variant,
      variant_id:   l.variantId || null,
      unit_price:   l.unitPrice,
      quantity:     l.quantity,
      requires_shipping: false,
      metadata: {
        productId: l.productId,
        taxLabel:  l.taxLabel,
      },
    })),
    metadata: {
      lactolife_status:    "pending_payment",
      payment_method:      input.paymentMethod,
      summary:             input.summary,
      lines:               input.lines,
      notify_to:           input.notifyTo,
      notification_status: "pending",
      // Campos de cliente extra (para reconstruir en publicOrder)
      customer_fullName:   input.customer.fullName,
      customer_phone:      input.customer.phone,
      customer_idType:     input.customer.idType,
      customer_idNumber:   input.customer.idNumber,
      customer_address:    input.customer.address,
      customer_cityZone:   input.customer.cityZone,
      customer_branch:     input.customer.branch,
      customer_type:       input.customer.customerType,
    },
  })

  return publicOrder(order)
}

export async function getNativeOrder(
  scope: MedusaContainer,
  orderId: string
): Promise<Record<string, unknown> | null> {
  const svc = orderSvc(scope)
  try {
    // Buscar por custom_display_id primero
    const [byCustomId] = await svc.listOrders(
      { custom_display_id: orderId },
      { relations: ["shipping_address", "items"] }
    )
    if (byCustomId) return publicOrder(byCustomId)

    // Fallback por ID nativo
    const order = await svc.retrieveOrder(orderId, {
      relations: ["shipping_address", "items"],
    })
    return publicOrder(order)
  } catch {
    return null
  }
}

export async function listNativeOrders(
  scope: MedusaContainer,
  limit = 50
): Promise<Record<string, unknown>[]> {
  const svc = orderSvc(scope)
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 500)
  const orders = await svc.listOrders(
    {},
    { relations: ["shipping_address"], take: safeLimit, order: { created_at: "DESC" } }
  )
  return orders.map(publicOrder)
}

export async function updateNativeOrderStatus(
  scope: MedusaContainer,
  orderId: string,
  lactolifeStatus: LactolifeStatus
): Promise<Record<string, unknown> | null> {
  const svc = orderSvc(scope)

  const existing = await getNativeOrder(scope, orderId)
  if (!existing) return null

  // Determinar el ID nativo real
  const [byCustomId] = await svc.listOrders({ custom_display_id: orderId }, { relations: [] })
  const nativeId = byCustomId?.id || orderId

  // Update status via ORM (works), metadata via raw SQL (ORM silently ignores it)
  await svc.updateOrders({ id: nativeId, status: toMedusaStatus(lactolifeStatus) })
  await updateNativeOrderMetadata(scope, nativeId, { lactolife_status: lactolifeStatus })

  return getNativeOrder(scope, nativeId)
}

export async function updateNativeOrderMetadata(
  scope: MedusaContainer,
  orderId: string,
  patch: Record<string, unknown>
): Promise<void> {
  // Medusa v2 updateOrders silently ignores metadata changes — use raw SQL instead
  const pool = dbPool()
  const result = await pool.query(
    `UPDATE "order" SET metadata = COALESCE(metadata, '{}'::jsonb) || $1::jsonb WHERE id = $2`,
    [JSON.stringify(patch), orderId]
  )
  if (result.rowCount === 0) {
    console.log("[updateNativeOrderMetadata] no row found for id:", orderId)
  }
}

export async function markNativeOrderNotification(
  scope: MedusaContainer,
  orderId: string,
  status: string,
  error?: string
): Promise<void> {
  const patch: Record<string, unknown> = { notification_status: status }
  if (error) patch.notification_error = error
  await updateNativeOrderMetadata(scope, orderId, patch)
}
