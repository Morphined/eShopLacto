/**
 * lactolife-push.ts
 * Web Push notifications para clientes de Lactolife.
 * Usa VAPID + web-push. Las suscripciones se guardan en un JSON en disco.
 *
 * Archivo de suscripciones: /var/www/clients/client1/web5/private/push-subscriptions.json
 * Clave: customer_id  → PushSubscription (endpoint + keys)
 */

import webpush from "web-push"
import fs from "fs"
import path from "path"

// ─── Config VAPID ─────────────────────────────────────────────────────────────
const VAPID_PUBLIC  = process.env.VAPID_PUBLIC_KEY!
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY!
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || "mailto:info@lactolife.com"

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE)

// ─── Almacenamiento de suscripciones ─────────────────────────────────────────
const SUBS_FILE = "/var/www/clients/client1/web5/private/push-subscriptions.json"

interface PushSub {
  endpoint: string
  keys: { p256dh: string; auth: string }
  savedAt: string
}

function loadSubs(): Record<string, PushSub> {
  try {
    return JSON.parse(fs.readFileSync(SUBS_FILE, "utf8"))
  } catch {
    return {}
  }
}

function saveSubs(subs: Record<string, PushSub>): void {
  fs.writeFileSync(SUBS_FILE, JSON.stringify(subs, null, 2), "utf8")
}

// ─── API pública ──────────────────────────────────────────────────────────────

/** Devuelve la clave pública VAPID para el frontend */
export function getVapidPublicKey(): string {
  return VAPID_PUBLIC
}

/** Guarda o actualiza la suscripción push de un cliente */
export function saveSubscription(customerId: string, subscription: PushSub): void {
  const subs = loadSubs()
  subs[customerId] = { ...subscription, savedAt: new Date().toISOString() }
  saveSubs(subs)
}

/** Elimina la suscripción de un cliente (ej: logout) */
export function removeSubscription(customerId: string): void {
  const subs = loadSubs()
  delete subs[customerId]
  saveSubs(subs)
}

/** Textos de notificación por estado de pedido */
const STATUS_MESSAGES: Record<string, { title: string; body: string; icon?: string }> = {
  paid: {
    title: "Pago confirmado ✅",
    body: "Tu pedido fue recibido y el pago confirmado. ¡Pronto lo preparamos!",
  },
  preparing: {
    title: "Preparando tu pedido 🧀",
    body: "Tu pedido está siendo preparado. Te avisamos cuando salga.",
  },
  sent: {
    title: "¡Tu pedido está en camino! 🚚",
    body: "Tu pedido de Lactolife fue enviado. Pronto lo recibirás.",
  },
  cancelled: {
    title: "Pedido cancelado",
    body: "Tu pedido fue cancelado. Si tienes dudas contáctanos.",
  },
}

/**
 * Envía una push notification al cliente cuando su pedido cambia de estado.
 * @param customerId  ID nativo del cliente (customer.id)
 * @param orderId     ID visible del pedido (LC-YYYYMMDD-XXXX)
 * @param status      Nuevo estado de Lactolife
 * @returns           "sent" | "no_sub" | "error"
 */
export async function sendOrderPush(
  customerId: string,
  orderId: string,
  status: string
): Promise<"sent" | "no_sub" | "error"> {
  const msg = STATUS_MESSAGES[status]
  if (!msg) return "no_sub"  // estado sin mensaje (pending_payment no notifica)

  const subs = loadSubs()
  const sub = subs[customerId]
  if (!sub) return "no_sub"

  const payload = JSON.stringify({
    title: msg.title,
    body:  `${msg.body}\nPedido: ${orderId}`,
    icon:  "https://tienda.lactolife.com/public/favicon.png",
    badge: "https://tienda.lactolife.com/public/favicon.png",
    tag:   `order-${orderId}`,
    data:  { url: "https://tienda.lactolife.com/cuenta.html" },
  })

  try {
    await webpush.sendNotification(sub as any, payload)
    return "sent"
  } catch (err: any) {
    // Si el endpoint ya no es válido, borrar la suscripción
    if (err?.statusCode === 410 || err?.statusCode === 404) {
      removeSubscription(customerId)
    }
    console.error("[push] Error enviando push a", customerId, err?.message)
    return "error"
  }
}
