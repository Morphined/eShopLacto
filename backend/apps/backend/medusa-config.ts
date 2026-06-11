import { loadEnv, defineConfig } from "@medusajs/utils"
import path from "path"

// En producción, medusa start corre desde .medusa/server/ pero el .env está en el
// directorio padre del padre (__dirname = .medusa/server/ → ../../ = apps/backend/).
// En desarrollo, __dirname es apps/backend/ y path.resolve('../..') sería el monorepo root,
// por lo que usamos la variable de entorno ENV_DIR para sobreescribir si es necesario.
const envDir = process.env.ENV_DIR
  || (process.cwd().includes(".medusa/server")
      ? path.resolve(__dirname, "..", "..")  // .medusa/server → apps/backend
      : process.cwd())

loadEnv(process.env.NODE_ENV || 'development', envDir)

module.exports = defineConfig({
  admin: {
    disable: false,
    backendUrl: "https://tienda.lactolife.com",
  },
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    redisUrl: process.env.REDIS_URL,
    http: {
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET || "dev_jwt_secret_change_me",
      cookieSecret: process.env.COOKIE_SECRET || "dev_cookie_secret_change_me",
    }
  },
  modules: [
    {
      resolve: "@medusajs/medusa/auth",
      options: {
        providers: [
          {
            resolve: "@medusajs/auth-emailpass",
            id: "emailpass",
            options: {},
          },
        ],
      },
    },
  ],
})
