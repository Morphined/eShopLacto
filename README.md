# eShopLacto

Tienda online de Lactolife con frontend estatico y backend Medusa.

## Estructura

- `frontend/`: paginas HTML, estilos, scripts del carrito/cuenta/pedidos y recursos publicos.
- `backend/`: monorepo Medusa con API, integraciones de pagos, datos de productos y scripts de setup.

## Backend

Requisitos:

- Node.js 20+
- npm 11+
- PostgreSQL 15+

Comandos principales:

```bash
cd backend
npm install
npm run backend:dev
```

El backend vive en `backend/apps/backend` y expone las rutas personalizadas bajo `/api/store/lactolife`.

## Frontend

El frontend es estatico. Puede servirse desde la carpeta `frontend/` con cualquier servidor HTTP.

```bash
cd frontend
npx serve .
```

## Variables de entorno

No se versionan archivos `.env`. Configura las credenciales reales en el entorno de despliegue, incluyendo base de datos, secretos JWT/cookies, MercadoPago, AvalPay, OAuth y push notifications cuando aplique.
