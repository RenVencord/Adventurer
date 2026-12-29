import { findStoreLazy, wreq } from "@webpack";
import { FluxDispatcher, RestAPI } from "@webpack/common";

export const NITRO_1_DAY_SKU = "1298745361602449479";
export const NITRO_3_DAY_SKU = "1333912750274904064";
export const NITRO_1_DAY_SHOP_URL = `/shop?tab=orbs#itemSkuId=${NITRO_1_DAY_SKU}`;

const CollectiblesCategoryStore = findStoreLazy("CollectiblesCategoryStore");

let _cached1DayPrice = 500;
let _cached3DayPrice = 2800;
let _inflight: Promise<void> | null = null;
let _productModel: any = undefined;

function getCollectiblesProductModel(): any {
    if (_productModel !== undefined) return _productModel;
    try {
        const factories = wreq?.m;
        if (!factories) {
            _productModel = null;
            return null;
        }
        for (const id of Object.keys(factories)) {
            const fn = factories[id];
            if (typeof fn !== "function") continue;
            const src = fn.toString();
            if (src.includes("variantGroupStoreListingId") && src.includes("categoryWillUnpublishAt") && src.includes("fromServer")) {
                const mod = wreq(id);
                const cls = mod?.A ?? mod?.default;
                if (cls && typeof cls.fromServer === "function") {
                    _productModel = cls;
                    return cls;
                }
            }
        }
    } catch {
        // Ignore lookup error
    }
    _productModel = null;
    return null;
}

export function getCachedNitroPrices(): { price1Day: number; price3Day: number } {
    const p1 = CollectiblesCategoryStore?.getProduct?.(NITRO_1_DAY_SKU);
    const p3 = CollectiblesCategoryStore?.getProduct?.(NITRO_3_DAY_SKU);
    const amt1 = p1?.prices?.[4]?.countryPrices?.prices?.[0]?.amount ?? p1?.prices?.[0]?.countryPrices?.prices?.[0]?.amount;
    const amt3 = p3?.prices?.[4]?.countryPrices?.prices?.[0]?.amount ?? p3?.prices?.[0]?.countryPrices?.prices?.[0]?.amount;
    if (typeof amt1 === "number" && amt1 > 0) _cached1DayPrice = amt1;
    if (typeof amt3 === "number" && amt3 > 0) _cached3DayPrice = amt3;
    return { price1Day: _cached1DayPrice, price3Day: _cached3DayPrice };
}

function buildOrbPricesObject(amount: number, templatePrices?: any): Record<number, any> {
    const countryCode =
        templatePrices?.[4]?.countryPrices?.countryCode
        ?? templatePrices?.[0]?.countryPrices?.countryCode
        ?? "US";
    const entry = {
        countryPrices: {
            countryCode,
            prices: [
                {
                    amount,
                    currency: "discord_orb",
                    tax: 0,
                    taxInclusive: true,
                },
            ],
        },
        paymentSourcePrices: {},
    };
    return {
        0: entry,
        4: entry,
    };
}

/**
 * Ensures the 1-Day Nitro Credit (SKU 1298745361602449479) is present in CollectiblesCategoryStore
 * with its live Orb price from /store/published-listings/skus/<id>.
 * Discord's Orbs Shop hero block rankedSkuIds already lists 1298745361602449479 right in front of
 * 1333912750274904064; this also handles cases where it isn't in rankedSkuIds via ensureRankedSkuOrder().
 */
export function ensureNitro1DayInShop(): Promise<void> {
    const existing = CollectiblesCategoryStore?.getProduct?.(NITRO_1_DAY_SKU);
    const existingAmount =
        existing?.prices?.[4]?.countryPrices?.prices?.[0]?.amount
        ?? existing?.prices?.[0]?.countryPrices?.prices?.[0]?.amount;
    if (existing && typeof existingAmount === "number" && existingAmount > 0) {
        _cached1DayPrice = existingAmount;
        return Promise.resolve();
    }
    if (_inflight) return _inflight;

    _inflight = (async () => {
        try {
            const [prodRes, listingRes] = await Promise.all([
                RestAPI.get({
                    url: `/collectibles-products/${NITRO_1_DAY_SKU}`,
                    query: { include_bundles: true },
                }),
                RestAPI.get({
                    url: `/store/published-listings/skus/${NITRO_1_DAY_SKU}`,
                }),
            ]);

            const rawBody = prodRes?.body;
            if (!rawBody) return;

            const orbAmount = listingRes?.body?.sku?.price?.amount;
            const resolvedAmount = typeof orbAmount === "number" && orbAmount > 0 ? orbAmount : _cached1DayPrice;
            _cached1DayPrice = resolvedAmount;

            const p3 = CollectiblesCategoryStore?.getProduct?.(NITRO_3_DAY_SKU);
            const p3Amount =
                p3?.prices?.[4]?.countryPrices?.prices?.[0]?.amount
                ?? p3?.prices?.[0]?.countryPrices?.prices?.[0]?.amount;
            if (typeof p3Amount === "number" && p3Amount > 0) _cached3DayPrice = p3Amount;

            const model = getCollectiblesProductModel();
            const product = model ? model.fromServer(rawBody) : null;
            if (!product) {
                console.warn("[Adventurer/OrbsShop] CollectiblesProduct model not found; skipping 1-Day Nitro injection.");
                return;
            }

            product.prices = buildOrbPricesObject(resolvedAmount, p3?.prices);
            if (!product.categorySkuId) {
                product.categorySkuId = p3?.categorySkuId ?? "1332505418219655258";
            }

            const now = Date.now();
            FluxDispatcher.dispatch({
                type: "COLLECTIBLES_PRODUCT_FETCH_SUCCESS",
                skuId: NITRO_1_DAY_SKU,
                product,
                endedAt: now,
            });
        } catch (err) {
            console.warn("[Adventurer/OrbsShop] Failed to restore 1-Day Nitro Credit:", err);
        } finally {
            _inflight = null;
        }
    })();

    return _inflight;
}

/**
 * Guarantees NITRO_1_DAY_SKU appears immediately in front of NITRO_3_DAY_SKU in a rankedSkuIds list
 * even if Discord removes it server-side from the Orbs hero block.
 */
export function ensureNitro1DayOrder(skuIds: readonly string[]): string[] {
    const idx3 = skuIds.indexOf(NITRO_3_DAY_SKU);
    if (idx3 === -1) return skuIds as string[];
    const idx1 = skuIds.indexOf(NITRO_1_DAY_SKU);
    if (idx1 !== -1 && idx1 < idx3) return skuIds as string[];
    const copy = skuIds.filter(id => id !== NITRO_1_DAY_SKU);
    const targetIdx = copy.indexOf(NITRO_3_DAY_SKU);
    copy.splice(targetIdx, 0, NITRO_1_DAY_SKU);
    return copy;
}
