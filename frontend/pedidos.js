// ── Autenticación panel admin ──────────────────────────────────────────────────
const ADMIN_TOKEN_KEY = "lactolife_admin_token";

function adminToken() { return sessionStorage.getItem(ADMIN_TOKEN_KEY); }

async function verifyAdminToken(token) {
  try {
    const res = await fetch("/api/store/lactolife/admin/verify", {
      headers: { Authorization: `Bearer ${token}` },
    });
    return res.ok;
  } catch { return false; }
}

async function initAdminAuth() {
  const modal = document.querySelector("#adminLoginModal");
  const form  = document.querySelector("#adminLoginForm");
  const input = document.querySelector("#adminPasswordInput");
  const errEl = document.querySelector("#adminLoginError");
  const btn   = document.querySelector("#adminLoginBtn");

  const token = adminToken();
  if (token && await verifyAdminToken(token)) return; // ya autenticado

  // Mostrar modal y bloquear la página
  modal.showModal();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    btn.disabled = true;
    btn.textContent = "Verificando…";
    errEl.hidden = true;

    try {
      const res = await fetch("/api/store/lactolife/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: input.value }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error");
      sessionStorage.setItem(ADMIN_TOKEN_KEY, data.token);
      modal.close();
    } catch (err) {
      errEl.textContent = err.message || "Contraseña incorrecta";
      errEl.hidden = false;
      input.value = "";
      input.focus();
    } finally {
      btn.disabled = false;
      btn.textContent = "Ingresar";
    }
  });

  // Esperar a que el modal cierre antes de continuar
  await new Promise((resolve) => modal.addEventListener("close", resolve, { once: true }));
}

// ── Panel de pedidos ───────────────────────────────────────────────────────────
const ordersBody = document.querySelector("#ordersBody");
const ordersStatus = document.querySelector("#ordersStatus");
const orderDetail = document.querySelector("#orderDetail");
const refreshOrders = document.querySelector("#refreshOrders");
const ordersSearch = document.querySelector("#ordersSearch");
const ordersStatusFilter = document.querySelector("#ordersStatusFilter");
const ordersNotificationFilter = document.querySelector("#ordersNotificationFilter");
const exportOrders = document.querySelector("#exportOrders");
const ordersKpiCount = document.querySelector("#ordersKpiCount");
const ordersKpiTotal = document.querySelector("#ordersKpiTotal");
const ordersKpiAverage = document.querySelector("#ordersKpiAverage");
const ordersPagination = document.querySelector("#ordersPagination");

const PAGE_SIZE = 25;
let allOrders = [];
let visibleOrders = [];
let currentPage = 1;

const pesosAdmin = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});

function formatDate(value) {
  return new Date(value).toLocaleString("es-CO", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function money(value) {
  return pesosAdmin.format(Number(value || 0));
}

function statusLabel(value) {
  const labels = {
    sent: "Enviado",
    failed: "Fallo",
    pending: "Pendiente",
    skipped: "Omitido",
  };
  return labels[value] || value || "Pendiente";
}

function paymentLabel(value) {
  const labels = {
    avalpay: "AvalPay",
    mercadopago: "MercadoPago",
    transferencia: "Transferencia",
  };
  return labels[value] || value || "";
}

function orderStatusLabel(value) {
  const labels = {
    pending_payment: "Pendiente de pago",
    paid: "Pagado",
    preparing: "Preparando",
    sent: "Enviado",
    cancelled: "Cancelado",
  };
  return labels[value] || value || "Pendiente";
}

async function updateOrder(orderId, payload) {
  const response = await fetch(`${window.location.origin}/api/store/lactolife/orders/${orderId}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = Array.isArray(data.errors) ? data.errors.join(", ") : data.message || `Error ${response.status}`;
    throw new Error(message);
  }
  return data.order;
}

function orderMatches(order) {
  const query = ordersSearch.value.trim().toLowerCase();
  const orderStatus = ordersStatusFilter.value;
  const notification = ordersNotificationFilter.value;
  const customer = order.customer || {};
  const searchable = [
    order.id,
    customer.fullName,
    customer.email,
    customer.idNumber,
    customer.phone,
    order.paymentMethod,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return (
    (!query || searchable.includes(query)) &&
    (orderStatus === "all" || order.status === orderStatus) &&
    (notification === "all" || order.notificationStatus === notification)
  );
}

function updateKpis(orders) {
  const total = orders.reduce((sum, order) => sum + Number(order.summary?.total || 0), 0);
  ordersKpiCount.textContent = String(orders.length);
  ordersKpiTotal.textContent = money(total);
  ordersKpiAverage.textContent = orders.length ? money(Math.round(total / orders.length)) : money(0);
}

function renderDetail(order) {
  const lines = order.lines || [];
  const customer = order.customer || {};
  const summary = order.summary || {};

  orderDetail.hidden = false;
  orderDetail.innerHTML = `
    <div class="modal-head">
      <div>
        <p class="eyebrow">${order.id}</p>
        <h2>${customer.fullName || "Cliente"}</h2>
      </div>
      <button class="icon-button" type="button" id="closeOrderDetail">x</button>
    </div>
    <div class="checkout-summary">
      <div><span>Identificacion</span><strong>${customer.idType || ""} ${customer.idNumber || ""}</strong></div>
      <div><span>Correo</span><strong>${customer.email || ""}</strong></div>
      <div><span>Telefono</span><strong>${customer.phone || ""}</strong></div>
      <div><span>Entrega</span><strong>${customer.cityZone || ""} · ${customer.address || ""}</strong></div>
      <div><span>Sede</span><strong>${customer.branch || "No aplica"}</strong></div>
      <div><span>Estado</span><strong>${orderStatusLabel(order.status)}</strong></div>
      <div><span>Medio de pago</span><strong>${paymentLabel(order.paymentMethod)}</strong></div>
      <div><span>Notificacion</span><strong>${statusLabel(order.notificationStatus)}</strong></div>
    </div>
    <div class="checkout-lines">
      ${lines
        .map(
          (line) =>
            `<article><span>${line.quantity} x ${line.name}<small>${line.variant}</small></span><strong>${money(line.lineTotal)}</strong></article>`,
        )
        .join("")}
    </div>
    <div class="checkout-summary">
      <div><span>Subtotal</span><strong>${money(summary.subtotal)}</strong></div>
      <div><span>Productos sin IVA</span><strong>${money(summary.taxFree)}</strong></div>
      <div><span>Base gravada</span><strong>${money(summary.taxableBase)}</strong></div>
      <div><span>IVA incluido</span><strong>${money(summary.vat)}</strong></div>
      <div><span>Flete</span><strong>${summary.shipping ? money(summary.shipping) : "Gratis"}</strong></div>
      <div class="total-row"><span>Total</span><strong>${money(summary.total)}</strong></div>
    </div>
    <div class="order-detail-actions">
      <label>
        Estado del pedido
        <select id="orderStatusSelect">
          <option value="pending_payment">Pendiente de pago</option>
          <option value="paid">Pagado</option>
          <option value="preparing">Preparando</option>
          <option value="sent">Enviado</option>
          <option value="cancelled">Cancelado</option>
        </select>
      </label>
      <button class="account-button" type="button" id="saveOrderStatus">Guardar estado</button>
      <button class="register-button" type="button" id="resendOrderEmail">Reenviar correo</button>
      <button class="account-button" type="button" id="printOrderDetail">Imprimir pedido</button>
      <span class="order-action-status" id="orderActionStatus" aria-live="polite"></span>
    </div>
  `;
  document.querySelector("#orderStatusSelect").value = order.status || "pending_payment";
  document.querySelector("#closeOrderDetail").addEventListener("click", () => {
    orderDetail.hidden = true;
  });
  document.querySelector("#saveOrderStatus").addEventListener("click", async () => {
    const status = document.querySelector("#orderActionStatus");
    status.textContent = "Guardando...";
    try {
      const updated = await updateOrder(order.id, { status: document.querySelector("#orderStatusSelect").value });
      const index = allOrders.findIndex((entry) => entry.id === updated.id);
      if (index >= 0) allOrders[index] = updated;
      renderOrders(allOrders);
      renderDetail(updated);
    } catch (error) {
      status.textContent = `No se pudo guardar: ${error.message}`;
    }
  });
  document.querySelector("#resendOrderEmail").addEventListener("click", async () => {
    const status = document.querySelector("#orderActionStatus");
    status.textContent = "Reenviando...";
    try {
      const updated = await updateOrder(order.id, { resendNotification: true });
      const index = allOrders.findIndex((entry) => entry.id === updated.id);
      if (index >= 0) allOrders[index] = updated;
      renderOrders(allOrders);
      renderDetail(updated);
    } catch (error) {
      status.textContent = `No se pudo reenviar: ${error.message}`;
    }
  });
  document.querySelector("#printOrderDetail").addEventListener("click", () => {
    window.print();
  });
}

function renderPagination(totalFiltered) {
  const totalPages = Math.ceil(totalFiltered / PAGE_SIZE);
  if (totalPages <= 1) {
    ordersPagination.hidden = true;
    return;
  }
  ordersPagination.hidden = false;
  const buttons = [];
  const prev = document.createElement("button");
  prev.type = "button";
  prev.className = "page-btn";
  prev.textContent = "‹ Anterior";
  prev.disabled = currentPage === 1;
  prev.addEventListener("click", () => { currentPage--; renderOrders(allOrders); });
  ordersPagination.innerHTML = "";
  ordersPagination.append(prev);

  for (let i = 1; i <= totalPages; i++) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "page-btn" + (i === currentPage ? " page-btn--active" : "");
    btn.textContent = String(i);
    btn.setAttribute("aria-current", i === currentPage ? "page" : "false");
    btn.addEventListener("click", () => { currentPage = i; renderOrders(allOrders); });
    ordersPagination.append(btn);
  }

  const next = document.createElement("button");
  next.type = "button";
  next.className = "page-btn";
  next.textContent = "Siguiente ›";
  next.disabled = currentPage === totalPages;
  next.addEventListener("click", () => { currentPage++; renderOrders(allOrders); });
  ordersPagination.append(next);
}

function renderOrders(orders) {
  visibleOrders = orders.filter(orderMatches);
  const totalFiltered = visibleOrders.length;
  const totalPages = Math.ceil(totalFiltered / PAGE_SIZE);
  if (currentPage > totalPages) currentPage = 1;

  const pageOrders = visibleOrders.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  ordersBody.innerHTML = "";
  ordersStatus.textContent = `${totalFiltered} de ${orders.length} pedidos`;
  updateKpis(visibleOrders);
  renderPagination(totalFiltered);

  if (!totalFiltered) {
    ordersBody.innerHTML = '<tr><td colspan="8">No hay pedidos con esos filtros.</td></tr>';
    return;
  }

  pageOrders.forEach((order) => {
    const row = document.createElement("tr");
    row.innerHTML = `
      <td><button class="order-link" type="button">${order.id}</button></td>
      <td>${formatDate(order.createdAt)}</td>
      <td>${order.customer?.fullName || ""}</td>
      <td>${money(order.summary?.total)}</td>
      <td>${orderStatusLabel(order.status)}</td>
      <td>${paymentLabel(order.paymentMethod)}</td>
      <td><span class="chip ${order.notificationStatus === "failed" ? "danger" : ""}">${statusLabel(order.notificationStatus)}</span></td>
      <td><button class="order-action" type="button">Ver</button></td>
    `;
    row.querySelector(".order-link").addEventListener("click", () => renderDetail(order));
    row.querySelector(".order-action").addEventListener("click", () => renderDetail(order));
    ordersBody.append(row);
  });
}

function csvCell(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function exportCsv() {
  const rows = [
    ["Pedido", "Fecha", "Cliente", "Identificacion", "Correo", "Telefono", "Direccion", "Zona", "Sede", "Estado", "Pago", "Subtotal", "Flete", "Total", "Notificacion"],
    ...visibleOrders.map((order) => {
      const customer = order.customer || {};
      const summary = order.summary || {};
      return [
        order.id,
        formatDate(order.createdAt),
        customer.fullName,
        `${customer.idType || ""} ${customer.idNumber || ""}`.trim(),
        customer.email,
        customer.phone,
        customer.address,
        customer.cityZone,
        customer.branch || "",
        orderStatusLabel(order.status),
        paymentLabel(order.paymentMethod),
        summary.subtotal || 0,
        summary.shipping || 0,
        summary.total || 0,
        statusLabel(order.notificationStatus),
      ];
    }),
  ];
  const csv = rows.map((row) => row.map(csvCell).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `pedidos-lactolife-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

async function loadOrders() {
  ordersStatus.textContent = "Cargando...";
  try {
    const response = await fetch(`${window.location.origin}/api/store/lactolife/orders?limit=500`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error(`Error ${response.status}`);
    const data = await response.json();
    allOrders = data.orders || [];
    currentPage = 1;
    renderOrders(allOrders);
  } catch (error) {
    ordersStatus.textContent = "No se pudieron cargar";
    ordersBody.innerHTML = `<tr><td colspan="8">${error.message}</td></tr>`;
  }
}

refreshOrders.addEventListener("click", loadOrders);
ordersSearch.addEventListener("input", () => { currentPage = 1; renderOrders(allOrders); });
ordersStatusFilter.addEventListener("change", () => { currentPage = 1; renderOrders(allOrders); });
ordersNotificationFilter.addEventListener("change", () => { currentPage = 1; renderOrders(allOrders); });
exportOrders.addEventListener("click", exportCsv);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") orderDetail.hidden = true;
});

initAdminAuth().then(() => loadOrders());
