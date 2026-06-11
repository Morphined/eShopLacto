import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, Modules } from "@medusajs/utils"

const ASSET_BASE = process.env.STORE_ASSET_BASE_URL || "https://tienda.lactolife.com/public/images/productos"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)

  const { data: products } = await query.graph({
    entity: "product",
    fields: [
      "id", "title", "handle", "status", "metadata",
      "images.*", "categories.*", "variants.*", "variants.prices.*",
    ],
    filters: { status: "published" },
  })

  // Obtener stock disponible por variant via InventoryModule
  const inventorySvc = req.scope.resolve(Modules.INVENTORY) as any
  const allVariantIds = products.flatMap((p: any) =>
    (p.variants || []).map((v: any) => v.id)
  ).filter(Boolean)

  // Mapa variantId → stocked_quantity
  const stockMap = new Map<string, number>()
  if (allVariantIds.length) {
    try {
      // Buscar inventory items vinculados a los variants
      const { Pool } = require("pg")
      const pool = new Pool({ connectionString: process.env.DATABASE_URL })
      const { rows } = await pool.query(`
        SELECT pvi.variant_id, COALESCE(SUM(il.stocked_quantity), 0) AS qty
        FROM product_variant_inventory_item pvi
        JOIN inventory_level il ON il.inventory_item_id = pvi.inventory_item_id
        WHERE pvi.variant_id = ANY($1)
        GROUP BY pvi.variant_id
      `, [allVariantIds])
      pool.end()
      for (const row of rows) {
        stockMap.set(row.variant_id, Number(row.qty))
      }
    } catch { /* si falla, todos quedan como null (sin rastreo) */ }
  }

  const mapped = products
    .filter((p: any) => p.status === "published")
    .map((p: any) => {
      const imageUrl: string = p.images?.[0]?.url || ""
      const image = imageUrl.startsWith(ASSET_BASE)
        ? imageUrl.slice(ASSET_BASE.length).replace(/^\//, "")
        : imageUrl || null

      return {
        id: p.handle || p.id,
        name: p.title,
        category: p.categories?.[0]?.name || "",
        taxLabel: (p.metadata as any)?.tax_label || "",
        image: image || null,
        variants: (p.variants || []).map((v: any) => {
          const price = v.prices?.find((pr: any) => pr.currency_code === "cop")?.amount ?? 0
          // available: null = sin rastreo / > 0 = disponible / 0 = agotado
          const available = stockMap.has(v.id) ? stockMap.get(v.id)! : null
          return { id: v.id, label: v.title, price, available }
        }),
      }
    })

  res.json({ products: mapped })
}
