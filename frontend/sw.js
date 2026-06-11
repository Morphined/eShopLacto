/**
 * Service Worker — Lactolife Tienda Virtual
 * Maneja notificaciones push para actualizaciones de pedidos.
 */

self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()))

// ─── Push recibido ────────────────────────────────────────────────────────────
self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: "Lactolife", body: event.data ? event.data.text() : "" }
  }

  const title   = data.title  || "Lactolife"
  const options = {
    body:    data.body  || "",
    icon:    data.icon  || "/public/favicon.png",
    badge:   data.badge || "/public/favicon.png",
    tag:     data.tag   || "lactolife-order",
    data:    data.data  || { url: "/cuenta.html" },
    requireInteraction: false,
    vibrate: [200, 100, 200],
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

// ─── Click en la notificación ─────────────────────────────────────────────────
self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const targetUrl = event.notification.data?.url || "/cuenta.html"

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      // Si la tienda ya está abierta, enfocar esa pestaña
      for (const client of clients) {
        if (client.url.includes("tienda.lactolife.com") && "focus" in client) {
          client.focus()
          client.navigate(targetUrl)
          return
        }
      }
      // Si no, abrir nueva pestaña
      if (self.clients.openWindow) {
        return self.clients.openWindow("https://tienda.lactolife.com" + targetUrl)
      }
    })
  )
})
