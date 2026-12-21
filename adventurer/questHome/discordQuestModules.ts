import { findStoreLazy, wreq } from "@webpack";
import { RestAPI, UserStore } from "@webpack/common";
import {
    buildDirectQuestAssetUrl,
    isCollectibleReward,
    isFractionalPremiumReward,
    isInGameOrCodeReward,
    isMobileOnlyVideoQuest,
    isVirtualCurrencyReward,
    QUEST_HOME_ORBS_LEARN_MORE_ID,
} from "./questHomeLogic";

export const QuestStore = findStoreLazy("QuestStore");
export const AdDeliveryStore = findStoreLazy("AdDeliveryStore");
export const LocaleStore = findStoreLazy("LocaleStore");
export const ConnectedAccountsStore = findStoreLazy("ConnectedAccountsStore");

// Silent, zero-console-error webpack factory lookup cached by key.
// Never calls Vencord's findByCode(), which logs errors on misses and misses
// modules that export objects rather than matching functions.
const _moduleCache = new Map<string, any>();

function findModuleByFactory(
    cacheKey: string,
    include: string[],
    exclude: string[] = []
): any | null {
    if (_moduleCache.has(cacheKey)) return _moduleCache.get(cacheKey);
    try {
        const factories = wreq?.m;
        if (!factories) {
            _moduleCache.set(cacheKey, null);
            return null;
        }
        for (const id of Object.keys(factories)) {
            const fn = factories[id];
            if (typeof fn !== "function") continue;
            const src = fn.toString();
            if (include.every(n => src.includes(n)) && exclude.every(n => !src.includes(n))) {
                const mod = wreq(id);
                _moduleCache.set(cacheKey, mod ?? null);
                return mod ?? null;
            }
        }
    } catch {
        // Ignore lookup failures; cache null so we never spam retries
    }
    _moduleCache.set(cacheKey, null);
    return null;
}

function findExportByCode(mod: any, ...needles: string[]): Function | null {
    if (!mod || typeof mod !== "object") return null;
    for (const val of Object.values(mod)) {
        if (typeof val !== "function") continue;
        const src = val.toString();
        if (needles.every(n => src.includes(n))) return val;
    }
    return null;
}

export function getVirtualCurrencyStore(): any {
    const mod = findModuleByFactory("vcStore", ['displayName="VirtualCurrencyStore"']);
    return mod?.A ?? mod?.default ?? mod ?? null;
}

function getRawQuestActions(): Record<string, any> {
    return (
        findModuleByFactory(
            "questActions",
            ["QUESTS_ENROLL_BEGIN", "QUESTS_CLAIM_REWARD_BEGIN", "QUESTS_FETCH_CURRENT_QUESTS_BEGIN"],
            ['displayName="QuestStore"']
        ) ?? {}
    );
}

export function fetchCurrentQuests(): void {
    const fn = findExportByCode(getRawQuestActions(), "QUESTS_FETCH_CURRENT_QUESTS_BEGIN");
    if (fn) {
        try {
            fn();
        } catch (err) {
            console.warn("[Adventurer/QuestHome] fetchCurrentQuests failed:", err);
        }
    }
}

export function fetchClaimedQuests(): void {
    const fn = findExportByCode(getRawQuestActions(), "QUESTS_FETCH_CLAIMED_QUESTS_BEGIN");
    if (fn) {
        try {
            fn();
        } catch (err) {
            console.warn("[Adventurer/QuestHome] fetchClaimedQuests failed:", err);
        }
    }
}

export async function enrollInQuest(
    questId: string,
    questContent = 11 // QUEST_HOME_DESKTOP
): Promise<any> {
    const fn = findExportByCode(getRawQuestActions(), "QUESTS_ENROLL_BEGIN");
    if (fn) {
        return fn(questId, { questContent });
    }
    return RestAPI.post({
        url: `/quests/${questId}/enroll`,
        body: { location: questContent },
    });
}

export async function dismissQuestContent(questId: string, content: number): Promise<any> {
    const fn = findExportByCode(getRawQuestActions(), "QUESTS_DISMISS_CONTENT_BEGIN");
    if (fn) {
        return fn(questId, content);
    }
    return RestAPI.post({
        url: `/quests/${questId}/dismiss-content`,
        body: { content },
    });
}

export async function claimQuestRewardNative(
    questId: string,
    platform: number,
    location = 11
): Promise<any> {
    const fn = findExportByCode(getRawQuestActions(), "QUESTS_CLAIM_REWARD_BEGIN");
    if (fn) {
        return fn(questId, platform, location);
    }
    return RestAPI.post({
        url: `/quests/${questId}/claim-reward`,
        body: { platform, location },
    });
}

export function selectTaskPlatform(questId: string, platform: string): void {
    const fn = findExportByCode(getRawQuestActions(), "QUESTS_SELECT_TASK_PLATFORM");
    if (fn) fn(questId, platform);
}

// Modal openers (module 321538)
function getRawQuestModals(): Record<string, any> {
    return (
        findModuleByFactory(
            "questModals",
            ["QUEST_VIDEO_ENROLLMENT_RETRY_ATTEMPTED", "518420"]
        ) ??
        findModuleByFactory(
            "questModalsFallback",
            ["QUEST_VIDEO_ENROLLMENT_RETRY_ATTEMPTED", "videoSessionId"]
        ) ??
        {}
    );
}

export async function openVideoQuestModal(
    quest: any,
    options: {
        questContent?: number;
        sourceQuestContent?: number;
        sourceQuestContentCTA?: string;
        skipEnrollmentCheck?: boolean;
        autoplay?: boolean;
    } = {}
): Promise<void> {
    const modals = getRawQuestModals();
    if (isMobileOnlyVideoQuest(quest)) {
        const mobileFn = findExportByCode(modals, "518420");
        if (mobileFn) return mobileFn(quest);
    }

    const openFn = findExportByCode(modals, "QUEST_VIDEO_ENROLLMENT_RETRY_ATTEMPTED");
    if (openFn) {
        return openFn({
            quest,
            questContent: options.questContent ?? 11,
            sourceQuestContent: options.sourceQuestContent ?? 11,
            sourceQuestContentCTA: options.sourceQuestContentCTA,
            skipEnrollmentCheck: options.skipEnrollmentCheck ?? false,
            autoplay: options.autoplay ?? true,
        });
    }
}

export async function enrollAndOpenVideoQuest(
    quest: any,
    options: {
        questContent?: number;
        sourceQuestContent?: number;
        questContentCTA?: string;
    } = {}
): Promise<void> {
    const modals = getRawQuestModals();
    const fn =
        findExportByCode(modals, "videoSessionId", "PREVIOUS_IN_FLIGHT_REQUEST") ??
        findExportByCode(modals, "videoSessionId");
    if (fn) {
        return fn(quest, {
            questContent: options.questContent ?? 11,
            sourceQuestContent: options.sourceQuestContent ?? 11,
            questContentCTA: options.questContentCTA ?? "START_QUEST",
        });
    }
    await enrollInQuest(quest.id, options.questContent ?? 11);
    return openVideoQuestModal(quest, { ...options, skipEnrollmentCheck: true });
}

export function openClaimOrRewardModal(quest: any, questContent = 11, sourceQuestContent = 11): void {
    const modals = getRawQuestModals();
    const user = UserStore?.getCurrentUser?.();

    if (isVirtualCurrencyReward(quest) && !(user as any)?.verified) {
        const verifyMod = findModuleByFactory("verifyModal", ["hasVerifiedEmailOrPhone"]);
        const verifyFn =
            typeof verifyMod === "function"
                ? verifyMod
                : findExportByCode(verifyMod, "hasVerifiedEmailOrPhone");
        if (verifyFn) {
            verifyFn();
            return;
        }
    }

    if (isFractionalPremiumReward(quest)) {
        const nitroMod = findModuleByFactory("nitroClaimModal", ["openFractionalPremiumModal"]);
        const nitroFn =
            typeof nitroMod === "function"
                ? nitroMod
                : findExportByCode(nitroMod, "openFractionalPremiumModal");
        if (nitroFn) {
            nitroFn();
            return;
        }
    }

    if (isCollectibleReward(quest)) {
        const fn = findExportByCode(modals, "651663");
        if (fn) return fn(quest, questContent, sourceQuestContent);
    }

    if (isInGameOrCodeReward(quest)) {
        const hasInGame = (quest?.config?.rewardsConfig?.rewards ?? []).some((r: any) => r?.type === 2);
        if (hasInGame) {
            const fn = findExportByCode(modals, "529398");
            if (fn) return fn(quest, questContent, sourceQuestContent);
        }
    }

    if (isVirtualCurrencyReward(quest)) {
        const fn = findExportByCode(modals, "459624");
        if (fn) return fn(quest, questContent, sourceQuestContent);
    }

    const fallbackFn = findExportByCode(modals, "639852");
    if (fallbackFn) {
        return fallbackFn({ quest, sourceQuestContent });
    }
}

export function openOrbsShop(analyticsSource?: string): void {
    const shopMod = findModuleByFactory("collectiblesShop", ["COLLECTIBLES_SHOP", "analyticsSource"]);
    const shopEnums = findModuleByFactory("shopEnums", ['ORBS="orbs"']) ?? findModuleByFactory("shopEnums2", ['ORBS:"orbs"']);
    const orbsTab = shopEnums?.G2?.ORBS ?? "orbs";
    const openFn =
        typeof shopMod?.Cz === "function"
            ? shopMod.Cz
            : findExportByCode(shopMod, "COLLECTIBLES_SHOP");
    if (typeof openFn === "function") {
        try {
            openFn({
                tab: orbsTab,
                analyticsLocations: [],
                analyticsSource: analyticsSource ?? "QUEST_HOME_PAGE",
            });
            return;
        } catch (err) {
            console.warn("[Adventurer/QuestHome] openOrbsShop failed:", err);
        }
    }
    window.open("https://discord.com/shop?tab=orbs", "_blank");
}

export function openGameLink(quest: any): void {
    if (quest?.id === QUEST_HOME_ORBS_LEARN_MORE_ID) {
        window.open("https://support.discord.com/hc/articles/22225719947543", "_blank");
        return;
    }
    const link = quest?.config?.ctaConfig?.link;
    if (link) {
        window.open(link, "_blank", "noopener,noreferrer");
    }
}

export function copyQuestShareLink(questId: string): void {
    const url = `${location.protocol}//${location.host}/quests/${questId}`;
    try {
        navigator.clipboard?.writeText(url);
    } catch {
        const ta = document.createElement("textarea");
        ta.value = url;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
    }
}

// Asset helpers (module 760914)
function getRawAssetMod(): Record<string, any> {
    return findModuleByFactory("questAssetUtils", ["cosponsor_logo_type", "video_player_transcript"]) ?? {};
}

export function getQuestAssetUrl(
    quest: any,
    type: "hero" | "hero_image" | "logo_type" | "reward" | "reward_image" | "game_tile",
    theme: "dark" | "light" = "dark"
): { url: string; isVideo: boolean } | null {
    const mod = getRawAssetMod();
    const getAsset =
        typeof mod.tW === "function"
            ? mod.tW
            : findExportByCode(mod, "cosponsor_logo_type");
    if (getAsset) {
        try {
            const res = getAsset(quest, type, theme, false);
            if (res?.url) {
                return {
                    url: res.url,
                    isVideo: Boolean(
                        res.isAnimated ||
                        res.mimetype?.startsWith("video/") ||
                        /\.(webm|mp4)(\?|$)/i.test(res.url)
                    ),
                };
            }
        } catch {
            // Fall through to direct URL builder
        }
    }

    const assets = quest?.config?.assets;
    if (type === "hero_image" || type === "hero") {
        const raw = type === "hero" ? (assets?.heroVideo ?? assets?.hero) : assets?.hero;
        const url = buildDirectQuestAssetUrl(quest, raw, theme);
        if (!url) return null;
        return { url, isVideo: /\.(webm|mp4)(\?|$)/i.test(url) };
    }
    if (type === "logo_type") {
        const raw =
            theme === "dark"
                ? (assets?.logotypeDark ?? assets?.logotype)
                : (assets?.logotypeLight ?? assets?.logotype);
        const url = buildDirectQuestAssetUrl(quest, raw, theme);
        return url ? { url, isVideo: false } : null;
    }
    if (type === "game_tile") {
        const raw =
            theme === "dark"
                ? (assets?.gameTileDark ?? assets?.gameTile)
                : (assets?.gameTileLight ?? assets?.gameTile);
        const url = buildDirectQuestAssetUrl(quest, raw, theme);
        return url ? { url, isVideo: false } : null;
    }
    if (type === "reward" || type === "reward_image") {
        const reward = quest?.config?.rewardsConfig?.rewards?.[quest?.userStatus?.claimedTier ?? 0];
        if (!reward) return null;
        const raw = type === "reward" ? (reward.assetVideo ?? reward.asset) : reward.asset;
        const url = buildDirectQuestAssetUrl(quest, raw, theme);
        if (!url) return null;
        return { url, isVideo: /\.(webm|mp4)(\?|$)/i.test(url) };
    }
    return null;
}

export function resizeAssetUrl(url: string, width: number, height: number): string {
    if (!url || url.startsWith("blob:") || /\.(webm|mp4)(\?|$)/i.test(url)) return url;
    try {
        const u = new URL(url);
        u.searchParams.set("format", "webp");
        u.searchParams.set("width", String(Math.min(Math.ceil(width), 4096)));
        u.searchParams.set("height", String(Math.min(Math.ceil(height), 4096)));
        return u.toString();
    } catch {
        return url;
    }
}

// Native reusable Discord components (silent, cached once via wreq.m)
export function getNativeBalanceWidgetMenu(): React.ComponentType<any> | null {
    const mod = findModuleByFactory("balanceWidgetMenu", ["ORB_WALLET_OPEN_FROM_BALANCE_PILL", "CardAlignment"]);
    if (!mod) return null;
    return (mod.SS ?? findExportByCode(mod, "ORB_WALLET_OPEN_FROM_BALANCE_PILL") ?? null) as React.ComponentType<any> | null;
}

export function getNativeQuestActionsMenu(): React.ComponentType<any> | null {
    const mod = findModuleByFactory("questActionsMenu", ['navId:"quests-entry"', '"hide-entrypoint"']);
    if (!mod) return null;
    return (mod.C ?? findExportByCode(mod, "quests-entry") ?? null) as React.ComponentType<any> | null;
}

export function getNativeQuestTileCTA(): React.ComponentType<any> | null {
    const mod = findModuleByFactory("questTileCTA", ["play-quest-platform-select-"]);
    if (!mod) return null;
    return (mod.A ?? mod.default ?? null) as React.ComponentType<any> | null;
}

export function launchQuestActivity(applicationId: string): void {
    const mod = findModuleByFactory("activityLauncher", ["launch({applicationId:"]);
    if (mod && typeof mod.launch === "function") {
        mod.launch({ applicationId, channelId: null });
    }
}
