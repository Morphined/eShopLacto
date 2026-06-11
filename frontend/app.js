let products = window.LACTOLIFE_PRODUCTS || [];
const apiBase = window.location.protocol === "file:" ? "" : `${window.location.origin}/api`;
const PUBLISHABLE_KEY = "pk_573433c0492e07f34fc94fec46e46380a2707cd0ffe33134be289c4da0b7dfff";
const categorySlugs = {
  "Todos": "todos",
  "Queso fresco": "queso-fresco",
  "Queso madurado": "queso-madurado",
  "Lácteos": "lacteos",
  "Yogurt": "yogurt",
  "Probióticos": "probioticos",
};
const featuredProductIds = [
  "mozzarella-bloque",
  "ovoline-mozzarella",
  "ricotta",
  "brie",
  "gouda-stelare-parafinado",
  "parmesano-rallado",
  "crema-de-leche",
  "yogurt-fresa",
  "yogurt-natural",
  "mascarpone",
  "probiotico-humano",
];
const slugCategories = Object.fromEntries(Object.entries(categorySlugs).map(([key, value]) => [value, key]));
const params = new URLSearchParams(window.location.search);
const pageCategory = document.body.dataset.category;
const initialCategory = pageCategory || slugCategories[params.get("categoria")] || "Todos";
const state = {
  category: initialCategory,
  search: "",
  filter: "all",
  view: localStorage.getItem("lactolife_view") || "grid",
  paymentMethod: localStorage.getItem("lactolife_payment_method") || "",
  cart: JSON.parse(localStorage.getItem("lactolife_cart") || "[]"),
  customer: JSON.parse(localStorage.getItem("lactolife_customer") || "null"),
  sessionToken: localStorage.getItem("lactolife_token") || "",
  catalogSource: "local",
  orderSubmitting: false,
};

const pesos = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 0,
});

const grid = document.querySelector("#catalogGrid");
const filters = document.querySelector("#categoryFilters");
const categoryNav = document.querySelector("#categoryNav");
const template = document.querySelector("#productTemplate");
const cartPanel = document.querySelector("#cartPanel");
const cartCount = document.querySelector("#cartCount");
const cartItems = document.querySelector("#cartItems");
const subtotalEl = document.querySelector("#subtotal");
const shippingEl = document.querySelector("#shipping");
const totalEl = document.querySelector("#total");
const noticeEl = document.querySelector("#cartNotice");
const checkoutButton = document.querySelector("#checkoutButton");
const catalogTitle = document.querySelector("#catalogTitle");
const catalogCount = document.querySelector("#catalogCount");
const catalogEyebrow = document.querySelector("#catalogEyebrow");

const paymentMethods = {
  avalpay: "AvalPay (PSE)",
  mercadopago: "MercadoPago",
};

const probioticFilters = {
  perro: "Perro",
  gato: "Gato",
  humano: "Humanos",
};

const categoryFilters = {
  "Queso fresco": [
    ["mozzarella", "Mozzarella"],
    ["bocconcini", "Bocconcini"],
    ["ricotta", "Ricotta"],
    ["otros", "Otros frescos"],
  ],
  "Queso madurado": [
    ["assago", "Assago"],
    ["caciotta", "Caciotta"],
    ["gouda", "Gouda"],
    ["parmesano", "Parmesano"],
    ["otros", "Otros madurados"],
  ],
  "Lácteos": [
    ["crema", "Crema"],
    ["mantequilla", "Mantequilla"],
  ],
  "Yogurt": [
    ["fresa", "Fresa"],
    ["melocoton", "Melocotón"],
    ["mora", "Mora"],
    ["natural", "Natural"],
  ],
};

function formatPrice(value) {
  return pesos.format(value).replace(/\s/g, " ");
}

function persistCart() {
  localStorage.setItem("lactolife_cart", JSON.stringify(state.cart));
}

// ── Sincronización server-side del carrito (CartModule nativo de Medusa) ──────
// El localStorage sigue siendo la fuente primaria para UX instantánea.
// El carrito en Medusa se sincroniza en background para persistencia cross-device.
const CART_ID_KEY   = "lactolife_server_cart_id";
const CART_REGION   = "reg_01KSVECCP7NAD79XM516DB0BXY";
const CART_SC       = "sc_01KSVECCMKM6ETZZ4JVQ4E2KP7";

function serverCartId() { return localStorage.getItem(CART_ID_KEY); }
function setServerCartId(id) {
  if (id) localStorage.setItem(CART_ID_KEY, id);
  else localStorage.removeItem(CART_ID_KEY);
}

async function serverCartCreate() {
  if (!state.sessionToken || !apiBase) return null;
  try {
    const res = await fetch(`${apiBase}/store/carts`, {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      credentials: "same-origin",
      body: JSON.stringify({ region_id: CART_REGION, currency_code: "cop", sales_channel_id: CART_SC }),
    });
    if (!res.ok) return null;
    const { cart } = await res.json();
    setServerCartId(cart.id);
    return cart.id;
  } catch { return null; }
}

async function serverCartEnsure() {
  let id = serverCartId();
  if (id) return id;
  return serverCartCreate();
}

async function serverCartAddItem(variantId, quantity = 1) {
  if (!variantId || !state.sessionToken || !apiBase) return;
  try {
    const cartId = await serverCartEnsure();
    if (!cartId) return;
    await fetch(`${apiBase}/store/carts/${cartId}/line-items`, {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      credentials: "same-origin",
      body: JSON.stringify({ variant_id: variantId, quantity }),
    });
  } catch { /* fire-and-forget */ }
}

async function serverCartSync() {
  // Sincronización completa: reconstruye el carrito server desde state.cart
  if (!state.sessionToken || !apiBase || !state.cart.length) return;
  try {
    // Crear carrito fresco (descartamos el anterior si cambió mucho)
    const cartId = await serverCartCreate();
    if (!cartId) return;
    for (const item of state.cart) {
      if (!item.variantId) continue;
      await fetch(`${apiBase}/store/carts/${cartId}/line-items`, {
        method: "POST",
        headers: apiHeaders({ "Content-Type": "application/json" }),
        credentials: "same-origin",
        body: JSON.stringify({ variant_id: item.variantId, quantity: item.quantity }),
      });
    }
  } catch { /* fire-and-forget */ }
}

async function serverCartRestore() {
  // Al iniciar sesión: si el carrito local está vacío, restaurar desde el servidor
  if (!state.sessionToken || !apiBase || state.cart.length > 0) return;
  const cartId = serverCartId();
  if (!cartId) return;
  try {
    const res = await fetch(`${apiBase}/store/carts/${cartId}`, {
      headers: apiHeaders(),
      credentials: "same-origin",
    });
    if (!res.ok) { setServerCartId(null); return; }
    const { cart } = await res.json();
    if (!cart?.items?.length) return;
    // Reconstruir carrito local desde items del servidor
    state.cart = cart.items.map((li) => ({
      key: `${li.product_handle || li.product_id}:${li.variant_title || li.title}`,
      productId: li.product_handle || li.product_id,
      name: li.product_title || li.title,
      taxLabel: li.metadata?.taxLabel || "",
      variant: li.variant_title || li.subtitle || "",
      variantId: li.variant_id,
      price: li.unit_price,
      quantity: li.quantity,
    }));
    persistCart();
    renderCart();
  } catch { /* fire-and-forget */ }
}

function persistCustomer(customer) {
  state.customer = customer;
  localStorage.setItem("lactolife_customer", JSON.stringify(customer));
  renderAccountState();
  renderCart();
}

function persistSession(token, customer) {
  const hadToken = !!state.sessionToken;
  state.sessionToken = token || "";
  if (state.sessionToken) {
    localStorage.setItem("lactolife_token", state.sessionToken);
    // Restaurar carrito desde el servidor si el local está vacío
    serverCartRestore();
    // Suscribir a push notifications al iniciar sesión
    initPushNotifications().catch(() => {});
  } else {
    if (hadToken) removePushSubscription().catch(() => {}); // dar de baja al cerrar sesión
    localStorage.removeItem("lactolife_token");
    setServerCartId(null); // limpiar cart server al cerrar sesión
  }
  if (customer) persistCustomer(customer);
  renderAccountState();
  renderCart();
}

function customerIsComplete(customer = state.customer) {
  if (!customer || !state.sessionToken) return false;
  return [
    "customerType",
    "fullName",
    "idType",
    "idNumber",
    "email",
    "phone",
    "address",
    "cityZone",
  ].every((field) => String(customer[field] || "").trim());
}

function isLoggedIn() {
  return !!(state.sessionToken && state.customer);
}

function renderAccountState() {
  const loginButton = document.querySelector("#openLogin");
  const registerButton = document.querySelector("#openRegister");
  const loggedIn = isLoggedIn();

  if (loggedIn) {
    const firstName = (state.customer?.fullName || "Mi cuenta").split(" ")[0];
    if (loginButton) { loginButton.textContent = firstName; loginButton.title = state.customer?.fullName || ""; }
    if (registerButton) registerButton.hidden = true;
  } else {
    if (loginButton) { loginButton.textContent = "Ingresar"; loginButton.title = ""; }
    if (registerButton) { registerButton.hidden = false; registerButton.textContent = "Registrarse"; }
  }

  let logoutBtn = document.querySelector("#logoutButton");
  if (loggedIn && !logoutBtn) {
    logoutBtn = document.createElement("button");
    logoutBtn.id = "logoutButton";
    logoutBtn.type = "button";
    logoutBtn.className = "account-button logout-button";
    logoutBtn.textContent = "Salir";
    logoutBtn.addEventListener("click", async () => {
      try {
        await fetch(`${apiBase}/store/lactolife/customers/me`, {
          method: "DELETE",
          headers: apiHeaders(),
          credentials: "same-origin",
        });
      } catch { /* ignorar errores de red */ }
      state.sessionToken = "";
      state.customer = null;
      localStorage.removeItem("lactolife_token");
      localStorage.removeItem("lactolife_customer");
      renderAccountState();
      renderCart();
    });
    if (loginButton) loginButton.insertAdjacentElement("afterend", logoutBtn);
  } else if (!loggedIn && logoutBtn) {
    logoutBtn.remove();
  }
}

function apiHeaders(extra = {}) {
  return {
    Accept: "application/json",
    "x-publishable-api-key": PUBLISHABLE_KEY,
    ...(state.sessionToken ? { "Authorization": `Bearer ${state.sessionToken}` } : {}),
    ...extra,
  };
}

async function authRequest(path, payload) {
  if (!apiBase) throw new Error("La API no esta disponible al abrir el archivo local.");
  const response = await fetch(`${apiBase}${path}`, {
    method: "POST",
    headers: apiHeaders({ "Content-Type": "application/json" }),
    credentials: "same-origin",
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = Array.isArray(data.errors) ? data.errors.join(", ") : `Error ${response.status}`;
    throw new Error(message);
  }
  return data;
}

function openRegisterModal() {
  let modal = document.querySelector("#accountModal");
  if (!modal) {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<aside class="modal-panel open" id="accountModal" aria-label="Registro de cliente">
        <div class="modal-backdrop" data-close-account></div>
        <form class="modal-card" id="accountForm">
          <div class="modal-head">
            <div><p class="eyebrow">Registro</p><h2>Datos para factura y entrega</h2></div>
            <button class="icon-button" type="button" data-close-account>x</button>
          </div>
          <div class="social-signin" aria-label="Registro con redes sociales">
            <button type="button" data-provider="google" onclick="window.location.href=apiBase+'/store/lactolife/auth/google'">Continuar con Google</button>
            <button type="button" data-provider="facebook" onclick="window.location.href=apiBase+'/store/lactolife/auth/facebook'">Continuar con Facebook</button>
          </div>
          <p class="form-note">Con Google o Facebook solo necesitas completar dirección y datos de facturación.</p>
          <div class="account-grid">
            <label>Tipo de cliente<select name="customerType" required><option value="">Seleccionar</option><option>Persona natural</option><option>Empresa</option></select></label>
            <label>Nombre completo o razón social<input name="fullName" required autocomplete="name" /></label>
            <label>Tipo de identificación<select name="idType" required><option value="">Seleccionar</option><option>Cédula de ciudadanía</option><option>Cédula de extranjería</option><option>NIT</option><option>Pasaporte</option></select></label>
            <label>Número de identificación<input name="idNumber" required /></label>
            <label>Correo para envío de factura<input name="email" type="email" required autocomplete="email" /></label>
            <label>Teléfono de contacto<input name="phone" type="tel" required autocomplete="tel" /></label>
            <label>Contraseña<input name="password" type="password" required minlength="8" autocomplete="new-password" /></label>
            <label>Confirmar contraseña<input name="passwordConfirm" type="password" required minlength="8" autocomplete="new-password" /></label>
            <label class="full">Dirección completa<input name="address" required autocomplete="street-address" placeholder="Dirección, barrio, torre/apto, indicaciones" /></label>
            <label>Ciudad o zona<select name="cityZone" required><option value="">Seleccionar</option><option>Bogotá</option><option>Chía</option><option>Cajicá</option><option>Sopó</option><option>Briceño</option><option>Tocancipá</option></select></label>
            <label>Sede / punto de entrega<input name="branch" placeholder="Opcional" /></label>
          </div>
          <p class="form-note">Los pedidos se notifican a info@lactolife.com y facturador@lactolife.com. El contacto operativo queda por WhatsApp o correo.</p>
          <p class="form-note order-status" id="registerStatus" aria-live="polite"></p>
          <button class="checkout-button" type="submit">Registrarse</button>
        </form>
      </aside>`,
    );
    modal = document.querySelector("#accountModal");
    modal.querySelectorAll("[data-close-account]").forEach((button) => button.addEventListener("click", closeAccountModal));
    modal.querySelector("#accountForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget).entries());
      const status = modal.querySelector("#registerStatus");
      if (data.password !== data.passwordConfirm) {
        status.textContent = "Las contraseñas no coinciden.";
        return;
      }
      status.textContent = "Creando cuenta...";
      try {
        delete data.passwordConfirm;
        const result = await authRequest("/store/lactolife/customers/register", data);
        persistSession(result.token, result.customer);
        syncCustomerFields();
        status.textContent = "Cuenta creada.";
        closeAccountModal();
      } catch (error) {
        status.textContent = `No se pudo registrar: ${error.message}`;
      }
    });
  }

  modal.classList.add("open");
  modal.querySelector("#accountForm").reset();
  if (state.customer) {
    Object.entries(state.customer).forEach(([key, value]) => {
      const field = modal.querySelector(`[name="${key}"]`);
      if (field) field.value = value;
    });
  }
  modal.querySelector('[name="password"]').value = "";
  modal.querySelector('[name="passwordConfirm"]').value = "";
}

function openLoginModal() {
  let modal = document.querySelector("#loginModal");
  if (!modal) {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<aside class="modal-panel open" id="loginModal" aria-label="Ingreso de cliente">
        <div class="modal-backdrop" data-close-login></div>
        <form class="modal-card login-card" id="loginForm">
          <div class="modal-head">
            <div><p class="eyebrow">Ingreso</p><h2>Entrar a mi cuenta</h2></div>
            <button class="icon-button" type="button" data-close-login>x</button>
          </div>
          <div class="social-signin" aria-label="Ingreso con redes sociales">
            <button type="button" data-provider="google" onclick="window.location.href=apiBase+'/store/lactolife/auth/google'">Entrar con Google</button>
            <button type="button" data-provider="facebook" onclick="window.location.href=apiBase+'/store/lactolife/auth/facebook'">Entrar con Facebook</button>
          </div>
          <p class="form-note">Con Google ingresas directo. Si es tu primera vez, completarás tus datos de entrega.</p>
          <div class="account-grid">
            <label class="full">Correo<input name="email" type="email" required autocomplete="email" /></label>
            <label class="full">Contraseña<input name="password" type="password" required autocomplete="current-password" /></label>
          </div>
          <p class="form-note order-status" id="loginStatus" aria-live="polite"></p>
          <button class="checkout-button" type="submit">Ingresar</button>
          <button class="text-button" type="button" data-open-register>Crear cuenta nueva</button>
        </form>
      </aside>`,
    );
    modal = document.querySelector("#loginModal");
    modal.querySelectorAll("[data-close-login]").forEach((button) => button.addEventListener("click", closeLoginModal));
    modal.querySelector("[data-open-register]").addEventListener("click", () => {
      closeLoginModal();
      openRegisterModal();
    });
    modal.querySelector("#loginForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const status = modal.querySelector("#loginStatus");
      const data = Object.fromEntries(new FormData(event.currentTarget).entries());
      status.textContent = "Ingresando...";
      try {
        const result = await authRequest("/store/lactolife/customers/login", data);
        persistSession(result.token, result.customer);
        syncCustomerFields();
        status.textContent = "Ingreso correcto.";
        closeLoginModal();
        renderCart();
      } catch (error) {
        status.textContent = "Correo o contraseña incorrectos.";
      }
    });
  }
  modal.classList.add("open");
  modal.querySelector("#loginForm").reset();
}

function closeAccountModal() {
  document.querySelector("#accountModal")?.classList.remove("open");
}

function closeLoginModal() {
  document.querySelector("#loginModal")?.classList.remove("open");
}

function openContactModal() {
  let modal = document.querySelector("#contactModal");
  if (!modal) {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<aside class="modal-panel open" id="contactModal" aria-label="Contacto">
        <div class="modal-backdrop" data-close-contact></div>
        <section class="modal-card contact-card">
          <div class="modal-head">
            <div><p class="eyebrow">Contacto</p><h2>Habla con Lactolife</h2></div>
            <button class="icon-button" type="button" data-close-contact>x</button>
          </div>
          <p>Para pedidos y soporte puedes escribirnos por WhatsApp o al correo de contacto.</p>
          <a class="contact-action" href="https://wa.me/573176390472" target="_blank" rel="noreferrer">WhatsApp 317 639 0472</a>
          <a class="contact-action secondary" href="mailto:info@lactolife.com">info@lactolife.com</a>
        </section>
      </aside>`,
    );
    modal = document.querySelector("#contactModal");
    modal.querySelectorAll("[data-close-contact]").forEach((button) => button.addEventListener("click", closeContactModal));
  }
  modal.classList.add("open");
}

function closeContactModal() {
  document.querySelector("#contactModal")?.classList.remove("open");
}

function syncCustomerFields() {
  if (!state.customer) return;
  const fields = {
    customerName: state.customer.fullName,
    customerDocument: state.customer.idNumber,
    customerPhone: state.customer.phone,
    customerAddress: state.customer.address,
    deliveryZone: state.customer.cityZone,
  };
  Object.entries(fields).forEach(([id, value]) => {
    const field = document.querySelector(`#${id}`);
    if (field) field.value = value || "";
  });
}

function categories() {
  return ["Todos", ...new Set(products.map((product) => product.category))];
}

async function loadRemoteCatalog() {
  if (!apiBase) return;
  try {
    const response = await fetch(`${apiBase}/store/lactolife/products`, {
      headers: apiHeaders(),
      credentials: "same-origin",
    });
    if (!response.ok) throw new Error(`Catalog API returned ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.products) || !data.products.length) return;
    products = data.products;
    state.catalogSource = "api";
    renderCategoryNav();
    renderFilters();
    renderSideFilters();
    renderProducts();
  } catch (error) {
    console.warn("Using local Lactolife catalog fallback.", error);
  }
}

async function loadCurrentCustomer() {
  if (!apiBase || !state.sessionToken) {
    renderAccountState();
    renderCart();
    return;
  }

  try {
    const response = await fetch(`${apiBase}/store/lactolife/customers/me`, {
      headers: apiHeaders(),
      credentials: "same-origin",
    });
    if (!response.ok) throw new Error(`Customer API returned ${response.status}`);
    const data = await response.json();
    persistSession(state.sessionToken, data.customer);
    syncCustomerFields();
  } catch (error) {
    state.sessionToken = "";
    localStorage.removeItem("lactolife_token");
    renderAccountState();
    renderCart();
  }
}

function categoryHref(category) {
  const paths = {
    "Todos": "./index.html#destacados",
    "Queso fresco": "./queso-fresco.html",
    "Queso madurado": "./queso-madurado.html",
    "Lácteos": "./lacteos.html",
    "Yogurt": "./yogurt.html",
    "Probióticos": "./probioticos.html",
  };
  return paths[category] || "./index.html#destacados";
}

function setCategory(category, replaceUrl = true) {
  state.category = category;
  if (replaceUrl) {
    window.location.href = categoryHref(category);
    return;
  }
  renderFilters();
  renderCategoryNav();
  renderProducts();
}

function renderCategoryNav() {
  categoryNav.innerHTML = "";
  categories().forEach((category) => {
    const link = document.createElement("a");
    link.href = categoryHref(category);
    link.textContent = category === "Todos" ? "Inicio" : category;
    link.className = category === state.category ? "active" : "";
    link.addEventListener("click", (event) => {
      event.preventDefault();
      setCategory(category);
      document.querySelector("#destacados").scrollIntoView({ behavior: "smooth" });
    });
    categoryNav.append(link);
  });
  const contact = document.createElement("a");
  contact.href = "#contacto";
  contact.textContent = "Contacto";
  contact.addEventListener("click", (event) => {
    event.preventDefault();
    openContactModal();
  });
  categoryNav.append(contact);
}

function renderFilters() {
  filters.innerHTML = "";
  categories().forEach((category) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = category === "Todos" ? "Destacados" : category;
    button.className = category === state.category ? "active" : "";
    button.addEventListener("click", () => setCategory(category));
    filters.append(button);
  });
}

function productAudience(product) {
  if (!product.id.startsWith("probiotico-")) return "";
  return product.id.replace("probiotico-", "");
}

function renderSideFilters() {
  const sidebar = document.querySelector(".shop-sidebar");
  if (!sidebar) return;
  const filtersForPage =
    state.category === "Probióticos"
      ? [
          ["all", "Todo"],
          ["perro", probioticFilters.perro],
          ["gato", probioticFilters.gato],
          ["humano", probioticFilters.humano],
        ]
      : [["all", "Todo"], ...(categoryFilters[state.category] || [])];

  if (!filtersForPage.some(([value]) => value === state.filter)) {
    state.filter = "all";
  }

  sidebar.innerHTML = "";

  // En páginas de categoría (queso-fresco.html, etc.) mostrar enlace de regreso
  if (pageCategory) {
    const backLink = document.createElement("a");
    backLink.href = "./index.html";
    backLink.className = "sidebar-back-link";
    backLink.textContent = "← Todas las categorías";
    sidebar.append(backLink);

    const sep = document.createElement("hr");
    sep.className = "sidebar-sep";
    sidebar.append(sep);
  }

  filtersForPage.forEach(([value, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.filter = value;
    button.textContent = label;
    button.classList.toggle("active", value === state.filter);
    button.addEventListener("click", () => {
      state.filter = value;
      renderSideFilters();
      renderProducts();
    });
    sidebar.append(button);
  });
}

// Palabras clave adicionales por filtro (para productos que no tienen la keyword en su nombre/id)
const filterAliases = {
  "bocconcini": ["ovoline"],
};

function matchesFilterKeyword(keyword, filter) {
  if (filter === "all") return true;
  const aliases = filterAliases[filter] || [];
  return keyword.includes(filter) || aliases.some((alias) => keyword.includes(alias));
}

function matchingProducts() {
  const query = state.search.trim().toLowerCase();
  const filtered = products.filter((product) => {
    // Con búsqueda activa se ignora la categoría y se busca en toda la tienda
    const matchesCategory = query
      ? true
      : state.category === "Todos"
        ? featuredProductIds.includes(product.id)
        : product.category === state.category;
    const matchesSearch =
      !query ||
      product.name.toLowerCase().includes(query) ||
      product.category.toLowerCase().includes(query);
    const keyword = `${product.id} ${product.name}`.toLowerCase();
    const categoryKeywordMatch =
      categoryFilters[state.category] &&
      ((state.filter !== "otros" && matchesFilterKeyword(keyword, state.filter)) ||
        (state.filter === "otros" &&
          !categoryFilters[state.category]
          .filter(([value]) => value !== "otros")
          .some(([value]) => matchesFilterKeyword(keyword, value))));
    const matchesFilter =
      state.filter === "all" ||
      productAudience(product) === state.filter ||
      categoryKeywordMatch;
    return matchesCategory && matchesSearch && matchesFilter;
  });
  // Orden alfabético por nombre
  return filtered.sort((a, b) => a.name.localeCompare(b.name, "es"));
}

function renderProducts() {
  grid.innerHTML = "";
  grid.classList.toggle("compact-view", state.view === "compact");
  const visibleProducts = matchingProducts();
  const query = state.search.trim();
  if (query) {
    catalogEyebrow.textContent = "Búsqueda";
    catalogTitle.textContent = `"${query}"`;
    catalogCount.textContent = `${visibleProducts.length} producto${visibleProducts.length !== 1 ? "s" : ""}`;
  } else {
    catalogEyebrow.textContent = state.category === "Todos" ? "Más vendidos" : "Categoría";
    catalogTitle.textContent = state.category === "Todos" ? "Destacados de la tienda" : state.category;
    catalogCount.textContent = state.category === "Todos" ? "Selección inicial" : `${visibleProducts.length} productos`;
  }

  visibleProducts.forEach((product) => {
    const node = template.content.firstElementChild.cloneNode(true);
    const imageSlot = node.querySelector(".product-image");
    const meta = node.querySelector(".product-meta");
    const title = node.querySelector("h3");
    const select = node.querySelector("select");
    const price = node.querySelector(".price");
    const button = node.querySelector("button");

    const image = document.createElement("img");
    image.loading = "lazy";
    if (product.image) {
      image.src = `./public/images/productos/${product.image}`;
      image.alt = product.name;
    } else {
      image.className = "placeholder-image";
      image.src = "./public/images/brand/logo.png";
      image.alt = `${product.name} - imagen en preparación`;
    }
    imageSlot.append(image);

    meta.innerHTML = `<span class="chip">${product.category}</span><span class="chip tax">${product.taxLabel}</span>`;
    title.textContent = product.name;
    product.variants.forEach((variant, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = `${variant.label} - ${formatPrice(variant.price)}`;
      select.append(option);
    });

    const updateVariantState = () => {
      const variant = product.variants[Number(select.value)];
      price.textContent = formatPrice(variant.price);
      // available === 0 → agotado; null o > 0 → disponible
      const outOfStock = variant.available === 0;
      button.disabled = outOfStock;
      button.textContent = outOfStock ? "Agotado" : "Agregar al carrito";
      button.classList.toggle("out-of-stock", outOfStock);
    };
    select.addEventListener("change", updateVariantState);
    updateVariantState();

    button.addEventListener("click", () => {
      const variant = product.variants[Number(select.value)];
      if (variant.available === 0) return;
      addToCart(product, variant);
    });

    grid.append(node);
  });
}

function cartKey(productId, variantLabel) {
  return `${productId}:${variantLabel}`;
}

function addToCart(product, variant) {
  const key = cartKey(product.id, variant.label);
  const item = state.cart.find((entry) => entry.key === key);
  if (item) {
    item.quantity += 1;
  } else {
    state.cart.push({
      key,
      productId: product.id,
      name: product.name,
      taxLabel: product.taxLabel,
      variant: variant.label,
      variantId: variant.id || null,   // ID nativo del variant para CartModule
      price: variant.price,
      quantity: 1,
    });
  }
  persistCart();
  renderCart();
  openCart();
  // Sincronizar en background con el CartModule nativo
  if (variant.id) serverCartAddItem(variant.id, 1);
}

function subtotal() {
  return state.cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
}

function shippingFor(value) {
  if (value === 0) return 0;
  if (value >= 150000) return 0;
  return 7500;
}

function taxSummary() {
  return state.cart.reduce(
    (summary, item) => {
      const line = item.price * item.quantity;
      if (item.taxLabel === "IVA incluido") {
        const base = Math.round(line / 1.19);
        summary.taxableBase += base;
        summary.vat += line - base;
      } else {
        summary.taxFree += line;
      }
      return summary;
    },
    { taxableBase: 0, vat: 0, taxFree: 0 },
  );
}

function renderCart() {
  if (!document.querySelector("#taxFreeTotal")) {
    subtotalEl.closest("div").insertAdjacentHTML(
      "afterend",
      '<div class="tax-row"><span>Productos sin IVA</span><strong id="taxFreeTotal">$0</strong></div><div class="tax-row"><span>Base gravada</span><strong id="taxableBase">$0</strong></div><div class="tax-row"><span>IVA incluido</span><strong id="vatTotal">$0</strong></div>',
    );
  }
  const value = subtotal();
  const shipping = shippingFor(value);
  const total = value + shipping;
  const count = state.cart.reduce((sum, item) => sum + item.quantity, 0);
  const tax = taxSummary();

  cartCount.textContent = String(count);
  subtotalEl.textContent = formatPrice(value);
  shippingEl.textContent = shipping === 0 && value > 0 ? "Gratis" : formatPrice(shipping);
  totalEl.textContent = formatPrice(total);
  document.querySelector("#taxFreeTotal").textContent = formatPrice(tax.taxFree);
  document.querySelector("#taxableBase").textContent = formatPrice(tax.taxableBase);
  document.querySelector("#vatTotal").textContent = formatPrice(tax.vat);

  checkoutButton.disabled = value < 120000 || !customerIsComplete();
  if (value === 0) {
    noticeEl.textContent = "Agrega productos para armar tu pedido.";
  } else if (value < 120000) {
    noticeEl.textContent = `Faltan ${formatPrice(120000 - value)} para el pedido mínimo.`;
  } else if (!customerIsComplete()) {
    noticeEl.textContent = "Para comprar este pedido primero debes registrarte o ingresar a tu cuenta.";
  } else if (value < 150000) {
    noticeEl.textContent = `Agrega ${formatPrice(150000 - value)} más para envío gratis.`;
  } else {
    noticeEl.textContent = "Tu pedido aplica para envío gratis.";
  }

  cartItems.innerHTML = "";
  if (!state.cart.length) {
    cartItems.innerHTML = '<p class="empty-cart">Tu carrito está vacío por ahora.</p>';
    return;
  }

  state.cart.forEach((item) => {
    const row = document.createElement("article");
    row.className = "cart-item";
    row.innerHTML = `
      <div>
        <h3>${item.name}</h3>
        <p>${item.variant} · ${formatPrice(item.price)} c/u</p>
      </div>
      <strong>${formatPrice(item.price * item.quantity)}</strong>
      <div class="quantity-controls">
        <button type="button" aria-label="Quitar una unidad">-</button>
        <span>${item.quantity}</span>
        <button type="button" aria-label="Agregar una unidad">+</button>
      </div>
    `;
    const [minus, plus] = row.querySelectorAll("button");
    minus.addEventListener("click", () => updateQuantity(item.key, -1));
    plus.addEventListener("click", () => updateQuantity(item.key, 1));
    cartItems.append(row);
  });
}

function updateQuantity(key, delta) {
  const item = state.cart.find((entry) => entry.key === key);
  if (!item) return;
  item.quantity += delta;
  if (item.quantity <= 0) {
    state.cart = state.cart.filter((entry) => entry.key !== key);
  }
  persistCart();
  renderCart();
}

function openCart() {
  cartPanel.classList.add("open");
  cartPanel.setAttribute("aria-hidden", "false");
}

function closeCart() {
  cartPanel.classList.remove("open");
  cartPanel.setAttribute("aria-hidden", "true");
}

function orderMessage() {
  const value = subtotal();
  const shipping = shippingFor(value);
  const tax = taxSummary();
  const customer = state.customer;
  const lines = state.cart.map(
    (item) => `- ${item.quantity} x ${item.name} (${item.variant}) - ${formatPrice(item.price * item.quantity)}`,
  );
  return [
    "Hola Lactolife, quiero hacer este pedido:",
    ...lines,
    `Subtotal: ${formatPrice(value)}`,
    `Productos sin IVA: ${formatPrice(tax.taxFree)}`,
    `Base gravada: ${formatPrice(tax.taxableBase)}`,
    `IVA incluido: ${formatPrice(tax.vat)}`,
    `Flete: ${shipping === 0 ? "Gratis" : formatPrice(shipping)}`,
    `Total estimado: ${formatPrice(value + shipping)}`,
    `Fecha del pedido: ${new Date().toLocaleDateString("es-CO")}`,
    `Cliente: ${customer.fullName}`,
    `Tipo de cliente: ${customer.customerType}`,
    `ID: ${customer.idType} ${customer.idNumber}`,
    `Correo para envío de factura: ${customer.email}`,
    `Teléfono: ${customer.phone}`,
    `Dirección: ${customer.address}`,
    `Zona de entrega: ${customer.cityZone}`,
    `Sede: ${customer.branch || "No aplica"}`,
    `Medio de pago: ${paymentMethods[state.paymentMethod] || state.paymentMethod}`,
  ].join("\n");
}

function checkout() {
  const value = subtotal();
  if (value < 120000) return;
  if (!customerIsComplete()) {
    openRegisterModal();
    return;
  }
  openCheckoutModal();
}

function openCheckoutModal() {
  // Clear any previous error when reopening checkout
  const prevStatus = document.querySelector("#checkoutStatus");
  if (prevStatus) prevStatus.textContent = "";
  let modal = document.querySelector("#checkoutModal");
  if (!modal) {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<aside class="modal-panel open" id="checkoutModal" aria-label="Checkout">
        <div class="modal-backdrop" data-close-checkout></div>
        <section class="modal-card checkout-card">
          <div class="modal-head">
            <div><p class="eyebrow">Checkout</p><h2>Confirmar pedido</h2></div>
            <button class="icon-button" type="button" data-close-checkout>x</button>
          </div>
          <div class="checkout-lines" id="checkoutLines"></div>
          <div class="checkout-summary" id="checkoutSummary"></div>
          <label class="payment-field">Medio de pago
            <select id="checkoutPaymentMethod" required>
              <option value="">Seleccionar</option>
              <option value="avalpay" disabled>${paymentMethods.avalpay} (próximamente)</option>
              <option value="mercadopago">${paymentMethods.mercadopago}</option>
            </select>
          </label>
          <p class="form-note">En backend este paso debe crear la orden, iniciar el pago y notificar automáticamente a Lactolife.</p>
          <p class="form-note order-status" id="checkoutStatus" aria-live="polite"></p>
          <button id="submitOrderButton" class="checkout-button" type="button">Proceder al pago</button>
        </section>
      </aside>`,
    );
    modal = document.querySelector("#checkoutModal");
    modal.querySelectorAll("[data-close-checkout]").forEach((button) => button.addEventListener("click", closeCheckoutModal));
    modal.querySelector("#checkoutPaymentMethod").addEventListener("change", (event) => {
      state.paymentMethod = event.target.value;
      localStorage.setItem("lactolife_payment_method", state.paymentMethod);
      renderCheckout();
    });
    modal.querySelector("#submitOrderButton").addEventListener("click", submitOrder);
  }
  closeCart();
  modal.classList.add("open");
  modal.querySelector("#checkoutPaymentMethod").value = state.paymentMethod;
  renderCheckout();
}

function closeCheckoutModal() {
  document.querySelector("#checkoutModal")?.classList.remove("open");
}

function renderCheckout() {
  const value = subtotal();
  const shipping = shippingFor(value);
  const tax = taxSummary();
  const customer = state.customer;
  const lines = document.querySelector("#checkoutLines");
  const summary = document.querySelector("#checkoutSummary");
  const submit = document.querySelector("#submitOrderButton");
  const status = document.querySelector("#checkoutStatus");
  if (!lines || !summary || !submit) return;
  lines.innerHTML = state.cart
    .map(
      (item) =>
        `<article><span>${item.quantity} x ${item.name}<small>${item.variant}</small></span><strong>${formatPrice(item.price * item.quantity)}</strong></article>`,
    )
    .join("");
  summary.innerHTML = `
    <div><span>Cliente</span><strong>${customer.fullName}</strong></div>
    <div><span>Entrega</span><strong>${customer.cityZone}</strong></div>
    <div><span>Subtotal</span><strong>${formatPrice(value)}</strong></div>
    <div><span>Productos sin IVA</span><strong>${formatPrice(tax.taxFree)}</strong></div>
    <div><span>Base gravada</span><strong>${formatPrice(tax.taxableBase)}</strong></div>
    <div><span>IVA incluido</span><strong>${formatPrice(tax.vat)}</strong></div>
    <div><span>Flete</span><strong>${shipping === 0 ? "Gratis" : formatPrice(shipping)}</strong></div>
    <div class="total-row"><span>Total</span><strong>${formatPrice(value + shipping)}</strong></div>
  `;
  submit.disabled = !state.paymentMethod || state.orderSubmitting;
  submit.textContent = state.orderSubmitting ? "Creando pedido..." : "Proceder al pago";
  if (status && !state.orderSubmitting) {
    // Only clear status if it doesn't already contain an error message
    if (!status.textContent || status.textContent.startsWith("Selecciona")) {
      status.textContent = state.paymentMethod ? "" : "Selecciona un medio de pago para continuar.";
    }
  }
}

function orderPayload() {
  return {
    customer: state.customer,
    items: state.cart.map((item) => ({
      productId: item.productId,
      variant: item.variant,
      quantity: item.quantity,
    })),
    paymentMethod: state.paymentMethod,
  };
}

async function submitOrder() {
  if (!state.paymentMethod) return;
  const status = document.querySelector("#checkoutStatus");
  state.orderSubmitting = true;
  if (status) status.textContent = "Creando pedido en Lactolife...";
  renderCheckout();

  try {
    if (!apiBase) throw new Error("La API no esta disponible al abrir el archivo local.");
    const response = await fetch(`${apiBase}/store/lactolife/orders`, {
      method: "POST",
      headers: apiHeaders({ "Content-Type": "application/json" }),
      credentials: "same-origin",
      body: JSON.stringify(orderPayload()),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = Array.isArray(data.errors) ? data.errors.join(", ") : `Error ${response.status}`;
      throw new Error(message);
    }

    state.cart = [];
    persistCart();
    setServerCartId(null);
    renderCart();

    if (data.checkout_url) {
      const label = state.paymentMethod === "avalpay" ? "Redirigiendo a AvalPay..." : "Redirigiendo a MercadoPago...";
      if (status) status.textContent = label;
      setTimeout(() => { window.location.href = data.checkout_url; }, 600);
      return;
    }

    if (status) {
      const payLabel = `Pedido ${data.order?.id || ""} creado.`;
      status.textContent = payLabel;
    }
    setTimeout(closeCheckoutModal, 2200);
  } catch (error) {
    if (status) {
      status.textContent = `No se pudo crear el pedido: ${error.message}`;
    }
  } finally {
    state.orderSubmitting = false;
    renderCheckout();
  }
}

document.querySelector("#searchInput").addEventListener("input", (event) => {
  state.search = event.target.value;
  renderProducts();
});
document.querySelector("#openCart").addEventListener("click", openCart);
document.querySelector("#openLogin")?.addEventListener("click", () => {
  if (isLoggedIn()) {
    window.location.href = "./cuenta.html";
  } else {
    openLoginModal();
  }
});
document.querySelector("#openRegister")?.addEventListener("click", openRegisterModal);
document.querySelector("[data-scroll-categories]")?.addEventListener("click", () => {
  document.querySelector("#categorias").scrollIntoView({ behavior: "smooth" });
});
document.querySelectorAll("[data-view]").forEach((button) => {
  button.classList.toggle("active", button.dataset.view === state.view);
  button.addEventListener("click", () => {
    state.view = button.dataset.view;
    localStorage.setItem("lactolife_view", state.view);
    document.querySelectorAll("[data-view]").forEach((viewButton) => {
      viewButton.classList.toggle("active", viewButton === button);
    });
    renderProducts();
  });
});
document.querySelector("#closeCart").addEventListener("click", closeCart);
document.querySelector("#closeCartBackdrop").addEventListener("click", closeCart);
checkoutButton.addEventListener("click", checkout);
checkoutButton.textContent = "Ir a checkout";
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  closeCart();
  closeAccountModal();
  closeLoginModal();
  closeContactModal();
  closeCheckoutModal();
});

renderCategoryNav();
renderFilters();
renderSideFilters();
renderAccountState();
syncCustomerFields();
renderProducts();
renderCart();
loadCurrentCustomer();
loadRemoteCatalog();

// Handle MercadoPago return redirects (?mp_status=success|pending|failure&order=ll_...)
(function handleMpReturn() {
  const mpStatus = params.get("mp_status");
  if (!mpStatus) return;

  const orderId = params.get("order") || "";
  const messages = {
    success: `Pago aprobado. Tu pedido ${orderId} ha sido confirmado. Te llegará un correo con el resumen.`,
    pending: `Tu pago está en proceso. Cuando sea aprobado confirmaremos tu pedido ${orderId}.`,
    failure: `El pago no pudo procesarse. Puedes intentarlo de nuevo o elegir otro medio de pago.`,
  };
  const message = messages[mpStatus] || `Estado de pago: ${mpStatus}.`;

  // Clean URL so the banner doesn't reappear on reload
  const cleanUrl = new URL(window.location.href);
  cleanUrl.searchParams.delete("mp_status");
  cleanUrl.searchParams.delete("order");
  cleanUrl.searchParams.delete("collection_id");
  cleanUrl.searchParams.delete("collection_status");
  cleanUrl.searchParams.delete("payment_id");
  cleanUrl.searchParams.delete("status");
  cleanUrl.searchParams.delete("external_reference");
  cleanUrl.searchParams.delete("payment_type");
  cleanUrl.searchParams.delete("merchant_order_id");
  cleanUrl.searchParams.delete("preference_id");
  history.replaceState(null, "", cleanUrl.toString());

  const banner = document.createElement("div");
  banner.className = `mp-return-banner mp-return-${mpStatus}`;
  banner.setAttribute("role", "alert");
  banner.innerHTML = `<span>${message}</span><button type="button" aria-label="Cerrar">&times;</button>`;
  banner.querySelector("button").addEventListener("click", () => banner.remove());
  document.body.prepend(banner);
})();

function openCompleteProfileModal(provider) {
  let modal = document.querySelector("#completeProfileModal");
  if (!modal) {
    document.body.insertAdjacentHTML("beforeend", `
      <aside class="modal-panel open" id="completeProfileModal" aria-label="Completar perfil">
        <div class="modal-backdrop" id="completeProfileBackdrop"></div>
        <section class="modal-card account-card">
          <div class="modal-header">
            <div>
              <p class="eyebrow">BIENVENIDO</p>
              <h2>Completa tus datos de entrega</h2>
            </div>
            <button class="icon-button" type="button" id="closeCompleteProfile">x</button>
          </div>
          <p class="form-note" style="margin-bottom:12px">Iniciaste sesión con ${provider}. Solo necesitamos tu dirección y datos de facturación para procesar pedidos.</p>
          <div class="account-grid">
            <label>Tipo de cliente<select name="customerType" required><option value="">Seleccionar</option><option>Persona natural</option><option>Empresa</option></select></label>
            <label>Nombre completo o razón social<input name="fullName" required autocomplete="name" /></label>
            <label>Tipo de identificación<select name="idType" required><option value="">Seleccionar</option><option>Cédula de ciudadanía</option><option>Cédula de extranjería</option><option>NIT</option><option>Pasaporte</option></select></label>
            <label>Número de identificación<input name="idNumber" required /></label>
            <label>Teléfono de contacto<input name="phone" type="tel" required autocomplete="tel" /></label>
            <label class="full">Dirección completa<input name="address" required autocomplete="street-address" placeholder="Dirección, barrio, torre/apto, indicaciones" /></label>
            <label>Ciudad o zona<select name="cityZone" required><option value="">Seleccionar</option><option>Bogotá</option><option>Chía</option><option>Cajicá</option><option>Sopó</option><option>Briceño</option><option>Tocancipá</option></select></label>
            <label>Sede / punto de entrega<input name="branch" placeholder="Opcional" /></label>
          </div>
          <p class="form-note order-status" id="completeProfileStatus" aria-live="polite"></p>
          <button id="submitCompleteProfile" class="checkout-button" type="button">Guardar y continuar</button>
        </section>
      </aside>
    `);
    modal = document.querySelector("#completeProfileModal");

    // Pre-llenar nombre si viene de OAuth
    if (state.customer?.fullName) {
      modal.querySelector("[name='fullName']").value = state.customer.fullName;
    }

    document.querySelector("#closeCompleteProfile").addEventListener("click", () => modal.remove());
    document.querySelector("#completeProfileBackdrop").addEventListener("click", () => modal.remove());

    document.querySelector("#submitCompleteProfile").addEventListener("click", async () => {
      const status = document.querySelector("#completeProfileStatus");
      const btn = document.querySelector("#submitCompleteProfile");
      const form = modal.querySelector(".account-grid");
      const data = {};
      form.querySelectorAll("[name]").forEach(el => { data[el.name] = el.value.trim(); });

      const required = ["customerType", "fullName", "idType", "idNumber", "phone", "address", "cityZone"];
      const missing = required.filter(f => !data[f]);
      if (missing.length) {
        status.textContent = "Por favor completa todos los campos obligatorios.";
        return;
      }

      btn.disabled = true;
      status.textContent = "Guardando...";

      try {
        const response = await fetch(`${apiBase}/store/lactolife/customers/me`, {
          method: "PATCH",
          headers: apiHeaders({ "Content-Type": "application/json" }),
          credentials: "same-origin",
          body: JSON.stringify(data),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.errors?.join(", ") || `Error ${response.status}`);

        persistSession(state.sessionToken, result.customer);
        renderAccountState();
        modal.remove();

        const banner = document.createElement("div");
        banner.className = "mp-return-banner mp-return-success";
        banner.setAttribute("role", "alert");
        banner.innerHTML = `<span>¡Perfil completado! Ya puedes hacer pedidos.</span><button type="button" aria-label="Cerrar">&times;</button>`;
        banner.querySelector("button").addEventListener("click", () => banner.remove());
        document.body.prepend(banner);
      } catch (err) {
        status.textContent = `No se pudo guardar: ${err.message}`;
        btn.disabled = false;
      }
    });
  }
  modal.classList.add("open");
}

// Handle OAuth return (?oauth_session=TOKEN&oauth_provider=google&oauth_complete_profile=1)
(function handleOAuthReturn() {
  const oauthSession = params.get("oauth_session");
  if (!oauthSession) return;

  const provider = params.get("oauth_provider") || "google";
  const needsProfile = params.get("oauth_complete_profile") === "1";

  // Guardar sesión
  state.sessionToken = oauthSession;
  localStorage.setItem("lactolife_token", oauthSession);

  // Limpiar URL
  const cleanUrl = new URL(window.location.href);
  ["oauth_session", "oauth_provider", "oauth_complete_profile", "oauth_error"].forEach(p => cleanUrl.searchParams.delete(p));
  history.replaceState(null, "", cleanUrl.toString());

  // Cargar datos del cliente
  loadCurrentCustomer().then(() => {
    renderAccountState();
    const name = state.customer?.fullName || "";
    if (needsProfile) {
      openCompleteProfileModal(provider);
    } else {
      const banner = document.createElement("div");
      banner.className = "mp-return-banner mp-return-success";
      banner.setAttribute("role", "alert");
      banner.innerHTML = `<span>¡Bienvenido${name ? ", " + name : ""}! Sesión iniciada con ${provider}.</span><button type="button" aria-label="Cerrar">&times;</button>`;
      banner.querySelector("button").addEventListener("click", () => banner.remove());
      document.body.prepend(banner);
    }
  });
})();

// Handle OAuth errors
(function handleOAuthError() {
  const oauthError = params.get("oauth_error");
  if (!oauthError) return;
  const cleanUrl = new URL(window.location.href);
  cleanUrl.searchParams.delete("oauth_error");
  history.replaceState(null, "", cleanUrl.toString());
  const banner = document.createElement("div");
  banner.className = "mp-return-banner mp-return-failure";
  banner.setAttribute("role", "alert");
  banner.innerHTML = `<span>No se pudo iniciar sesión con Google. Intenta de nuevo o usa correo y contraseña.</span><button type="button" aria-label="Cerrar">&times;</button>`;
  banner.querySelector("button").addEventListener("click", () => banner.remove());
  document.body.prepend(banner);
})();

// ─── Web Push Notifications ───────────────────────────────────────────────────
// Solicita permiso y suscribe al cliente a notificaciones push cuando inicia sesión.
// Las notificaciones se envían desde el backend cuando cambia el estado de un pedido.

const PUSH_API = "/api/store/lactolife/push";

/** Convierte una base64url string a Uint8Array (requerido por PushManager) */
function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** Registra el Service Worker y suscribe al push si el usuario lo permite */
async function initPushNotifications() {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  if (!state.sessionToken) return; // solo si está logueado

  try {
    // Registrar el service worker
    const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;

    // Verificar permiso actual
    const permission = Notification.permission;
    if (permission === "denied") return; // usuario bloqueó, no preguntar más

    // Obtener VAPID public key del servidor
    const res = await fetch(PUSH_API);
    if (!res.ok) return;
    const { vapidPublicKey } = await res.json();

    // Verificar si ya hay una suscripción activa
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      // Pedir permiso solo si no había suscripción previa
      const result = await Notification.requestPermission();
      if (result !== "granted") return;

      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    // Enviar suscripción al servidor (asociada al JWT del cliente)
    await fetch(PUSH_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${state.sessionToken}`,
      },
      body: JSON.stringify({ subscription: sub.toJSON() }),
    });
  } catch (err) {
    console.warn("[push] No se pudo inicializar:", err.message);
  }
}

/** Elimina la suscripción push del servidor (al cerrar sesión) */
async function removePushSubscription() {
  if (!state.sessionToken) return;
  try {
    await fetch(PUSH_API, {
      method: "DELETE",
      headers: { "Authorization": `Bearer ${state.sessionToken}` },
    });
  } catch { /* silencioso */ }
}

