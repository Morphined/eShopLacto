const apiBase = window.location.origin;

function sessionToken() {
  return localStorage.getItem("lactolife_token") || "";
}

function apiHeaders(extra = {}) {
  const token = sessionToken();
  return {
    Accept: "application/json",
    ...(token ? { "Authorization": `Bearer ${token}` } : {}),
    ...extra,
  };
}

async function loadCustomer() {
  const token = sessionToken();
  if (!token) {
    window.location.href = "./index.html";
    return null;
  }
  const res = await fetch(`${apiBase}/api/store/lactolife/customers/me`, {
    headers: apiHeaders(),
    credentials: "same-origin",
  });
  if (!res.ok) {
    localStorage.removeItem("lactolife_token");
    localStorage.removeItem("lactolife_customer");
    window.location.href = "./index.html";
    return null;
  }
  return (await res.json()).customer;
}

function fillForm(customer) {
  const form = document.querySelector("#datosForm");
  if (!form || !customer) return;
  [
    "customerType", "fullName", "idType", "idNumber",
    "phone", "address", "cityZone", "branch",
  ].forEach((field) => {
    const el = form.querySelector(`[name="${field}"]`);
    if (el) el.value = customer[field] || "";
  });
}

async function init() {
  const customer = await loadCustomer();
  if (!customer) return;

  localStorage.setItem("lactolife_customer", JSON.stringify(customer));

  document.querySelector("#accountTitle").textContent = customer.fullName || "Mi cuenta";
  document.querySelector("#accountEmail").textContent = customer.email || "";
  fillForm(customer);

  // Logout
  document.querySelector("#logoutBtn").addEventListener("click", async () => {
    try {
      await fetch(`${apiBase}/api/store/lactolife/customers/me`, {
        method: "DELETE",
        headers: apiHeaders(),
        credentials: "same-origin",
      });
    } catch { /* ignorar */ }
    localStorage.removeItem("lactolife_token");
    localStorage.removeItem("lactolife_customer");
    window.location.href = "./index.html";
  });

  // Actualizar datos
  document.querySelector("#datosForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const status = document.querySelector("#datosStatus");
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    status.textContent = "Guardando…";
    status.style.color = "";
    try {
      const res = await fetch(`${apiBase}/api/store/lactolife/customers/me`, {
        method: "PATCH",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        credentials: "same-origin",
        body: JSON.stringify(data),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(Array.isArray(result.errors) ? result.errors.join(", ") : result.message || `Error ${res.status}`);
      localStorage.setItem("lactolife_customer", JSON.stringify(result.customer));
      document.querySelector("#accountTitle").textContent = result.customer.fullName || "Mi cuenta";
      status.textContent = "Datos actualizados correctamente.";
      status.style.color = "green";
    } catch (err) {
      status.textContent = `No se pudo actualizar: ${err.message}`;
      status.style.color = "red";
    }
  });

  // Paso 1: enviar código
  document.querySelector("#sendCodeBtn").addEventListener("click", async () => {
    const status = document.querySelector("#sendCodeStatus");
    const btn = document.querySelector("#sendCodeBtn");
    btn.disabled = true;
    status.textContent = "Enviando código…";
    status.style.color = "";
    try {
      const res = await fetch(`${apiBase}/api/store/lactolife/customers/request-password-change`, {
        method: "POST",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        credentials: "same-origin",
        body: JSON.stringify({ email: customer.email }),
      });
      if (!res.ok) throw new Error(`Error ${res.status}`);
      status.textContent = `Código enviado a ${customer.email}. Revisa tu bandeja (y carpeta de spam).`;
      status.style.color = "green";
      document.querySelector("#pwStep2").hidden = false;
      document.querySelector("#codeInput").focus();
    } catch (err) {
      status.textContent = `No se pudo enviar: ${err.message}`;
      status.style.color = "red";
      btn.disabled = false;
    }
  });

  // Paso 2: verificar código y cambiar contraseña
  document.querySelector("#pwStep2").addEventListener("submit", async (e) => {
    e.preventDefault();
    const status = document.querySelector("#pwStatus");
    const data = Object.fromEntries(new FormData(e.currentTarget).entries());
    if (data.newPassword !== data.confirmPassword) {
      status.textContent = "Las contraseñas no coinciden.";
      status.style.color = "red";
      return;
    }
    status.textContent = "Verificando…";
    status.style.color = "";
    try {
      const res = await fetch(`${apiBase}/api/store/lactolife/customers/confirm-password-change`, {
        method: "POST",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        credentials: "same-origin",
        body: JSON.stringify({ email: customer.email, code: data.code, newPassword: data.newPassword }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(Array.isArray(result.errors) ? result.errors.join(", ") : `Error ${res.status}`);
      status.textContent = "Contraseña cambiada correctamente.";
      status.style.color = "green";
      document.querySelector("#pwStep2").hidden = true;
      document.querySelector("#pwStep2").reset();
      document.querySelector("#sendCodeStatus").textContent = "";
      document.querySelector("#sendCodeBtn").disabled = false;
    } catch (err) {
      status.textContent = `Error: ${err.message}`;
      status.style.color = "red";
    }
  });

  // Cancelar cambio de contraseña
  document.querySelector("#cancelPwBtn").addEventListener("click", () => {
    document.querySelector("#pwStep2").hidden = true;
    document.querySelector("#pwStep2").reset();
    document.querySelector("#pwStatus").textContent = "";
    document.querySelector("#sendCodeStatus").textContent = "";
    document.querySelector("#sendCodeBtn").disabled = false;
  });
}

async function loadMisOrdenes() {
  const statusEl = document.querySelector("#misOrdenesStatus");
  const listEl   = document.querySelector("#misOrdenesList");
  if (!statusEl || !listEl) return;
  statusEl.textContent = "Cargando pedidos...";
  try {
    const res = await fetch(`${apiBase}/api/store/lactolife/orders?mine=1`, {
      headers: apiHeaders(),
      credentials: "same-origin",
    });
    if (!res.ok) throw new Error(`Error ${res.status}`);
    const { orders } = await res.json();
    if (!orders || orders.length === 0) {
      statusEl.textContent = "Aún no tienes pedidos.";
      return;
    }
    statusEl.textContent = `${orders.length} pedido${orders.length !== 1 ? "s" : ""}`;
    const statusLabels = {
      pending_payment: "Pendiente de pago",
      paid:            "Pagado",
      preparing:       "Preparando",
      sent:            "Enviado",
      cancelled:       "Cancelado",
      payment_failed:  "Pago rechazado",
    };
    const statusColors = {
      pending_payment: "#b45309",
      paid:            "#16a34a",
      preparing:       "#1d4ed8",
      sent:            "#7c3aed",
      cancelled:       "#6b7280",
      payment_failed:  "#dc2626",
    };
    listEl.innerHTML = orders.map(order => {
      const date = new Date(order.createdAt).toLocaleDateString("es-CO", { day: "2-digit", month: "short", year: "numeric" });
      const total = order.summary?.total ?? 0;
      const formatted = new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(total);
      const st = order.status || "pending_payment";
      const color = statusColors[st] || "#666";
      const label = statusLabels[st] || st;
      const lines = (order.lines || []).map(l => `${l.quantity} x ${l.name} (${l.variant})`).join(", ");
      return `<article style="border:1px solid #e5e7eb;border-radius:8px;padding:16px 20px;margin-bottom:12px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
          <div>
            <p style="font-size:.75rem;color:#999;margin:0 0 2px">${date}</p>
            <p style="font-weight:600;margin:0 0 4px">${order.id}</p>
            <p style="font-size:.85rem;color:#555;margin:0">${lines}</p>
          </div>
          <div style="text-align:right;flex-shrink:0">
            <p style="font-size:1.05rem;font-weight:700;margin:0 0 4px">${formatted}</p>
            <span style="font-size:.78rem;font-weight:600;color:${color};background:${color}18;padding:2px 8px;border-radius:12px">${label}</span>
          </div>
        </div>
      </article>`;
    }).join("");
  } catch (err) {
    statusEl.textContent = `No se pudieron cargar los pedidos: ${err.message}`;
  }
}

init();
loadMisOrdenes();
