import { spawn } from "node:child_process"

import type { LactolifeOrderPayload } from "./lactolife-order"

const { Pool } = require("pg")
const nodemailer = require("nodemailer")

type SavedOrderInput = {
  order: {
    id: string
    status: string
    paymentMethod: string
    customer: LactolifeOrderPayload["customer"]
    lines: unknown[]
    summary: {
      subtotal: number
      shipping: number
      total: number
      taxFree: number
      taxableBase: number
      vat: number
    }
    createdAt: string
    notifyTo: string[]
  }
  payload: LactolifeOrderPayload
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
})

let schemaReady: Promise<void> | null = null

function ensureSchema() {
  if (!schemaReady) {
    schemaReady = pool.query(`
      CREATE TABLE IF NOT EXISTS lactolife_orders (
        id text PRIMARY KEY,
        status text NOT NULL,
        payment_method text NOT NULL,
        customer jsonb NOT NULL,
        lines jsonb NOT NULL,
        summary jsonb NOT NULL,
        payload jsonb NOT NULL,
        notify_to text[] NOT NULL DEFAULT '{}',
        notification_status text NOT NULL DEFAULT 'pending',
        notification_error text,
        mp_preference_id text,
        mp_payment_id text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );

      ALTER TABLE lactolife_orders ADD COLUMN IF NOT EXISTS mp_preference_id text;
      ALTER TABLE lactolife_orders ADD COLUMN IF NOT EXISTS mp_payment_id text;
      ALTER TABLE lactolife_orders ADD COLUMN IF NOT EXISTS avalpay_request_id text;
      ALTER TABLE lactolife_orders ADD COLUMN IF NOT EXISTS avalpay_status text;

      CREATE INDEX IF NOT EXISTS lactolife_orders_created_at_idx
        ON lactolife_orders (created_at DESC);
      CREATE INDEX IF NOT EXISTS lactolife_orders_status_idx
        ON lactolife_orders (status);
    `).then(() => undefined)
  }

  return schemaReady
}

export async function saveLactolifeOrder(input: SavedOrderInput) {
  await ensureSchema()

  await pool.query(
    `
      INSERT INTO lactolife_orders (
        id,
        status,
        payment_method,
        customer,
        lines,
        summary,
        payload,
        notify_to,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::text[], $9::timestamptz, now())
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        payment_method = EXCLUDED.payment_method,
        customer = EXCLUDED.customer,
        lines = EXCLUDED.lines,
        summary = EXCLUDED.summary,
        payload = EXCLUDED.payload,
        notify_to = EXCLUDED.notify_to,
        updated_at = now()
    `,
    [
      input.order.id,
      input.order.status,
      input.order.paymentMethod,
      JSON.stringify(input.order.customer),
      JSON.stringify(input.order.lines),
      JSON.stringify(input.order.summary),
      JSON.stringify(input.payload),
      input.order.notifyTo,
      input.order.createdAt,
    ]
  )

  return input.order
}

export async function markLactolifeOrderNotification(
  orderId: string,
  status: "sent" | "failed" | "skipped",
  error?: string
) {
  await ensureSchema()
  await pool.query(
    `
      UPDATE lactolife_orders
      SET notification_status = $2,
          notification_error = $3,
          updated_at = now()
      WHERE id = $1
    `,
    [orderId, status, error || null]
  )
}

export async function setLactolifeOrderMpPreference(orderId: string, preferenceId: string) {
  await ensureSchema()
  await pool.query(
    `UPDATE lactolife_orders SET mp_preference_id = $2, updated_at = now() WHERE id = $1`,
    [orderId, preferenceId]
  )
}

export async function setLactolifeOrderMpPayment(
  orderId: string,
  paymentId: string,
  status: string
) {
  await ensureSchema()
  await pool.query(
    `UPDATE lactolife_orders SET mp_payment_id = $2, status = $3, updated_at = now() WHERE id = $1`,
    [orderId, paymentId, status]
  )
}

export async function getLactolifeOrderByMpPreference(preferenceId: string) {
  await ensureSchema()
  const result = await pool.query(
    `SELECT id, status, payment_method AS "paymentMethod", customer, lines, summary, payload,
            notify_to AS "notifyTo", notification_status AS "notificationStatus",
            notification_error AS "notificationError", mp_preference_id AS "mpPreferenceId",
            mp_payment_id AS "mpPaymentId", created_at AS "createdAt", updated_at AS "updatedAt"
     FROM lactolife_orders WHERE mp_preference_id = $1 LIMIT 1`,
    [preferenceId]
  )
  return result.rows[0] || null
}

export async function setLactolifeOrderAvalPay(
  orderId: string,
  requestId: string,
  status: string
) {
  await ensureSchema()
  await pool.query(
    `UPDATE lactolife_orders SET avalpay_request_id = $2, avalpay_status = $3, status = $4, updated_at = now() WHERE id = $1`,
    [orderId, requestId, status, status === "APPROVED" ? "paid" : status === "REJECTED" || status === "FAILED" ? "payment_failed" : "pending_payment"]
  )
}

export async function getLactolifeOrderByAvalPayRequest(requestId: string) {
  await ensureSchema()
  const result = await pool.query(
    `SELECT id, status, payment_method AS "paymentMethod", customer, lines, summary, payload,
            notify_to AS "notifyTo", notification_status AS "notificationStatus",
            notification_error AS "notificationError", avalpay_request_id AS "avalpayRequestId",
            avalpay_status AS "avalpayStatus", created_at AS "createdAt", updated_at AS "updatedAt"
     FROM lactolife_orders WHERE avalpay_request_id = $1 LIMIT 1`,
    [requestId]
  )
  return result.rows[0] || null
}

export async function updateLactolifeOrderStatus(orderId: string, status: string) {
  await ensureSchema()
  const result = await pool.query(
    `
      UPDATE lactolife_orders
      SET status = $2,
          updated_at = now()
      WHERE id = $1
      RETURNING
        id,
        status,
        payment_method AS "paymentMethod",
        customer,
        lines,
        summary,
        payload,
        notify_to AS "notifyTo",
        notification_status AS "notificationStatus",
        notification_error AS "notificationError",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
    `,
    [orderId, status]
  )

  return result.rows[0] || null
}

export async function listLactolifeOrders(limit = 50) {
  await ensureSchema()
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200)
  const result = await pool.query(
    `
      SELECT
        id,
        status,
        payment_method AS "paymentMethod",
        customer,
        lines,
        summary,
        notify_to AS "notifyTo",
        notification_status AS "notificationStatus",
        notification_error AS "notificationError",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM lactolife_orders
      ORDER BY created_at DESC
      LIMIT $1
    `,
    [safeLimit]
  )

  return result.rows
}

export async function getLactolifeOrder(orderId: string) {
  await ensureSchema()
  const result = await pool.query(
    `
      SELECT
        id,
        status,
        payment_method AS "paymentMethod",
        customer,
        lines,
        summary,
        payload,
        notify_to AS "notifyTo",
        notification_status AS "notificationStatus",
        notification_error AS "notificationError",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM lactolife_orders
      WHERE id = $1
      LIMIT 1
    `,
    [orderId]
  )

  return result.rows[0] || null
}

function escapeHeader(value: string) {
  return value.replace(/[\r\n]+/g, " ").trim()
}

function smtpEnabled() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
}

function smtpSecure() {
  return process.env.SMTP_SECURE === "true"
}

function formatCop(value: number) {
  return new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(value)
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

export function renderOrderEmail(order: SavedOrderInput["order"]) {
  const customer = order.customer
  const lines = order.lines as Array<{
    name: string
    variant: string
    quantity: number
    unitPrice: number
    lineTotal: number
    taxLabel: string
  }>

  return [
    `Nuevo pedido Lactolife: ${order.id}`,
    "",
    `Fecha: ${new Date(order.createdAt).toLocaleString("es-CO", { timeZone: "America/Bogota" })}`,
    `Estado: ${order.status}`,
    `Medio de pago: ${order.paymentMethod}`,
    "",
    "Cliente",
    `- Tipo: ${customer.customerType}`,
    `- Nombre / razon social: ${customer.fullName}`,
    `- Identificacion: ${customer.idType} ${customer.idNumber}`,
    `- Correo factura: ${customer.email}`,
    `- Telefono: ${customer.phone}`,
    `- Direccion: ${customer.address}`,
    `- Zona: ${customer.cityZone}`,
    `- Sede: ${customer.branch || "No aplica"}`,
    "",
    "Pedido",
    ...lines.map(
      (line) =>
        `- ${line.quantity} x ${line.name} (${line.variant}) - ${formatCop(line.lineTotal)} - ${line.taxLabel}`
    ),
    "",
    "Resumen",
    `- Subtotal: ${formatCop(order.summary.subtotal)}`,
    `- Productos sin IVA: ${formatCop(order.summary.taxFree)}`,
    `- Base gravada: ${formatCop(order.summary.taxableBase)}`,
    `- IVA incluido: ${formatCop(order.summary.vat)}`,
    `- Flete: ${order.summary.shipping ? formatCop(order.summary.shipping) : "Gratis"}`,
    `- Total: ${formatCop(order.summary.total)}`,
    "",
  ].join("\n")
}

export function renderOrderEmailHtml(order: SavedOrderInput["order"]) {
  const customer = order.customer
  const lines = order.lines as Array<{
    name: string
    variant: string
    quantity: number
    unitPrice: number
    lineTotal: number
    taxLabel: string
  }>
  const date = new Date(order.createdAt).toLocaleString("es-CO", { timeZone: "America/Bogota" })

  const lineRows = lines
    .map(
      (line) => `
        <tr>
          <td style="padding:12px 10px;border-bottom:1px solid #e5edf3;">
            <strong>${escapeHtml(line.name)}</strong><br />
            <span style="color:#667085;font-size:13px;">${escapeHtml(line.variant)} · ${escapeHtml(line.taxLabel)}</span>
          </td>
          <td align="center" style="padding:12px 10px;border-bottom:1px solid #e5edf3;">${line.quantity}</td>
          <td align="right" style="padding:12px 10px;border-bottom:1px solid #e5edf3;">${formatCop(line.unitPrice)}</td>
          <td align="right" style="padding:12px 10px;border-bottom:1px solid #e5edf3;"><strong>${formatCop(line.lineTotal)}</strong></td>
        </tr>`
    )
    .join("")

  return `<!doctype html>
<html lang="es">
  <body style="margin:0;background:#f4f8fb;font-family:Arial,Helvetica,sans-serif;color:#003a5d;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f8fb;padding:24px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="680" cellspacing="0" cellpadding="0" style="width:min(680px,94vw);background:#ffffff;border:1px solid #dce8ef;border-radius:10px;overflow:hidden;">
            <tr>
              <td style="background:#003a5d;color:#ffffff;padding:22px 26px;">
                <p style="margin:0 0 6px;color:#9bd233;font-weight:700;text-transform:uppercase;font-size:12px;">Nuevo pedido Lactolife</p>
                <h1 style="margin:0;font-size:24px;line-height:1.2;">${escapeHtml(order.id)}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:24px 26px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td style="padding:0 0 16px;">
                      <strong>Fecha:</strong> ${escapeHtml(date)}<br />
                      <strong>Estado:</strong> ${escapeHtml(order.status)}<br />
                      <strong>Medio de pago:</strong> ${escapeHtml(order.paymentMethod)}
                    </td>
                  </tr>
                </table>

                <h2 style="margin:10px 0 10px;font-size:18px;">Cliente</h2>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e5edf3;border-radius:8px;">
                  <tr>
                    <td style="padding:12px 14px;">
                      <strong>${escapeHtml(customer.fullName)}</strong><br />
                      ${escapeHtml(customer.customerType)} · ${escapeHtml(customer.idType)} ${escapeHtml(customer.idNumber)}<br />
                      ${escapeHtml(customer.email)} · ${escapeHtml(customer.phone)}<br />
                      ${escapeHtml(customer.address)}<br />
                      ${escapeHtml(customer.cityZone)} · Sede: ${escapeHtml(customer.branch || "No aplica")}
                    </td>
                  </tr>
                </table>

                <h2 style="margin:22px 0 10px;font-size:18px;">Pedido</h2>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
                  <thead>
                    <tr style="background:#edf6df;color:#003a5d;">
                      <th align="left" style="padding:10px;">Producto</th>
                      <th align="center" style="padding:10px;">Cant.</th>
                      <th align="right" style="padding:10px;">Unidad</th>
                      <th align="right" style="padding:10px;">Total</th>
                    </tr>
                  </thead>
                  <tbody>${lineRows}</tbody>
                </table>

                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:18px;">
                  <tr><td style="padding:5px 0;">Subtotal</td><td align="right"><strong>${formatCop(order.summary.subtotal)}</strong></td></tr>
                  <tr><td style="padding:5px 0;">Productos sin IVA</td><td align="right">${formatCop(order.summary.taxFree)}</td></tr>
                  <tr><td style="padding:5px 0;">Base gravada</td><td align="right">${formatCop(order.summary.taxableBase)}</td></tr>
                  <tr><td style="padding:5px 0;">IVA incluido</td><td align="right">${formatCop(order.summary.vat)}</td></tr>
                  <tr><td style="padding:5px 0;">Flete</td><td align="right">${order.summary.shipping ? formatCop(order.summary.shipping) : "Gratis"}</td></tr>
                  <tr><td style="padding:12px 0 0;border-top:1px solid #dce8ef;font-size:18px;">Total</td><td align="right" style="padding-top:12px;border-top:1px solid #dce8ef;font-size:18px;"><strong>${formatCop(order.summary.total)}</strong></td></tr>
                </table>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

export async function notifyLactolifeOrder(order: SavedOrderInput["order"]) {
  if (process.env.LACTOLIFE_SEND_ORDER_EMAILS !== "true") {
    return { skipped: true }
  }

  const from = process.env.ORDER_EMAIL_FROM || "mailer@lactolife.com"
  const subject = `Nuevo pedido Lactolife ${order.id}`
  const body = renderOrderEmail(order)
  const html = renderOrderEmailHtml(order)

  if (smtpEnabled()) {
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: smtpSecure(),
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    })

    await transport.sendMail({
      from: `"Lactolife Tienda" <${from}>`,
      to: order.notifyTo.join(", "),
      subject,
      text: body,
      html,
      textEncoding: "base64",
    })

    return { skipped: false, transport: "smtp" }
  }

  const sendmail = process.env.SENDMAIL_PATH || "/usr/sbin/sendmail"
  const message = [
    `From: Lactolife Tienda <${escapeHeader(from)}>`,
    `To: ${order.notifyTo.map(escapeHeader).join(", ")}`,
    `Subject: ${escapeHeader(subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8",
    "",
    html,
  ].join("\n")

  await new Promise<void>((resolve, reject) => {
    const child = spawn(sendmail, ["-t", "-oi"])
    let stderr = ""
    const timeout = setTimeout(() => {
      child.kill("SIGTERM")
      reject(new Error("sendmail timed out"))
    }, Number(process.env.SENDMAIL_TIMEOUT_MS || 10000))

    child.stderr.on("data", (chunk) => {
      stderr += String(chunk)
    })

    child.on("error", (error) => {
      clearTimeout(timeout)
      reject(error)
    })
    child.on("close", (code) => {
      clearTimeout(timeout)
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(stderr || `sendmail exited with code ${code}`))
      }
    })

    child.stdin.end(message)
  })

  return { skipped: false, transport: "sendmail" }
}

export async function sendPasswordCode(to: string, code: string): Promise<void> {
  const from = process.env.ORDER_EMAIL_FROM || "mailer@lactolife.com"
  const subject = "Código de verificación Lactolife"
  const html = `
    <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px">
      <img src="https://tienda.lactolife.com/public/images/brand/logo.png" alt="Lactolife" style="height:48px;margin-bottom:24px" />
      <h2 style="color:#1a5fa8;margin:0 0 12px">Código de verificación</h2>
      <p style="color:#444;margin:0 0 24px">Usa este código para cambiar tu contraseña. Expira en 15 minutos.</p>
      <div style="font-size:36px;font-weight:700;letter-spacing:8px;color:#1a5fa8;text-align:center;
                  padding:20px;background:#f0f6ff;border-radius:8px;margin-bottom:24px">${code}</div>
      <p style="color:#888;font-size:13px">Si no solicitaste este código, ignora este correo.</p>
    </div>`

  if (smtpEnabled()) {
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: smtpSecure(),
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    })
    await transport.sendMail({ from: `"Lactolife" <${from}>`, to, subject, html, textEncoding: "base64" })
    return
  }

  const sendmailPath = process.env.SENDMAIL_PATH || "/usr/sbin/sendmail"
  const message = [
    `From: Lactolife <${escapeHeader(from)}>`,
    `To: ${escapeHeader(to)}`,
    `Subject: ${escapeHeader(subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8",
    "",
    html,
  ].join("\n")

  await new Promise<void>((resolve, reject) => {
    const child = spawn(sendmailPath, ["-t", "-oi"])
    let stderr = ""
    const timeout = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("sendmail timeout")) }, 10000)
    child.stderr.on("data", (chunk) => { stderr += String(chunk) })
    child.on("error", (err) => { clearTimeout(timeout); reject(err) })
    child.on("close", (code) => {
      clearTimeout(timeout)
      code === 0 ? resolve() : reject(new Error(stderr || `sendmail exit ${code}`))
    })
    child.stdin.end(message)
  })
}
