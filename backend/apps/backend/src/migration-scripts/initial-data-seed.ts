import { MedusaContainer } from "@medusajs/framework"
import {
  ContainerRegistrationKeys,
  ModuleRegistrationName,
  Modules,
  ProductStatus,
} from "@medusajs/utils"
import {
  createApiKeysWorkflow,
  createInventoryLevelsWorkflow,
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  createShippingOptionsWorkflow,
  createStockLocationsWorkflow,
  createStoresWorkflow,
  createTaxRegionsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
} from "@medusajs/medusa/core-flows"
import products from "../data/lactolife-products.json"

type LactolifeProduct = {
  id: string
  name: string
  category: string
  taxLabel: string
  image?: string | null
  variants: { label: string; price: number }[]
}

const categoryNames = ["Queso fresco", "Queso madurado", "Lácteos", "Yogurt", "Probióticos"]
const assetBaseUrl = process.env.STORE_ASSET_BASE_URL || "https://tienda.lactolife.com/public/images/productos"

export default async function initial_data_seed({
  container,
}: {
  container: MedusaContainer
}) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER) as any
  const link = container.resolve(ContainerRegistrationKeys.LINK) as any
  const query = container.resolve(ContainerRegistrationKeys.QUERY) as any
  const fulfillmentModuleService = container.resolve(ModuleRegistrationName.FULFILLMENT) as any

  logger.info("Seeding Lactolife store data...")

  const {
    result: [salesChannel],
  } = await createSalesChannelsWorkflow(container).run({
    input: {
      salesChannelsData: [
        {
          name: "Tienda Lactolife",
          description: "Canal B2C para tienda.lactolife.com",
        },
      ],
    },
  })

  const {
    result: [publishableApiKey],
  } = await createApiKeysWorkflow(container).run({
    input: {
      api_keys: [
        {
          title: "Tienda Lactolife Publishable Key",
          type: "publishable",
          created_by: "",
        },
      ],
    },
  })

  await linkSalesChannelsToApiKeyWorkflow(container).run({
    input: {
      id: publishableApiKey.id,
      add: [salesChannel.id],
    },
  })

  await createStoresWorkflow(container).run({
    input: {
      stores: [
        {
          name: "Lactolife S.A.S.",
          supported_currencies: [
            {
              currency_code: "cop",
              is_default: true,
            },
          ],
          default_sales_channel_id: salesChannel.id,
        },
      ],
    },
  })

  const {
    result: [region],
  } = await createRegionsWorkflow(container).run({
    input: {
      regions: [
        {
          name: "Bogotá y Sabana Norte",
          currency_code: "cop",
          countries: ["co"],
          payment_providers: ["pp_system_default"],
          metadata: {
            minimum_order_total: 120000,
            free_shipping_from: 150000,
            allowed_zones: ["Bogotá", "Chía", "Cajicá", "Sopó", "Briceño", "Tocancipá"],
          },
        },
      ],
    },
  })

  await createTaxRegionsWorkflow(container).run({
    input: [{ country_code: "co", provider_id: "tp_system" }],
  })

  const { result: categoryResult } = await createProductCategoriesWorkflow(container).run({
    input: {
      product_categories: categoryNames.map((name) => ({
        name,
        is_active: true,
      })),
    },
  })

  const { data: shippingProfileResult } = await query.graph({
    entity: "shipping_profile",
    fields: ["id"],
  })
  const shippingProfile = shippingProfileResult[0]

  const {
    result: [stockLocation],
  } = await createStockLocationsWorkflow(container).run({
    input: {
      locations: [
        {
          name: "Bodega Lactolife Briceño",
          address: {
            city: "Briceño",
            country_code: "CO",
            address_1: "KM 1.38 Briceño-Zipaquirá, Parque Industrial Trafalgar, Bodega 5",
          },
        },
      ],
    },
  })

  await link.create({
    [Modules.STOCK_LOCATION]: {
      stock_location_id: stockLocation.id,
    },
    [Modules.FULFILLMENT]: {
      fulfillment_provider_id: "manual_manual",
    },
  })

  const fulfillmentSet = await fulfillmentModuleService.createFulfillmentSets({
    name: "Entrega Bogotá y Sabana Norte",
    type: "shipping",
    service_zones: [
      {
        name: "Bogotá y Sabana Norte",
        geo_zones: [
          {
            country_code: "co",
            type: "country",
          },
        ],
      },
    ],
  })

  await link.create({
    [Modules.STOCK_LOCATION]: {
      stock_location_id: stockLocation.id,
    },
    [Modules.FULFILLMENT]: {
      fulfillment_set_id: fulfillmentSet.id,
    },
  })

  await createShippingOptionsWorkflow(container).run({
    input: [
      {
        name: "Flete Bogotá y Sabana Norte",
        price_type: "flat",
        provider_id: "manual_manual",
        service_zone_id: fulfillmentSet.service_zones[0].id,
        shipping_profile_id: shippingProfile.id,
        type: {
          label: "Flete local",
          description: "Pedido mínimo $120.000; gratis desde $150.000.",
          code: "bogota_sabana_norte",
        },
        prices: [
          {
            currency_code: "cop",
            amount: 7500,
          },
          {
            region_id: region.id,
            amount: 7500,
          },
        ],
        rules: [
          {
            attribute: "enabled_in_store",
            value: "true",
            operator: "eq",
          },
          {
            attribute: "is_return",
            value: "false",
            operator: "eq",
          },
        ],
      },
    ],
  })

  await linkSalesChannelsToStockLocationWorkflow(container).run({
    input: {
      id: stockLocation.id,
      add: [salesChannel.id],
    },
  })

  const categoryIds = new Map(categoryResult.map((category) => [category.name, category.id]))
  const lactolifeProducts = products as LactolifeProduct[]

  await createProductsWorkflow(container).run({
    input: {
      products: lactolifeProducts.map((product) => ({
        title: product.name,
        handle: product.id,
        category_ids: [categoryIds.get(product.category)!],
        status: ProductStatus.PUBLISHED,
        shipping_profile_id: shippingProfile.id,
        images: product.image ? [{ url: `${assetBaseUrl}/${product.image}` }] : [],
        options: [
          {
            title: "Presentación",
            values: product.variants.map((variant) => variant.label),
          },
        ],
        variants: product.variants.map((variant) => ({
          title: variant.label,
          sku: `${product.id}-${variant.label}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
          options: {
            "Presentación": variant.label,
          },
          prices: [
            {
              amount: variant.price,
              currency_code: "cop",
            },
          ],
        })),
        sales_channels: [{ id: salesChannel.id }],
        metadata: {
          source_id: product.id,
          tax_label: product.taxLabel,
        },
      })),
    },
  })

  const { data: inventoryItems } = await query.graph({
    entity: "inventory_item",
    fields: ["id"],
  })

  await createInventoryLevelsWorkflow(container).run({
    input: {
      inventory_levels: inventoryItems.map((item) => ({
        location_id: stockLocation.id,
        stocked_quantity: 1000000,
        inventory_item_id: item.id,
      })),
    },
  })

  logger.info("Finished seeding Lactolife data.")
}
