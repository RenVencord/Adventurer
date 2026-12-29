import { ApplicationCommandInputType, ApplicationCommandOptionType, findOption, sendBotMessage } from "@api/Commands";
import { definePluginSettings } from "@api/Settings";
import definePlugin, { OptionType, PluginNative } from "@utils/types";
import { FluxDispatcher, NavigationRouter, OAuth2AuthorizeModal, openModal, UserStore, React, RestAPI, closeAllModals } from "@webpack/common";
import { find, findStoreLazy, findByProps } from "@webpack";
import { Button } from "@components/Button";
import { showToast } from "@webpack/common";
import { showNotification } from "@api/Notifications";

import { buildCompletionMessage, buildCompletionScript, type CompletionQuestStatus } from "./experiences/completion";
import { buildGraphScript } from "./experiences/graph";
import { buildMenuMessage, buildMenuScript, MENU_MESSAGE_TAG } from "./experiences/menu";
import { buildMinimapMessage, buildMinimapScript } from "./experiences/minimap";
import { buildRecorderScript } from "./experiences/recorder";
import bundledRecipes from "./experiences/recipes.json";
import { buildVolumeScript, pushVolume, VolumeControl } from "./experiences/volume";
import { installFocusSpoof, uninstallFocusSpoof } from "./focusSpoof";
import {
    openRecipeForwardModal,
    forwardModalPatches,
    installForwardModalDOMObserver,
    removeForwardModalDOMObserver,
    CommunityShareCheckbox
} from "./sharing/forwardModal";
import {
    RecipeAccessory,
    renderRecipeAccessory
} from "./components/RecipeAccessory";
import "./questHome/nativeQuestHome.css";
import "./questHome/questHomePopout.css";
import { CustomQuestHome } from "./questHome/CustomQuestHome";
import { openQuestHomeOnboardingModal } from "./questHome/QuestHomeOnboardingModal";
import {
    ensureNitro1DayInShop,
    ensureNitro1DayOrder,
    getCachedNitroPrices,
    NITRO_1_DAY_SHOP_URL,
    NITRO_3_DAY_SKU,
} from "./orbsShop/nitroCreditRestore";
import { openNitroPriceWarningModal } from "./orbsShop/NitroPriceWarningModal";

const _questHomeWrapperCache = new WeakMap<React.ComponentType<any>, React.ComponentType<any>>();

const QuestStore = findStoreLazy("QuestStore");
const RunningGameStore = findStoreLazy("RunningGameStore");
const GameStore = findStoreLazy("GameStore");
const PictureInPictureStore = findStoreLazy("PictureInPictureStore");
const AuthenticationStore = findStoreLazy("AuthenticationStore");

const ADVENTURER_BOT_ID = "1562027008119148604";
const ADVENTURER_BOT_INSTALL_URL = `https://discord.com/oauth2/authorize?client_id=${ADVENTURER_BOT_ID}`;

function isAppRunning(appId: string): boolean {
    const games = RunningGameStore?.getRunningGames?.() ?? [];
    return games.some((g: any) => String(g?.id) === String(appId));
}

// Native (Electron main process) bridge — see native.ts. Only available on
// desktop builds (official Discord desktop app *or* Vesktop), since it relies
// on webFrameMain to reach into the cross-origin discordsays.com quest iframe
// (something the renderer alone can't do). Feature-detected at runtime rather
// than gated on a single platform flag, since both desktop targets expose it
// but under different build flags.
const Native: PluginNative<typeof import("./native")> | null =
    typeof VencordNative !== "undefined" && (VencordNative as any)?.pluginHelpers?.Adventurer
        ? (VencordNative as any).pluginHelpers.Adventurer
        : null;

let running = false;
const queue: any[] = [];
const seen = new Set<string>();

const _knownQuestIds = new Set<string>();
let _questIdsInitialized = false;
const _assistedQuestIds = new Set<string>();

let _heartbeatTimeoutHandle: any = null;
let _serverOnline = false;
let _heartbeatBackoffMs = 3000;
const HEARTBEAT_BASE_INTERVAL = 3000;
const HEARTBEAT_MAX_BACKOFF = 30000;

const _barState = {
    activeQuestName: null as string | null,
    error: null as string | null,
    forceKillVisible: false,
};
let _barUpdate: (() => void) | null = null;

function updateBar(patch: Partial<typeof _barState>) {
    Object.assign(_barState, patch);
    _barUpdate?.();
}

const LOGO_URL = "https://raw.githubusercontent.com/RenVencord/Adventurer/refs/heads/main/assets/logo.png";
const PLUGIN_VERSION = "1.2.3";

const ToastType = {
    MESSAGE: 0,
    SUCCESS: 1,
    FAILURE: 2,
    CUSTOM: 3
} as const;

let _toastIdCounter = 0;
function toastGenId(): string {
    return `adventurer-${Date.now()}-${++_toastIdCounter}`;
}

function showToastSafe(props: { message: string; type?: any; id?: string; options?: any }) {
    try {
        let variant: "success" | "critical" | undefined;
        if (props.type === ToastType.SUCCESS || props.type === "success" || props.type === 1) {
            variant = "success";
        } else if (props.type === ToastType.FAILURE || props.type === "critical" || props.type === 2) {
            variant = "critical";
        }

        if (typeof showToast === "function") {
            showToast({
                text: props.message,
                ...(variant ? { variant } : {})
            });
            return;
        }
    } catch (e) {
        console.warn("[Adventurer] showToast failed:", e);
    }

    try {
        showNotification({
            title: "Adventurer",
            body: props.message,
            icon: LOGO_URL
        });
    } catch (e) {
        console.warn("[Adventurer] showNotification fallback failed:", e);
    }
}

const SERVER_DEFAULT_PORT = 5000;

function getServer() {
    const port = settings.store.serverPort ?? SERVER_DEFAULT_PORT;
    return `http://127.0.0.1:${port}`;
}

async function requestServer(
    endpoint: string,
    options: { method?: string; body?: any; timeout?: number; headers?: Record<string, string> } = {}
): Promise<{ ok: boolean; status: number; json: () => Promise<any> }> {
    const url = `${getServer()}${endpoint}`;
    const bodyStr = options.body !== undefined
        ? (typeof options.body === "string" ? options.body : JSON.stringify(options.body))
        : undefined;
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(options.headers || {})
    };

    if (Native && typeof (Native as any).sendServerRequest === "function") {
        try {
            const res = await (Native as any).sendServerRequest(url, {
                method: options.method || "GET",
                headers,
                body: bodyStr,
                timeout: options.timeout ?? 3000
            });
            return {
                ok: !!res?.ok,
                status: res?.status ?? 0,
                json: async () => {
                    try { return JSON.parse(res?.text || "{}"); } catch { return null; }
                }
            };
        } catch {
            return {
                ok: false,
                status: 0,
                json: async () => null
            };
        }
    }

    const res = await fetch(url, {
        method: options.method || "GET",
        headers,
        body: bodyStr
    });
    return {
        ok: res.ok,
        status: res.status,
        json: () => res.json()
    };
}

async function reportAssist(questId: string) {
    if (!questId) return;
    _assistedQuestIds.add(String(questId));
    try {
        await requestServer("/assist", {
            method: "POST",
            body: { questId: String(questId), userId: getCurrentUserId() }
        });
    } catch { }
}

export const enum VideoSelectorMode {
    TestId = "testid",
    QuestId = "questid",
    Duration = "duration",
    Permissive = "permissive"
}

const settings = definePluginSettings({
    autoClaimRewards: {
        type: OptionType.BOOLEAN,
        description: "Automatically attempt to claim quest rewards upon completion",
        default: true
    },
    customQuestHome: {
        type: OptionType.BOOLEAN,
        description: "Replace Discord's native Quest Home with Adventurer's redesigned Quest Home (preserves the classic layout, filters, and sorting)",
        default: true
    },
    customQuestHomeOnboarded: {
        type: OptionType.BOOLEAN,
        description: "Internal flag tracking whether the Quest Home redesign onboarding modal has been shown",
        default: false,
        hidden: true
    },
    skipNitro3DayWarning: {
        type: OptionType.BOOLEAN,
        description: "Don't warn before redeeming the 3-Day Nitro Credit for Orbs (when the 1-Day Nitro Credit is cheaper)",
        default: false
    },
    enableVideoTabOut: {
        type: OptionType.BOOLEAN,
        description: "Prevent quest videos from pausing when you tab out of Discord",
        default: true,
        onChange(value: boolean) {
            if (value) {
                startVideoObserver();
                tryPatchNow();
            } else {
                stopVideoObserver();
                unpatchQuestVideo();
            }
        }
    },
    enableFocusSpoof: {
        type: OptionType.BOOLEAN,
        description: "While a quest video is playing, make Discord believe the window is always focused and visible, so tab-out detection (focus-gated quest heartbeats, foreground telemetry, watch-time checks) never fires. Side effect while watching: your status stays online instead of going idle.",
        default: true,
        onChange(value: boolean) {
            if (!value) {
                uninstallFocusSpoof();
            } else if (patchedVideo) {
                installFocusSpoof();
            }
        }
    },
    videoSelectorMode: {
        type: OptionType.SELECT,
        description: "How Adventurer identifies the quest video to keep playing",
        hidden: () => !settings.store.enableVideoTabOut,
        options: [
            {
                label: "Precise - target Discord's video player element directly (recommended)",
                value: VideoSelectorMode.TestId,
                default: true
            },
            {
                label: "Quest ID Match - find the open quest in the DOM, look it up in the store",
                value: VideoSelectorMode.QuestId
            },
            {
                label: "Duration Match - match video length against enrolled quest targets",
                value: VideoSelectorMode.Duration
            },
            {
                label: "Permissive - any long unmuted video (may affect non-quest videos)",
                value: VideoSelectorMode.Permissive
            }
        ]
    },
    videoMarathonMode: {
        type: OptionType.BOOLEAN,
        description: "Automatically start the next orb-reward video quest after the current quest video ends",
        default: false,
        onChange() {
            syncVideoMarathonCheckboxes();
        }
    },
    idlePoke: {
        type: OptionType.BOOLEAN,
        description: "Reset Discord's idle timer each time a quest video or game starts, so a long session does not show you as idle after 10 minutes (Recommended)",
        default: true
    },
    enableGameTracking: {
        type: OptionType.BOOLEAN,
        description: "Automatically track and complete game quests",
        default: true
    },
    gameTrackingMode: {
        type: OptionType.SELECT,
        description: "How Adventurer spoofs game activity for quest tracking",
        hidden: () => !settings.store.enableGameTracking,
        options: [
            {
                label: "Risky - use Discord's internal mechanism",
                value: "debug"
            },
            {
                label: "Safe - use the local Python server",
                value: "server",
                default: true
            }
        ],
        async onChange(newMode: string) {
            const wasDebug = newMode === "server";
            if (wasDebug) {
                stopGameDebug();
            } else {
                try {
                    await fetch(`${getServer()}/stop`, { method: "POST", body: JSON.stringify({ userId: getCurrentUserId() }), headers: { "Content-Type": "application/json" } });
                } catch (e) {
                    console.warn("[Adventurer] Failed to send stop command to server during mode switch:", e);
                }
            }
            queue.length = 0;
            seen.clear();
            running = false;
            processQuests();
        }
    },
    questStartDelayMin: {
        type: OptionType.NUMBER,
        description: "Minimum delay in seconds before starting or stopping a game quest",
        hidden: () => !settings.store.enableGameTracking || settings.store.gameTrackingMode !== "debug",
        default: 15
    },
    questStartDelayMax: {
        type: OptionType.NUMBER,
        description: "Maximum delay in seconds before starting or stopping a game quest",
        hidden: () => !settings.store.enableGameTracking || settings.store.gameTrackingMode !== "debug",
        default: 180
    },
    serverPort: {
        type: OptionType.NUMBER,
        description: "Port for the local game server (used for heartbeat and server mode)",
        default: SERVER_DEFAULT_PORT
    },
    experiencesHack: {
        type: OptionType.BOOLEAN,
        description: "In interactive (puzzle/find-item) game quests, highlight interactable objects and trigger all of their functions with one click",
        default: true,
        onChange() { refreshInjectedScripts(); }
    },
    experiencesPrimaryColor: {
        type: OptionType.STRING,
        description: "Primary highlight color (hex) — the current quest objective",
        default: "#00ff00",
        hidden: () => !settings.store.experiencesHack,
        onChange() { pushOverlayState(); }
    },
    experiencesSecondaryColor: {
        type: OptionType.STRING,
        description: "Secondary highlight color (hex) — other interactable objects",
        default: "#ff00ff",
        hidden: () => !settings.store.experiencesHack,
        onChange() { pushOverlayState(); }
    },
    experiencesHoverColor: {
        type: OptionType.STRING,
        description: "Hover color (hex) — hovering interactable objects",
        default: "#ffff00",
        hidden: () => !settings.store.experiencesHack,
        onChange() { pushOverlayState(); }
    },
    experiencesMinimap: {
        type: OptionType.BOOLEAN,
        description: "In activities with camera points of interest, show a minimap of the rooms and POIs. Click a POI to travel there through the game's own navigation (locked POIs stay locked)",
        default: true,
        onChange() { refreshInjectedScripts(); }
    },
    experiencesMinimapSize: {
        type: OptionType.NUMBER,
        description: "Minimap size in pixels (120 to 640)",
        default: 220,
        hidden: () => !settings.store.experiencesMinimap,
        onChange() { pushMinimap(); }
    },
    experiencesMinimapPosition: {
        type: OptionType.SELECT,
        description: "Minimap corner",
        hidden: () => !settings.store.experiencesMinimap,
        options: [
            { label: "Top left", value: "tl" },
            { label: "Top right", value: "tr", default: true },
            { label: "Bottom left", value: "bl" },
            { label: "Bottom right", value: "br" }
        ],
        onChange() { pushMinimap(); }
    },
    experiencesVolumeControl: {
        type: OptionType.BOOLEAN,
        description: "Add a volume slider and mute button for quest activities to the quest bar inside the activity",
        default: true,
        onChange() { refreshInjectedScripts(); }
    },
    experiencesVolume: {
        type: OptionType.SLIDER,
        description: "Quest activity volume (%)",
        markers: [0, 25, 50, 75, 100],
        stickToMarkers: false,
        default: 100,
        hidden: () => !settings.store.experiencesVolumeControl,
        onChange() { applyVolume(); }
    },
    experiencesMuted: {
        type: OptionType.BOOLEAN,
        description: "Mute quest activities",
        default: false,
        hidden: () => !settings.store.experiencesVolumeControl,
        onChange() { applyVolume(); }
    },
    experiencesAutoComplete: {
        type: OptionType.BOOLEAN,
        description: "In quest activities with a known recipe (like VALORANT Aces), or one guessed from the activity's scripts when none is known, complete the quest with your first click on Play or the first target, without touching the leaderboard",
        default: true,
        onChange() { refreshInjectedScripts(); }
    },
    notifyNewQuests: {
        type: OptionType.BOOLEAN,
        description: "Show a rich notification when new quests become available",
        default: true
    },
    notifyOrbsOnly: {
        type: OptionType.BOOLEAN,
        description: "Only notify for new quests that have orb rewards",
        hidden: () => !settings.store.notifyNewQuests,
        default: true
    },
    notifyMinOrbs: {
        type: OptionType.NUMBER,
        description: "Minimum orb reward to trigger a new-quest notification",
        hidden: () => !settings.store.notifyNewQuests,
        default: 0
    },
    notifyVideoQuests: {
        type: OptionType.BOOLEAN,
        description: "Include video quests in new-quest notifications",
        hidden: () => !settings.store.notifyNewQuests,
        default: true
    },
    skippedQuestsData: {
        type: OptionType.STRING,
        description: "Internal storage for skipped quests",
        default: "[]",
        hidden: () => true
    },
    barHidden: {
        type: OptionType.BOOLEAN,
        description: "Internal state for if the bar is hidden",
        default: false,
        hidden: () => true
    }
});

function getCurrentUserId(): string {
    return UserStore?.getCurrentUser?.()?.id ?? "unknown";
}

function getCurrentUsername(): string {
    const user = UserStore?.getCurrentUser?.();
    if (!user) return "Unknown";
    return user.username ?? user.globalName ?? "Unknown";
}

function getCurrentAvatarUrl(): string | null {
    const user = UserStore?.getCurrentUser?.();
    if (!user) return null;
    return user.getAvatarURL(undefined, 64, false) ?? null;
}

let _lastHeartbeatQuestIds: string = "";
let _prevAutoCompleteEnabled: boolean | null = null;
let _heartbeatFailureCount = 0;
let _lastPrioritySeq = 0;
let _priorityQuestId: string | null = null;
const SERVER_OFFLINE_ERROR = "Failed to find server — is it running?";

function formatServerError(status: number, data?: any): string {
    if (status === 0) return "Server Disconnected";
    return `${status} — ${data?.error || "Server Error"}`;
}

function normalizeQuest(q: any): boolean {
    if (!q?.config?.taskConfigV2?.tasks) return false;
    const tasks = q.config.taskConfigV2.tasks;
    if (tasks["WATCH_VIDEO_ON_MOBILE"] && !tasks["WATCH_VIDEO"]) {
        tasks["WATCH_VIDEO"] = {
            ...tasks["WATCH_VIDEO_ON_MOBILE"],
            type: "WATCH_VIDEO"
        };
        return true;
    }
    return false;
}

function normalizeAllQuests(): boolean {
    const quests: Map<string, any> = QuestStore?.quests;
    if (!quests) return false;
    let changed = false;
    for (const q of quests.values()) {
        if (normalizeQuest(q)) {
            changed = true;
        }
    }
    return changed;
}

function getAllQuests(): any[] {
    const quests: Map<string, any> = QuestStore?.quests;
    if (!quests) return [];
    if (normalizeAllQuests()) {
        try { QuestStore?.emitChange?.(); } catch (e) { }
    }
    return [...quests.values()];
}

function getAcceptedQuests(): any[] {
    return getAllQuests().filter(q =>
        q?.userStatus !== null &&
        !q?.userStatus?.completedAt &&
        !isQuestExpired(q)
    );
}

function getSkippedQuests(): string[] {
    try {
        return JSON.parse(settings.store.skippedQuestsData || "[]");
    } catch {
        return [];
    }
}

async function skipActiveQuest(questId: string) {
    let skipped = getSkippedQuests();
    if (!skipped.includes(questId)) {
        skipped.push(questId);
        settings.store.skippedQuestsData = JSON.stringify(skipped);
    }
    document.querySelectorAll("article[id^='quest-tile-']").forEach(applySkipVisuals);

    if (queue.some(q => q.quest.id === questId)) {
        const idx = queue.findIndex(q => q.quest.id === questId);
        queue.splice(idx, 1);
    }

    try {
        await requestServer("/skip", {
            method: "POST",
            body: { questId, userId: getCurrentUserId() }
        });
    } catch (e) {
        console.warn("[Adventurer] Failed to send skip command to server:", e);
    }

    if (_debugGameQuestId === questId) {
        stopGameDebug();
    }

    running = false;
    updateBar({ activeQuestName: null, forceKillVisible: false });
    await processQuests();
}

function toggleSkipQuest(questId: string) {
    let skipped = getSkippedQuests();
    const isSkipped = skipped.includes(questId);
    if (isSkipped) {
        skipped = skipped.filter(id => id !== questId);
        settings.store.skippedQuestsData = JSON.stringify(skipped);
        requestServer("/unskip", {
            method: "POST",
            body: { questId, userId: getCurrentUserId() }
        }).catch(() => {});
        if (settings.store.enableGameTracking) {
            processQuests();
        }
    } else {
        const activeQuest = getAcceptedQuests().find(q => (q?.config?.messages?.questName ?? q?.id) === _barState.activeQuestName);
        if ((activeQuest && activeQuest.id === questId) || (running && activeQuest?.id === questId)) {
            skipActiveQuest(questId);
        } else {
            skipped.push(questId);
            settings.store.skippedQuestsData = JSON.stringify(skipped);
            if (queue.some(q => q.quest.id === questId)) {
                const idx = queue.findIndex(q => q.quest.id === questId);
                queue.splice(idx, 1);
            }
        }
    }
}

// Stub executables that Discord's own detectables list does not name for a quest's application. The list
// reaches the game store through GAMES_DATABASE_UPDATE and the native scanner's game list is rebuilt from
// the store afterwards, so a running stub with such a name is detected and fingerprinted like any listed
// game. Nothing is faked in the running game store.
const _addedGameExecutables = new Map<string, { name: string; exe: string }>();
let _gamesInterceptor: ((action: any) => void) | null = null;

function addedExecutables(exe: string) {
    return [{ name: exe, os: "win32" }, { name: exe, os: "linux" }];
}

// The game as the store holds it, in the shape list entries arrive in.
function storedGame(id: string) {
    const stored = GameStore.getDetectableGame(id);
    return stored ? { id: stored.id, name: stored.name, executables: stored.executables ?? [], aliases: stored.aliases ?? [], third_party_skus: stored.thirdPartySkus ?? [] } : null;
}

// Every list update carries the added executables again, since a new list replaces the stored games.
function gamesWithAddedExecutables(games: any[]): any[] {
    const result = [...games];
    for (const [id, added] of _addedGameExecutables) {
        const index = result.findIndex(game => String(game?.id) === id);
        // A list that leaves the game out would drop it when it replaces the stored games, so the stored
        // record stands in for it there.
        const game = index === -1 ? storedGame(id) : result[index];
        if (!game) {
            result.push({ id, name: added.name, executables: addedExecutables(added.exe), aliases: [], third_party_skus: [] });
            continue;
        }
        const alreadyNames = game.executables?.some((exe: any) => exe.name === added.exe);
        if (alreadyNames && index !== -1) continue;
        const merged = alreadyNames ? game : { ...game, executables: [...(game.executables ?? []), ...addedExecutables(added.exe)] };
        if (index === -1) result.push(merged);
        else result[index] = merged;
    }
    return result;
}

function questAppName(quest: any, appId: string): string {
    const config = quest?.config ?? {};
    return config.application?.name
        ?? config.taskConfigV2?.tasks?.PLAY_ON_DESKTOP?.applications?.[0]?.name
        ?? config.messages?.gameTitle
        ?? config.messages?.questName
        ?? appId;
}

function addGameExecutable(appId: string, exe: string, name: string) {
    _addedGameExecutables.set(String(appId), { name, exe });
    if (!_gamesInterceptor) {
        _gamesInterceptor = action => {
            if (action?.type !== "GAMES_DATABASE_UPDATE") return;
            action.games = gamesWithAddedExecutables(action.games ?? []);
        };
        FluxDispatcher.addInterceptor(_gamesInterceptor);
    }
    // What the client dispatches when its list is unchanged: the same etag keeps the stored games, the
    // interceptor adds this executable to them, and the scanner's list is rebuilt from the store.
    FluxDispatcher.dispatch({ type: "GAMES_DATABASE_UPDATE", games: [], etag: GameStore.detectableGamesEtag });
}

function ensureGameExecutable(appId: string, exe: string, name: string) {
    const known = GameStore.getDetectableGame(appId)?.executables?.some((executable: any) => executable.name?.toLowerCase() === exe.toLowerCase());
    if (!known) addGameExecutable(appId, exe, name);
}

function removeGamesInterceptor() {
    if (_gamesInterceptor) {
        // The dispatcher hands out no remover; its interceptor list is the only way to take one back.
        const interceptors = (FluxDispatcher as any)._interceptors as any[];
        const index = interceptors?.indexOf(_gamesInterceptor) ?? -1;
        if (index !== -1) interceptors.splice(index, 1);
        _gamesInterceptor = null;
    }
    _addedGameExecutables.clear();
}

function showFallbackModal(appId: string, fallbackExe: string): Promise<"try" | "skip" | "cancel"> {
    return new Promise(resolve => {
        const overlay = document.createElement("div");

        const themeNode = document.querySelector("[class*='theme-dark']") || document.querySelector("[class*='theme-light']");
        overlay.className = themeNode ? themeNode.className : (document.documentElement.className || "theme-dark");
        if (document.documentElement.hasAttribute("data-theme")) {
            overlay.setAttribute("data-theme", document.documentElement.getAttribute("data-theme")!);
        }

        overlay.style.cssText = "position: fixed; inset: 0; background: var(--black-500, rgba(0,0,0,0.5)); z-index: 999999; display: flex; align-items: center; justify-content: center; backdrop-filter: blur(4px);";

        const modal = document.createElement("div");

        modal.style.cssText = "background: var(--bg-overlay-dialog, var(--background-gradient-high, var(--background-floating, #313338))); border-radius: 8px; padding: 24px; width: 440px; max-width: 90%; box-shadow: var(--elevation-high, 0 8px 16px rgba(0,0,0,0.24)); border: 1px solid var(--border-subtle, rgba(255,255,255,0.05)); display: flex; flex-direction: column; gap: 16px;";

        modal.innerHTML = `
            <div style="font-size: 20px; font-weight: 700; color: var(--header-primary, #f2f3f5);">Executable Not Found</div>
            <div style="font-size: 14px; color: var(--text-normal, #dbdee1); line-height: 1.4;">
                Unable to find an executable for ID <strong style="color: var(--text-normal, #f2f3f5);">${appId}</strong> in Discord's detectable list.
                <br><br>
                Would you like to push <strong style="color: var(--text-normal, #f2f3f5);">${fallbackExe}</strong> to Discord's in-memory game detection database and start tracking, or skip this quest?
            </div>
            <div style="display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px;">
                <button id="adventurer-modal-cancel" style="padding: 8px 16px; border-radius: 4px; border: none; cursor: pointer; font-weight: 600; background: transparent; color: var(--text-normal, #dbdee1);">Cancel</button>
                <button id="adventurer-modal-skip" style="padding: 8px 16px; border-radius: 4px; border: none; cursor: pointer; font-weight: 600; background: var(--button-danger-background, #da373c); color: #fff;">Skip Quest</button>
                <button id="adventurer-modal-try" style="padding: 8px 16px; border-radius: 4px; border: none; cursor: pointer; font-weight: 600; background: var(--button-positive-background, #23a55a); color: #fff;">Push Fake Executable</button>
            </div>
        `;

        overlay.appendChild(modal);

        const injectTarget = document.querySelector("div[class^='app_']")
            || document.querySelector("div[class^='layerContainer_']")
            || document.getElementById("app-mount")
            || document.body;

        injectTarget.appendChild(overlay);

        const close = (result: "try" | "skip" | "cancel") => {
            overlay.remove();
            resolve(result);
        };

        const bindHover = (id: string, normalBg: string, hoverBg: string) => {
            const btn = overlay.querySelector(id) as HTMLElement;
            if (!btn) return;
            btn.addEventListener("mouseenter", () => btn.style.background = hoverBg);
            btn.addEventListener("mouseleave", () => btn.style.background = normalBg);
        };

        bindHover("#adventurer-modal-cancel", "transparent", "var(--background-modifier-hover, rgba(255,255,255,0.05))");
        bindHover("#adventurer-modal-skip", "var(--button-danger-background, #da373c)", "var(--button-danger-background-hover, #a12828)");
        bindHover("#adventurer-modal-try", "var(--button-positive-background, #23a55a)", "var(--button-positive-background-hover, #1b8045)");

        overlay.querySelector("#adventurer-modal-cancel")!.addEventListener("click", () => close("cancel"));
        overlay.querySelector("#adventurer-modal-skip")!.addEventListener("click", () => close("skip"));
        overlay.querySelector("#adventurer-modal-try")!.addEventListener("click", () => close("try"));
    });
}

function applySkipVisuals(node: Element) {
    const tile = node as HTMLElement;
    const questId = tile.id.replace("quest-tile-", "");
    const isSkipped = getSkippedQuests().includes(questId);

    const parentScrollTarget = tile.closest("div[data-scroll-target]");
    const targetToGrey = (parentScrollTarget instanceof HTMLElement ? parentScrollTarget : tile);

    if (isSkipped) {
        targetToGrey.classList.add("adventurer-skipped");

        const topRow = targetToGrey.querySelector("div[class*='topRow_']");
        if (topRow && !topRow.querySelector(".adventurer-skipped-pill")) {
            const existingPills = topRow.querySelector("div[class*='pills_']");
            if (existingPills) (existingPills as HTMLElement).style.display = "none";

            const pillWrapper = document.createElement("div");
            pillWrapper.className = existingPills?.className || "stack_dbd263 pills_b5b7aa";
            pillWrapper.classList.add("adventurer-skipped-pill");
            pillWrapper.style.cssText = "gap: var(--space-8); padding: var(--space-0); display: flex;";

            pillWrapper.innerHTML = `<div class="defaultColor__4bd52 eyebrow_cf4812 badge_c2b88c expressive_c2b88c" data-text-variant="eyebrow" style="background: var(--bg-mod-faint); color: var(--text-muted); border: 1px solid var(--border-subtle); padding: 2px 6px; border-radius: var(--radius-round);">SKIPPED</div>`;

            topRow.insertBefore(pillWrapper, topRow.firstChild);
        }
    } else {
        targetToGrey.classList.remove("adventurer-skipped");

        const topRow = targetToGrey.querySelector("div[class*='topRow_']");
        if (topRow) {
            const pill = topRow.querySelector(".adventurer-skipped-pill");
            if (pill) pill.remove();

            const existingPills = topRow.querySelector("div[class*='pills_']:not(.adventurer-skipped-pill)");
            if (existingPills) (existingPills as HTMLElement).style.display = "";
        }
    }
}

function injectSkipStyles() {
    if (document.getElementById("adventurer-skip-styles")) return;
    const style = document.createElement("style");
    style.id = "adventurer-skip-styles";
    style.innerHTML = `
        /* Dynamically target ALL children of a skipped tile EXCEPT the top row */
        article.adventurer-skipped > div:not([class*='topRow_']),
        article.adventurer-skipped > svg {
            opacity: 0.3 !important;
            filter: grayscale(100%) !important;
            transition: filter 0.5s ease, opacity 0.5s ease !important;
            pointer-events: none !important;
        }

        /* Keep the 3-dot Actions button clickable on skipped tiles so quests can be unskipped */
        article.adventurer-skipped [class*='topRow_'] [aria-label='Actions'],
        article.adventurer-skipped [class*='topRow_'] [aria-label='Actions'] * {
            pointer-events: auto !important;
            cursor: pointer !important;
        }

        /* Forcefully strip Discord's native background change and zoom effect on skipped tiles */
        article.adventurer-skipped:hover {
            background-color: transparent !important;
            transform: none !important;
        }
        article.adventurer-skipped:hover > div:not([class*='topRow_']) {
            transform: none !important;
        }
        article.adventurer-skipped::before,
        article.adventurer-skipped::after {
            display: none !important;
        }
        
        /* 3-dot popout background overlay for Adventurer tab */
        .adventurer-popout-bg {
            position: relative;
            z-index: 1;
            overflow: hidden;
            border-radius: 8px;
            backdrop-filter: blur(16px);
            border: 1px solid var(--border-subtle, rgba(255,255,255,0.05));
            box-shadow: var(--elevation-high, 0 8px 16px rgba(0,0,0,0.24));
        }
        .adventurer-popout-bg::before {
            content: "";
            position: absolute;
            inset: 0;
            background: var(--background-gradient-high, var(--bg-overlay-chat, var(--background-floating, #313338)));
            opacity: 0.7;
            z-index: -1;
        }
    `;
    document.head.appendChild(style);
}

function removeSkipStyles() {
    const style = document.getElementById("adventurer-skip-styles");
    if (style) style.remove();
}

function injectSkipButton(menu: HTMLElement, questId: string) {
    if (menu.querySelector(".adventurer-skip-btn")) return;

    const quest = getAllQuests().find(q => q.id === questId);
    if (!quest) return;

    const isSkipped = getSkippedQuests().includes(questId);

    const group = menu.querySelector("div[role='group']");
    if (!group) return;

    const existingItem = group.querySelector("div[role='menuitem']") as HTMLElement | null;
    if (!existingItem) return;

    // Extract Discord's live menu classes from the existing item so icon & label match natively
    const exIconContainer = existingItem.querySelector("div[class*='iconContainer_']");
    const exIconSvg = exIconContainer?.querySelector("svg");
    const exLabel = existingItem.querySelector("div[class*='label_']");
    const focusMatch = existingItem.className.match(/\bfocused_[a-zA-Z0-9_-]+\b/);
    const focusClass = focusMatch ? focusMatch[0] : "";
    const baseClass = focusClass
        ? existingItem.className.replace(new RegExp(`\\b${focusClass}\\b`, "g"), "").trim()
        : existingItem.className;

    const item = document.createElement("div");
    item.setAttribute("role", "menuitem");
    item.setAttribute("tabindex", "-1");
    item.className = `${baseClass} adventurer-skip-btn`;

    // Match native left-to-right order: leading icon first, label second
    const iconContainer = document.createElement("div");
    if (exIconContainer) iconContainer.className = exIconContainer.className;
    iconContainer.innerHTML = `
        <svg class="${exIconSvg?.getAttribute("class") || ""}" aria-hidden="true" role="img" xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="none" viewBox="0 0 24 24">
            <path fill="currentColor" d="M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-2a8 8 0 1 1 0-16 8 8 0 0 1 0 16Zm3.54-10.12L10.12 4.46a1 1 0 0 0-1.41 1.41l5.41 5.42-5.41 5.41a1 1 0 0 0 1.41 1.42l5.42-5.42a1 1 0 0 0 0-1.42Z"></path>
        </svg>
    `;

    const labelEl = document.createElement("div");
    if (exLabel) labelEl.className = exLabel.className;
    labelEl.textContent = isSkipped ? "Unskip quest" : "Skip quest";

    item.appendChild(iconContainer);
    item.appendChild(labelEl);

    // Sync hover highlight with sibling items so there is never a double-highlight
    const findLiveFocusClass = (): string => {
        if (focusClass) return focusClass;
        for (const sib of menu.querySelectorAll("div[role='menuitem']")) {
            const m = sib.className.match(/\bfocused_[a-zA-Z0-9_-]+\b/);
            if (m) return m[0];
        }
        return "";
    };

    const clearFocusFromAll = () => {
        const fc = findLiveFocusClass();
        if (!fc) return;
        menu.querySelectorAll("div[role='menuitem']").forEach(el => {
            if (el !== item) el.classList.remove(fc);
        });
    };

    item.addEventListener("mouseenter", () => {
        clearFocusFromAll();
        const fc = findLiveFocusClass();
        if (fc) item.classList.add(fc);
    });

    item.addEventListener("mouseleave", () => {
        const fc = findLiveFocusClass();
        if (fc) item.classList.remove(fc);
    });

    // Clear our hover state whenever the user moves onto any native menu item
    menu.querySelectorAll("div[role='menuitem']").forEach(sib => {
        if (sib === item) return;
        sib.addEventListener("mouseenter", () => {
            const fc = findLiveFocusClass();
            if (fc) item.classList.remove(fc);
        });
    });

    item.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleSkipQuest(questId);
        labelEl.textContent = getSkippedQuests().includes(questId) ? "Unskip quest" : "Skip quest";

        document.querySelectorAll("article[id^='quest-tile-']").forEach(applySkipVisuals);

        // Close the Popout/ContextMenu cleanly (Escape works for both Popout and Menu)
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
        const backdrop = document.querySelector("div[class*='backdrop_']");
        if (backdrop) {
            backdrop.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            backdrop.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        }
    });

    group.appendChild(item);
}


let uiObserver: MutationObserver | null = null;
let _lastClickedQuestId: string | null = null;

function startUIObserver() {
    if (uiObserver) return;

    injectSkipStyles();
    injectMarathonStyles();

    document.addEventListener("click", (e) => {
        const target = e.target as HTMLElement;
        if (!target || !target.closest) return;
        const tile = target.closest("article[id^='quest-tile-']");
        if (tile) {
            _lastClickedQuestId = tile.id.replace("quest-tile-", "");
        }

        setTimeout(() => {
            if (location.pathname.includes("/quest-home")) {
                if (normalizeAllQuests()) {
                    try { findStoreLazy("QuestStore")?.emitChange?.(); } catch (e) { }
                }
                if (settings.store.barHidden) {
                    settings.store.barHidden = false;
                    try { findStoreLazy("QuestStore")?.emitChange?.(); } catch (e) { }
                    FluxDispatcher.dispatch({ type: "QUEST_UPDATE" });
                }
            }
        }, 50);

    }, true);

    uiObserver = new MutationObserver((mutations) => {
        try {
            const activeVideoDialog = document
                .querySelector("[role='dialog'] [data-testid='discord-web-video-player-video']")
                ?.closest("[role='dialog']");
            if (activeVideoDialog && !activeVideoDialog.querySelector(`[${MARATHON_BAR_ATTR}]`)) {
                injectVideoMarathonUI();
            }
        } catch (e) {
            console.error("[Adventurer] Marathon UI injection error:", e);
        }

        for (const mut of mutations) {
            for (const node of mut.addedNodes) {
                if (node instanceof HTMLElement) {
                    const menu = node.querySelector("#quests-entry") || (node.id === "quests-entry" ? node : null);
                    if (menu && _lastClickedQuestId) {
                        injectSkipButton(menu as HTMLElement, _lastClickedQuestId);
                    }

                    if (node.tagName === "ARTICLE" && node.id.startsWith("quest-tile-")) {
                        applySkipVisuals(node);
                    } else if (node.querySelectorAll) {
                        node.querySelectorAll("article[id^='quest-tile-']").forEach(applySkipVisuals);
                    }
                }
            }
        }
    });

    uiObserver.observe(document.body, { childList: true, subtree: true });

    document.querySelectorAll("article[id^='quest-tile-']").forEach(applySkipVisuals);
    injectVideoMarathonUI();
}

function stopUIObserver() {
    if (!uiObserver) return;
    uiObserver.disconnect();
    uiObserver = null;
    removeSkipStyles();
    removeMarathonStyles();
}

async function reportActiveStatus(questId: string | null, quest: any | null, statusData: { type: string; endsAt: number } | null) {
    if (!_serverOnline && !statusData) return;
    try {
        await requestServer("/active", {
            method: "POST",
            body: {
                questId,
                quest,
                statusData,
                userId: getCurrentUserId()
            }
        });
    } catch { }
}

async function sendHeartbeat(force = false) {
    const all = getAllQuests().filter(q => q?.id);

    const fingerprint = all.map(q => {
        const progress = q?.userStatus?.progress ?? {};
        const progressStr = Object.entries(progress)
            .map(([k, v]: [string, any]) => `${k}:${v?.value ?? 0}`)
            .join("|");
        const enrolled = q?.userStatus !== null && q?.userStatus !== undefined;
        return `${q.id}@${enrolled}@${progressStr}`;
    }).sort().join(",");

    if (!force && fingerprint === _lastHeartbeatQuestIds) {
        return _serverOnline;
    }
    _lastHeartbeatQuestIds = fingerprint;

    try {
        const res = await requestServer("/heartbeat", {
            method: "POST",
            body: {
                quests: all,
                userId: getCurrentUserId(),
                username: getCurrentUsername(),
                avatar: getCurrentAvatarUrl(),
                skippedQuests: getSkippedQuests(),
                assistedQuestIds: Array.from(_assistedQuestIds),
                pluginVersion: PLUGIN_VERSION
            }
        });

        if (res.ok) {
            const data = await res.json().catch(() => null);
            if (data?.priority_seq && data.priority_seq !== _lastPrioritySeq && data?.priority_quest_id) {
                _lastPrioritySeq = data.priority_seq;
                _priorityQuestId = String(data.priority_quest_id);
                seen.delete(_priorityQuestId);
                for (let i = queue.length - 1; i >= 0; i--) {
                    if (queue[i]?.quest?.id === _priorityQuestId) {
                        queue.splice(i, 1);
                    }
                }
            }
            if (data?.multi_stub_mode === true) {
                if (running) {
                    running = false;
                    queue.length = 0;
                    updateBar({ activeQuestName: null, forceKillVisible: false });
                }
            } else if (data?.auto_complete_enabled === false && running) {
                running = false;
                queue.length = 0;
                stopGame(undefined, false);
                updateBar({ activeQuestName: null, forceKillVisible: false });
            } else if (data?.auto_complete_enabled === true) {
                if (_prevAutoCompleteEnabled === false || (!running && queue.length === 0) || _priorityQuestId) {
                    processQuests();
                }
            }
            _prevAutoCompleteEnabled = data?.auto_complete_enabled ?? null;
            if (data?.skipped_quest_ids && Array.isArray(data.skipped_quest_ids)) {
                const serverSkipped = data.skipped_quest_ids;
                const currentSkipped = getSkippedQuests();
                const areEqual = serverSkipped.length === currentSkipped.length && serverSkipped.every(id => currentSkipped.includes(id));
                if (!areEqual) {
                    settings.store.skippedQuestsData = JSON.stringify(serverSkipped);
                    document.querySelectorAll("article[id^='quest-tile-']").forEach(applySkipVisuals);
                    const activeQ = getAcceptedQuests().find(q => (q?.config?.messages?.questName ?? q?.id) === _barState.activeQuestName);
                    if (activeQ && serverSkipped.includes(activeQ.id) && running) {
                        running = false;
                        updateBar({ activeQuestName: null, forceKillVisible: false });
                        processQuests();
                    }
                }
            }
            const reconnected = !_serverOnline;
            _serverOnline = true;
            _heartbeatFailureCount = 0;
            updateBar({ error: null });
            if (reconnected) {
                seen.clear();
            }
            return true;
        } else {
            _serverOnline = false;
            _heartbeatFailureCount++;
            if (_heartbeatFailureCount >= 2 && settings.store.gameTrackingMode === "server") {
                let data: any;
                try {
                    data = await res.json();
                } catch { }
                updateBar({ error: formatServerError(res.status, data) });
            }
            return false;
        }
    } catch (e) {
        _serverOnline = false;
        _heartbeatFailureCount++;
        if (_heartbeatFailureCount >= 2 && settings.store.gameTrackingMode === "server") {
            updateBar({ error: SERVER_OFFLINE_ERROR });
        }
        return false;
    }
}

function initKnownQuests() {
    if (_questIdsInitialized) return;
    for (const q of getAllQuests()) {
        if (q?.id) _knownQuestIds.add(q.id);
    }
    _questIdsInitialized = true;
}

function getOrbQuantity(quest: any): number {
    const rewards = quest?.config?.rewardsConfig?.rewards ?? [];
    for (const r of rewards) {
        if (r?.orbQuantity) return r.orbQuantity;
    }
    return 0;
}

let patchedVideo: HTMLVideoElement | null = null;
let originalPause: (() => void) | null = null;
let videoObserver: MutationObserver | null = null;

function getVideoQuestDurations(): Array<{ min: number; max: number }> {
    return getAcceptedQuests()
        .filter(q => q?.config?.taskConfigV2?.tasks?.["WATCH_VIDEO"] || q?.config?.taskConfigV2?.tasks?.["WATCH_VIDEO_ON_MOBILE"])
        .map(q => {
            const task = q.config.taskConfigV2.tasks["WATCH_VIDEO"] ?? q.config.taskConfigV2.tasks["WATCH_VIDEO_ON_MOBILE"];
            const target = task?.target ?? 0;
            return { min: Math.max(0, target - 2), max: target + 2 };
        });
}

function findByTestId(): HTMLVideoElement | null {
    const el = document.querySelector("[data-testid='discord-web-video-player-video']");
    return el instanceof HTMLVideoElement ? el : null;
}

function findByQuestId(): HTMLVideoElement | null {
    const questIdEl = document.querySelector("[data-quest-id]");
    if (!questIdEl) return null;
    const questId = (questIdEl as HTMLElement).dataset.questId;
    if (!questId) return null;

    const quest = getAcceptedQuests().find(q => q.id === questId);
    if (!quest) return null;

    const target = quest?.config?.taskConfigV2?.tasks?.["WATCH_VIDEO"]?.target
        ?? quest?.config?.taskConfigV2?.tasks?.["WATCH_VIDEO_ON_MOBILE"]?.target;
    if (!target) return null;

    const min = Math.max(0, target - 2);
    const max = target + 2;

    return [...document.querySelectorAll("video")].find(
        (v): v is HTMLVideoElement =>
            v instanceof HTMLVideoElement &&
            v.currentSrc.startsWith("blob:") &&
            v.duration >= min && v.duration <= max
    ) ?? null;
}

function findByDuration(): HTMLVideoElement | null {
    const ranges = getVideoQuestDurations();
    if (ranges.length === 0) return null;

    return [...document.querySelectorAll("video")].find(
        (v): v is HTMLVideoElement =>
            v instanceof HTMLVideoElement &&
            v.currentSrc.startsWith("blob:") &&
            ranges.some(r => v.duration >= r.min && v.duration <= r.max)
    ) ?? null;
}

function findPermissive(): HTMLVideoElement | null {
    return [...document.querySelectorAll("video")].find(
        (v): v is HTMLVideoElement =>
            v instanceof HTMLVideoElement &&
            !v.muted &&
            v.duration > 10
    ) ?? null;
}

function findQuestVideo(): HTMLVideoElement | null {
    const mode = settings.store.videoSelectorMode as VideoSelectorMode;

    if (mode === VideoSelectorMode.TestId) {
        return findByTestId() ?? findByQuestId() ?? findByDuration() ?? null;
    }
    if (mode === VideoSelectorMode.QuestId) {
        return findByQuestId() ?? findByDuration() ?? null;
    }
    if (mode === VideoSelectorMode.Duration) {
        return findByDuration() ?? null;
    }
    return findPermissive();
}

function patchQuestVideo(video: HTMLVideoElement) {
    if (patchedVideo === video) return;
    unpatchQuestVideo();

    originalPause = video.pause.bind(video);
    video.pause = () => {
        console.log("[Adventurer] pause() blocked on quest video");
    };
    patchedVideo = video;
    if (settings.store.enableFocusSpoof) {
        installFocusSpoof();
    }

    const questIdEl = document.querySelector("[data-quest-id]");
    const questId = (questIdEl as HTMLElement)?.dataset?.questId;
    if (questId) {
        reportAssist(questId);
    } else {
        const accepted = getAcceptedQuests();
        for (const q of accepted) {
            if (getQuestType(q) === QuestType.VIDEO) {
                reportAssist(q.id);
            }
        }
    }
}

function unpatchQuestVideo() {
    if (!patchedVideo || !originalPause) return;
    patchedVideo.pause = originalPause;
    patchedVideo = null;
    originalPause = null;
    uninstallFocusSpoof();
}

function tryPatchNow() {
    if (!settings.store.enableVideoTabOut) return;
    const video = findQuestVideo();
    if (video) patchQuestVideo(video);
}

const DISCORD_OVERLAY_TEXT_PATTERN = /^we paused the video while you are away\.?\s*resume to continue progress\.?$/i;
const ADVENTURER_OVERLAY_TEXT = "Adventurer kept this quest playing while you're tabbed out!";

function matchesPausedOverlayText(text: string | null | undefined): boolean {
    return !!text && DISCORD_OVERLAY_TEXT_PATTERN.test(text.trim());
}

function patchTextNodesIn(root: Node) {
    if (root.nodeType === Node.TEXT_NODE) {
        if (matchesPausedOverlayText(root.textContent)) {
            root.textContent = ADVENTURER_OVERLAY_TEXT;
        }
        return;
    }

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let current = walker.nextNode();
    while (current) {
        if (matchesPausedOverlayText(current.textContent)) {
            current.textContent = ADVENTURER_OVERLAY_TEXT;
        }
        current = walker.nextNode();
    }
}

function patchOverlayMessage() {
    document.querySelectorAll("[data-text-variant]").forEach(el => {
        if (el.children.length === 0 && matchesPausedOverlayText(el.textContent)) {
            el.textContent = ADVENTURER_OVERLAY_TEXT;
        }
    });

    if (patchedVideo?.isConnected) {
        const container = patchedVideo.closest("[role='dialog'], [data-quest-id]") ?? patchedVideo.parentElement;
        if (container) {
            patchTextNodesIn(container);
        }
    }
}

function startVideoObserver() {
    if (videoObserver) return;

    videoObserver = new MutationObserver(mutations => {
        if (patchedVideo && !patchedVideo.isConnected) {
            unpatchQuestVideo();
        }
        if (!patchedVideo) {
            tryPatchNow();
        }
        for (const mutation of mutations) {
            if (mutation.type === "characterData") {
                patchTextNodesIn(mutation.target);
            } else {
                mutation.addedNodes.forEach(node => patchTextNodesIn(node));
            }
        }
        patchOverlayMessage();
        injectVideoMarathonUI();
    });

    videoObserver.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true
    });
    patchOverlayMessage();
}

function stopVideoObserver() {
    if (!videoObserver) return;
    videoObserver.disconnect();
    videoObserver = null;
}

// ---------------------------------------------------------------------------
// Video Quest Marathon Mode
// ---------------------------------------------------------------------------

const MARATHON_STYLE_ID = "adventurer-video-marathon-styles";
const MARATHON_BAR_ATTR = "data-adventurer-marathon-bar";
const MARATHON_COUNTDOWN_ATTR = "data-adventurer-marathon-countdown";
// Gap between two autoplayed videos, picked fresh for every advance so runs do not share a rhythm.
const MARATHON_MIN_GAP_MS = 3000;
const MARATHON_MAX_GAP_MS = 5000;

let _marathonWatchedQuestId: string | null = null;
let _marathonPendingQuestId: string | null = null;
let _marathonWasCompletedOnOpen = false;
const _marathonCompletedAdvancedIds = new Set<string>();
let _marathonCountdownInterval: ReturnType<typeof setInterval> | null = null;
let _marathonOpenTimeout: ReturnType<typeof setTimeout> | null = null;

function getMarathonGapMs(): number {
    return MARATHON_MIN_GAP_MS + Math.random() * (MARATHON_MAX_GAP_MS - MARATHON_MIN_GAP_MS);
}

function injectMarathonStyles() {
    if (document.getElementById(MARATHON_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = MARATHON_STYLE_ID;
    style.textContent = `
        [${MARATHON_BAR_ATTR}] {
            display: inline-flex;
            align-items: center;
            flex-shrink: 0;
            margin-right: 4px;
        }
        .adventurer-marathon-toggle {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            cursor: pointer;
            user-select: none;
            position: relative;
            white-space: nowrap;
            padding: 4px 6px;
            border-radius: 8px;
            transition: background-color 0.15s ease;
        }
        .adventurer-marathon-toggle:hover {
            background-color: var(--background-mod-subtle, rgba(255, 255, 255, 0.06));
        }
        .adventurer-marathon-input {
            position: absolute;
            opacity: 0;
            width: 20px;
            height: 20px;
            margin: 0;
            cursor: pointer;
        }
        .adventurer-marathon-checkbox {
            width: 20px;
            height: 20px;
            flex: 0 0 20px;
            border-radius: 6px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            box-sizing: border-box;
            background-color: var(--checkbox-background-default);
            border: 1px solid var(--checkbox-border-default);
            transition: background-color 0.15s ease, border-color 0.15s ease;
        }
        .adventurer-marathon-toggle:hover .adventurer-marathon-checkbox {
            background-color: var(--checkbox-background-hover);
            border-color: var(--checkbox-border-hover);
        }
        .adventurer-marathon-toggle[data-selected="true"] .adventurer-marathon-checkbox {
            background-color: var(--checkbox-background-selected-default);
            border-color: var(--checkbox-border-selected-default);
        }
        .adventurer-marathon-toggle[data-selected="true"]:hover .adventurer-marathon-checkbox {
            background-color: var(--checkbox-background-selected-hover);
            border-color: var(--checkbox-border-selected-hover);
        }
        .adventurer-marathon-input:focus-visible + .adventurer-marathon-checkbox {
            outline: 2px solid var(--focus-primary, #00a8fc);
            outline-offset: 2px;
        }
        .adventurer-marathon-check {
            width: 14px;
            height: 14px;
            color: var(--checkbox-icon-active);
            opacity: 0;
            transform: scale(0.8);
            transition: opacity 0.12s ease, transform 0.12s ease;
        }
        .adventurer-marathon-toggle[data-selected="true"] .adventurer-marathon-check {
            opacity: 1;
            transform: scale(1);
        }
        .adventurer-marathon-label {
            color: var(--text-strong);
            font-family: var(--font-primary);
            font-size: 14px;
            font-weight: 500;
            line-height: 1.25;
        }
        [${MARATHON_COUNTDOWN_ATTR}] {
            position: absolute;
            inset: 0;
            z-index: 40;
            display: flex;
            align-items: center;
            justify-content: center;
            background: rgba(0, 0, 0, 0.62);
            backdrop-filter: blur(4px);
            padding: 16px;
            box-sizing: border-box;
        }
        .adventurer-marathon-card {
            background-color: var(--background-floating, #18191c);
            border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
            border-radius: 12px;
            padding: 18px 22px;
            width: min(340px, 90%);
            box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
            display: flex;
            flex-direction: column;
            align-items: center;
            text-align: center;
            gap: 10px;
            font-family: var(--font-primary);
        }
        .adventurer-marathon-ring-wrap {
            position: relative;
            width: 52px;
            height: 52px;
            display: flex;
            align-items: center;
            justify-content: center;
        }
        .adventurer-marathon-ring-svg {
            width: 52px;
            height: 52px;
            transform: rotate(-90deg);
        }
        .adventurer-marathon-ring-bg {
            fill: none;
            stroke: var(--background-mod-strong, rgba(255, 255, 255, 0.16));
            stroke-width: 4;
        }
        .adventurer-marathon-ring-fg {
            fill: none;
            stroke: var(--brand-500, #5865f2);
            stroke-width: 4;
            stroke-linecap: round;
            stroke-dasharray: 138.23;
            stroke-dashoffset: 0;
            transition: stroke-dashoffset 0.25s linear;
        }
        .adventurer-marathon-ring-icon {
            position: absolute;
            color: var(--text-strong, #fff);
            display: flex;
            align-items: center;
            justify-content: center;
        }
        .adventurer-marathon-eyebrow {
            color: var(--text-subtle, #b5bac1);
            font-size: 11px;
            font-weight: 700;
            letter-spacing: 0.06em;
            text-transform: uppercase;
        }
        .adventurer-marathon-next-title {
            color: var(--text-strong, #fff);
            font-size: 15px;
            font-weight: 600;
            line-height: 1.3;
            max-width: 100%;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .adventurer-marathon-next-orbs {
            color: var(--text-subtle, #b5bac1);
            font-size: 13px;
            font-weight: 500;
        }
        .adventurer-marathon-card-actions {
            display: flex;
            gap: 10px;
            width: 100%;
            margin-top: 4px;
        }
        .adventurer-marathon-btn {
            flex: 1;
            height: 36px;
            border-radius: 8px;
            border: none;
            font-family: var(--font-primary);
            font-size: 14px;
            font-weight: 500;
            cursor: pointer;
            transition: filter 0.12s ease, background-color 0.12s ease;
        }
        .adventurer-marathon-btn:hover {
            filter: brightness(1.08);
        }
        .adventurer-marathon-btn-secondary {
            background-color: var(--button-secondary-background, rgba(255, 255, 255, 0.12));
            color: var(--text-strong, #fff);
        }
        .adventurer-marathon-btn-primary {
            background-color: var(--brand-500, #5865f2);
            color: var(--white, #fff);
        }
    `;
    document.head.appendChild(style);
}

function removeMarathonStyles() {
    cancelMarathonCountdown();
    document.getElementById(MARATHON_STYLE_ID)?.remove();
    document.querySelectorAll(`[${MARATHON_BAR_ATTR}]`).forEach(el => el.remove());
}

function getCurrentModalQuestId(dialog: Element | null): string | null {
    if (!dialog) return _marathonPendingQuestId ?? _lastClickedQuestId;
    const questEl = dialog.querySelector("[data-quest-id]") as HTMLElement | null;
    if (questEl?.dataset?.questId) return questEl.dataset.questId;

    const img = dialog.querySelector("img[src*='/quests/']") as HTMLImageElement | null;
    const match = img?.src?.match(/\/quests\/(\d+)\//);
    if (match?.[1]) return match[1];

    return _marathonPendingQuestId ?? _lastClickedQuestId;
}

function getEligibleOrbVideoQuests(excludeQuestId?: string | null): any[] {
    const skipped = getSkippedQuests();
    return getAllQuests().filter(q =>
        q?.id &&
        q.id !== excludeQuestId &&
        !isQuestExpired(q) &&
        !isQuestComplete(q) &&
        !skipped.includes(q.id) &&
        getQuestType(q) === QuestType.VIDEO &&
        getOrbQuantity(q) > 0
    );
}

function openVideoQuestModal(quest: any): boolean {
    _lastClickedQuestId = quest?.id ?? _lastClickedQuestId;
    _marathonPendingQuestId = quest?.id ?? null;

    try {
        const mod = find(
            (m: any) =>
                m &&
                typeof m === "object" &&
                Object.values(m).some(
                    v => typeof v === "function" && String(v).includes("openStartClockTime") && String(v).includes("skipEnrollmentCheck")
                )
        );
        const opener = mod
            ? (Object.values(mod).find(
                v => typeof v === "function" && String(v).includes("openStartClockTime") && String(v).includes("skipEnrollmentCheck")
            ) as ((opts: any) => void) | undefined)
            : undefined;

        if (opener) {
            const QuestContentEnum = find(
                (m: any) => m && typeof m === "object" && typeof m.QUEST_HOME_DESKTOP === "number"
            );
            const questContent = QuestContentEnum?.QUEST_HOME_DESKTOP ?? 11;
            const ctaEnum = findByProps("QUEST_HOME_TILE_HEADER_WATCH_VIDEO");
            const sourceQuestContentCTA = ctaEnum?.QUEST_HOME_TILE_HEADER_WATCH_VIDEO ?? "QUEST_HOME_TILE_HEADER_WATCH_VIDEO";
            opener({
                quest,
                questContent,
                sourceQuestContent: questContent,
                sourceQuestContentCTA,
                autoplay: true
            });
            return true;
        }
    } catch (e) {
        console.warn("[Adventurer] Failed to open video quest modal via Webpack:", e);
    }

    const tilePlayBtn = document.querySelector(`article[id='quest-tile-${quest.id}'] [aria-label='Play']`) as HTMLElement | null;
    if (tilePlayBtn) {
        tilePlayBtn.click();
        return true;
    }

    return false;
}

function formatMarathonSubtext(remainingCount: number): string {
    if (remainingCount === 0) return "No other orb video quests remaining";
    return `Auto-play next orb video quest (${remainingCount} remaining)`;
}

function syncVideoMarathonCheckboxes() {
    const checked = !!settings.store.videoMarathonMode;
    document.querySelectorAll(`[${MARATHON_BAR_ATTR}]`).forEach(bar => {
        const dialog = bar.closest("[role='dialog']");
        const currentQuestId = getCurrentModalQuestId(dialog);
        const remaining = getEligibleOrbVideoQuests(currentQuestId).length;

        const toggle = bar.querySelector(".adventurer-marathon-toggle") as HTMLElement | null;
        const input = bar.querySelector(".adventurer-marathon-input") as HTMLInputElement | null;

        if (toggle) {
            toggle.setAttribute("data-selected", checked ? "true" : "false");
            toggle.title = formatMarathonSubtext(remaining);
        }
        if (input) {
            input.checked = checked;
        }
    });
}

function cancelMarathonCountdown() {
    if (_marathonCountdownInterval) {
        clearInterval(_marathonCountdownInterval);
        _marathonCountdownInterval = null;
    }
    if (_marathonOpenTimeout) {
        clearTimeout(_marathonOpenTimeout);
        _marathonOpenTimeout = null;
    }
    document.querySelectorAll(`[${MARATHON_COUNTDOWN_ATTR}]`).forEach(el => el.remove());
}

function executeMarathonAdvance(nextQuest: any) {
    cancelMarathonCountdown();
    if (!settings.store.videoMarathonMode) return;

    const questName = nextQuest?.config?.messages?.questName ?? nextQuest?.config?.messages?.gameTitle ?? nextQuest.id;
    const orbs = getOrbQuantity(nextQuest);

    showToastSafe({
        message: `Marathon Mode: Starting ${questName} (${orbs.toLocaleString()} Orbs)...`,
        type: ToastType.MESSAGE,
        id: toastGenId(),
        options: { duration: 3500 }
    });

    try {
        closeAllModals();
    } catch { }

    _marathonOpenTimeout = setTimeout(() => {
        _marathonOpenTimeout = null;
        if (!openVideoQuestModal(nextQuest)) {
            console.warn("[Adventurer] Marathon Mode could not open next video quest:", nextQuest.id);
            return;
        }
        // Sent with the next video's modal open, which is when a real Play click would land.
        pokeIdleTimer();
    }, 350);
}

function advanceMarathonToNextVideoQuest(currentQuestId?: string | null) {
    if (!settings.store.videoMarathonMode) return;
    if (currentQuestId && _marathonCompletedAdvancedIds.has(currentQuestId)) return;
    if (_marathonCountdownInterval || _marathonOpenTimeout) return;
    if (currentQuestId) _marathonCompletedAdvancedIds.add(currentQuestId);

    const nextQuests = getEligibleOrbVideoQuests(currentQuestId);
    if (nextQuests.length === 0) {
        showToastSafe({
            message: "Marathon Mode: No more orb video quests available.",
            type: ToastType.SUCCESS,
            id: toastGenId(),
            options: { duration: 4000 }
        });
        return;
    }

    const nextQuest = nextQuests[0];
    const questName = nextQuest?.config?.messages?.questName ?? nextQuest?.config?.messages?.gameTitle ?? nextQuest.id;
    const orbs = getOrbQuantity(nextQuest);

    const playerContainer = document.querySelector("[role='dialog'] [data-testid='discord-web-video-player-container']");
    if (!playerContainer) {
        // No player to draw the countdown over, so the same gap passes without one.
        _marathonOpenTimeout = setTimeout(() => {
            _marathonOpenTimeout = null;
            executeMarathonAdvance(nextQuest);
        }, getMarathonGapMs());
        return;
    }

    cancelMarathonCountdown();

    const overlay = document.createElement("div");
    overlay.setAttribute(MARATHON_COUNTDOWN_ATTR, "1");
    overlay.addEventListener("click", (e) => e.stopPropagation());

    const card = document.createElement("div");
    card.className = "adventurer-marathon-card";

    const totalMs = getMarathonGapMs();

    const eyebrow = document.createElement("div");
    eyebrow.className = "adventurer-marathon-eyebrow";
    eyebrow.textContent = `Up Next in ${Math.ceil(totalMs / 1000)}s`;

    const ringWrap = document.createElement("div");
    ringWrap.className = "adventurer-marathon-ring-wrap";
    ringWrap.innerHTML = `
        <svg class="adventurer-marathon-ring-svg" viewBox="0 0 52 52">
            <circle class="adventurer-marathon-ring-bg" cx="26" cy="26" r="22"></circle>
            <circle class="adventurer-marathon-ring-fg" cx="26" cy="26" r="22"></circle>
        </svg>
        <span class="adventurer-marathon-ring-icon" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8.5 5.14v14l11-7-11-7z"></path>
            </svg>
        </span>
    `;

    const titleEl = document.createElement("div");
    titleEl.className = "adventurer-marathon-next-title";
    titleEl.textContent = questName;
    titleEl.title = questName;

    const orbsEl = document.createElement("div");
    orbsEl.className = "adventurer-marathon-next-orbs";
    orbsEl.textContent = `◇ ${orbs.toLocaleString()} Orbs`;

    const btnRow = document.createElement("div");
    btnRow.className = "adventurer-marathon-card-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "adventurer-marathon-btn adventurer-marathon-btn-secondary";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => {
        cancelMarathonCountdown();
    });

    const playNowBtn = document.createElement("button");
    playNowBtn.type = "button";
    playNowBtn.className = "adventurer-marathon-btn adventurer-marathon-btn-primary";
    playNowBtn.textContent = "Play Now";
    playNowBtn.addEventListener("click", () => {
        executeMarathonAdvance(nextQuest);
    });

    btnRow.appendChild(cancelBtn);
    btnRow.appendChild(playNowBtn);

    card.appendChild(eyebrow);
    card.appendChild(ringWrap);
    card.appendChild(titleEl);
    card.appendChild(orbsEl);
    card.appendChild(btnRow);
    overlay.appendChild(card);
    playerContainer.appendChild(overlay);

    const ringFg = ringWrap.querySelector(".adventurer-marathon-ring-fg") as SVGCircleElement | null;
    const circumference = 138.23;
    const startedAt = Date.now();

    _marathonCountdownInterval = setInterval(() => {
        if (!overlay.isConnected || !settings.store.videoMarathonMode) {
            cancelMarathonCountdown();
            return;
        }
        const elapsed = Date.now() - startedAt;
        const remainingMs = Math.max(0, totalMs - elapsed);
        const remainingSec = Math.ceil(remainingMs / 1000);
        eyebrow.textContent = remainingSec > 0 ? `Up Next in ${remainingSec}s` : "Starting...";
        if (ringFg) {
            const progress = Math.min(1, elapsed / totalMs);
            ringFg.style.strokeDashoffset = String(circumference * progress);
        }
        if (remainingMs <= 0) {
            executeMarathonAdvance(nextQuest);
        }
    }, 100);
}

function checkMarathonQuestCompletion() {
    if (!settings.store.videoMarathonMode) return;
    if (!_marathonWatchedQuestId || _marathonWasCompletedOnOpen) return;
    if (_marathonCompletedAdvancedIds.has(_marathonWatchedQuestId)) return;

    const activeVideo = document.querySelector("[role='dialog'] [data-testid='discord-web-video-player-video']");
    if (!activeVideo) return;

    const quest = getAllQuests().find(q => q?.id === _marathonWatchedQuestId);
    if (quest?.userStatus?.completedAt) {
        advanceMarathonToNextVideoQuest(_marathonWatchedQuestId);
    }
}

function injectVideoMarathonUI(videoEl?: HTMLVideoElement | null) {
    const video = videoEl ?? findByTestId();
    if (!video) return;

    const dialog = video.closest("[role='dialog']");
    const currentQuestId = getCurrentModalQuestId(dialog);

    if (video.dataset.adventurerMarathonBound !== "1") {
        video.dataset.adventurerMarathonBound = "1";
        _marathonWatchedQuestId = currentQuestId;
        _marathonPendingQuestId = null;
        const currentQuest = currentQuestId ? getAllQuests().find(q => q?.id === currentQuestId) : null;
        _marathonWasCompletedOnOpen = !!currentQuest?.userStatus?.completedAt;

        video.addEventListener("ended", () => {
            if (video.dataset.adventurerMarathonHandled === "1") return;
            video.dataset.adventurerMarathonHandled = "1";
            const activeQuestId = getCurrentModalQuestId(video.closest("[role='dialog']")) ?? currentQuestId;
            advanceMarathonToNextVideoQuest(activeQuestId);
        });
    }

    const actions = dialog?.querySelector("[class*='actions_'], [class*='stackedActions_']");
    if (!actions) {
        if (video.isConnected) {
            setTimeout(() => injectVideoMarathonUI(video), 150);
        }
        return;
    }
    if (actions.querySelector(`[${MARATHON_BAR_ATTR}]`)) return;

    injectMarathonStyles();

    const checked = !!settings.store.videoMarathonMode;
    const remaining = getEligibleOrbVideoQuests(currentQuestId).length;

    const bar = document.createElement("div");
    bar.setAttribute(MARATHON_BAR_ATTR, "1");

    const label = document.createElement("label");
    label.className = "adventurer-marathon-toggle";
    label.setAttribute("data-selected", checked ? "true" : "false");
    label.title = formatMarathonSubtext(remaining);

    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "adventurer-marathon-input";
    input.checked = checked;
    input.addEventListener("change", () => {
        settings.store.videoMarathonMode = input.checked;
        syncVideoMarathonCheckboxes();
    });

    const box = document.createElement("span");
    box.className = "adventurer-marathon-checkbox";
    box.setAttribute("aria-hidden", "true");
    box.innerHTML = `<svg class="adventurer-marathon-check" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5 12.5L9.5 17L19 7.5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    const title = document.createElement("span");
    title.className = "adventurer-marathon-label";
    title.textContent = "Marathon Mode";

    label.appendChild(input);
    label.appendChild(box);
    label.appendChild(title);
    bar.appendChild(label);

    actions.prepend(bar);
}

// ---------------------------------------------------------------------------
// Interactive game overlay (PlayCanvas quest mini-games)
//
// Some quests run an actual mini-game inside a `discordsays.com` iframe. That
// frame is cross-origin from Discord itself, so the renderer can't reach into
// it directly (contentDocument/contentWindow.document throws a SecurityError).
// Injecting the overlay script therefore happens in the Electron main process
// via native.ts (webFrameMain.executeJavaScript bypasses the renderer-side
// same-origin restriction). Once the script is running inside the frame,
// `postMessage` *is* allowed cross-origin, so live toggle/color updates are
// pushed that way without needing to reinject anything.
// ---------------------------------------------------------------------------

const OVERLAY_MSG_TAG = "__adventurerOverlay";

function hexToFloatRgb(hex: string): [number, number, number] {
    const clean = (hex ?? "").replace("#", "").trim();
    const safe = /^[0-9a-fA-F]{6}$/.test(clean) ? clean : "00ff00";
    return [
        parseInt(safe.substring(0, 2), 16) / 255,
        parseInt(safe.substring(2, 4), 16) / 255,
        parseInt(safe.substring(4, 6), 16) / 255
    ];
}

// Builds the script that runs *inside* the quest iframe's own window (the
// PlayCanvas context). It's plain JS in a string — it cannot reference
// anything from this module's scope except what's interpolated in below.
function buildOverlayScript(): string {
    const enabled = !!settings.store.experiencesHack;
    const primary = hexToFloatRgb(settings.store.experiencesPrimaryColor);
    const secondary = hexToFloatRgb(settings.store.experiencesSecondaryColor);
    const hover = hexToFloatRgb(settings.store.experiencesHoverColor);

    return `(function () {
    if (window.${OVERLAY_MSG_TAG}Booting) return;
    window.${OVERLAY_MSG_TAG}Booting = true;

    let bootAttempts = 0;

    function boot() {
        const app = (window.pc && window.pc.app) || window.app;
        const canvasReady = document.querySelector("canvas");

        if (!app || !canvasReady) {
            bootAttempts++;
            if (bootAttempts > 200) {
                console.warn("[Adventurer] Gave up waiting for the PlayCanvas app/canvas after ~50s.");
                return;
            }
            setTimeout(boot, 250);
            return;
        }

        if (window.${OVERLAY_MSG_TAG}Installed) return;
        window.${OVERLAY_MSG_TAG}Installed = true;
        console.log("[Adventurer] Game overlay installed.");

    const SEE_THROUGH_WALLS = true;
    const state = {
        enabled: ${JSON.stringify(enabled)},
        autoComplete: ${JSON.stringify(!!settings.store.experiencesAutoComplete)},
        colorDefault: new pc.Color(${primary[0]}, ${primary[1]}, ${primary[2]}),
        colorDim: new pc.Color(${secondary[0]}, ${secondary[1]}, ${secondary[2]}),
        colorHover: new pc.Color(${hover[0]}, ${hover[1]}, ${hover[2]})
    };

    window.addEventListener("message", function (e) {
        const data = e.data;
        if (!data || !data["${OVERLAY_MSG_TAG}"]) return;
        if (data.type === "state") {
            state.enabled = !!data.enabled;
            if (data.primary) state.colorDefault.set(data.primary[0], data.primary[1], data.primary[2]);
            if (data.secondary) state.colorDim.set(data.secondary[0], data.secondary[1], data.secondary[2]);
        }
        if (data.type === "completion") {
            state.autoComplete = !!data.enabled;
        }
        if (data.type === "menu_state") {
            if (typeof data.esp === "boolean") state.enabled = data.esp;
            if (typeof data.autoComplete === "boolean") state.autoComplete = data.autoComplete;
        }
    });

    const SIGNS = [
        [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
        [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]
    ];
    const EDGES = [
        [0, 1], [1, 2], [2, 3], [3, 0],
        [4, 5], [5, 6], [6, 7], [7, 4],
        [0, 4], [1, 5], [2, 6], [3, 7]
    ];

    function getBoundingBox(entity) {
        if (!entity) return null;
        let aabb = null;
        const stack = [entity];
        while (stack.length) {
            const cur = stack.pop();
            const comp = cur.render || cur.model;
            if (comp && comp.meshInstances) {
                for (let j = 0; j < comp.meshInstances.length; j++) {
                    const mi = comp.meshInstances[j];
                    if (mi && mi.aabb) {
                        if (!aabb) aabb = mi.aabb.clone();
                        else aabb.add(mi.aabb);
                    }
                }
            }
            const ch = cur.children || [];
            for (let i = 0; i < ch.length; i++) stack.push(ch[i]);
        }

        const isSticker = /sticker/i.test(entity.name || "") || (entity.parent && /sticker/i.test(entity.parent.name || ""));

        if (aabb) {
            const he = aabb.halfExtents;
            let hx = he.x * 1.04;
            let hy = he.y * 1.04;
            let hz = he.z * 1.04;
            if (isSticker) {
                // Stickers are flat 2D decal quads with he.y near 0. Give them a clean, visible
                // 3D box thickness (5cm) so they don't clip into the surface or display flat.
                hx = Math.max(he.x * 1.08, 0.04);
                hy = Math.max(he.y * 1.08, 0.025);
                hz = Math.max(he.z * 1.08, 0.04);
            } else {
                hx = Math.max(hx, 0.01);
                hy = Math.max(hy, 0.01);
                hz = Math.max(hz, 0.01);
            }
            const c = aabb.center;
            return SIGNS.map(s => new pc.Vec3(c.x + s[0] * hx, c.y + s[1] * hy, c.z + s[2] * hz));
        }

        const pos = entity.getPosition();
        const ls = entity.getLocalScale ? entity.getLocalScale() : { x: 1, y: 1, z: 1 };
        const sx = Math.abs(ls.x) || 1, sy = Math.abs(ls.y) || 1, sz = Math.abs(ls.z) || 1;
        let rx = 0.05, ry = 0.05, rz = 0.05;
        const col = entity.collision;
        if (col) {
            if (col.type === "box" && col.halfExtents) {
                rx = Math.max(col.halfExtents.x * sx * 1.04, 0.02);
                ry = Math.max(col.halfExtents.y * sy * 1.04, 0.02);
                rz = Math.max(col.halfExtents.z * sz * 1.04, 0.02);
            } else if (col.radius) {
                const r = col.radius * Math.max(sx, sy, sz) * 1.04;
                rx = ry = rz = Math.max(r, isSticker ? 0.05 : 0.02);
            }
        }
        return SIGNS.map(s => new pc.Vec3(pos.x + s[0] * rx, pos.y + s[1] * ry, pos.z + s[2] * rz));
    }

    function drawBox(entity, color) {
        if (!entity || entity.enabled === false) return;
        const corners = getBoundingBox(entity);
        if (!corners) return;
        EDGES.forEach(([a, b]) => app.drawLine(corners[a], corners[b], color, !SEE_THROUGH_WALLS));
    }

    const PUZZLE_SCRIPTS = [
        "collectable", "collectible", "inspectionObject", "sendEventOnClickCollider",
        "changeCursorOnEvent", "useItem", "focusItem", "focusItemTakeable", "focusItemUsable",
        "focusItemNestable", "pushButton", "keypad", "slider", "snappingSlider",
        "snappingDial", "toggleSwitch", "door", "itemManipulator"
    ];

    function isPuzzleRelevant(entity) {
        if (!entity || entity.enabled === false) return false;
        if (entity.tags && typeof entity.tags.has === "function" && entity.tags.has("blocker")) return false;
        // Don't draw ESP boxes on camera navigation hotspots
        if (entity.script && entity.script.hotspot) return false;
        const name = (entity.name || "").toLowerCase();
        if (/^hotspot/i.test(name) || (entity.parent && /^hotspot/i.test(entity.parent.name || ""))) return false;
        if (/collect|sticker|crystal|pickup|inspect/i.test(name)) return true;
        if (!entity.script) return false;
        return PUZZLE_SCRIPTS.some(name => !!entity.script[name]);
    }

    function getInteractables() {
        const byTag = (app.root.findByTag && app.root.findByTag("interactable")) || [];
        const withCollision = (app.root.findComponents && app.root.findComponents("collision") || []).map(c => c.entity);
        const candidateSet = new Set(byTag);
        withCollision.forEach(e => candidateSet.add(e));
        const candidates = Array.from(candidateSet);

        let questKeywords = ["quest", "badge", "unlocked", "complete", "taken"];
        const uiElements = app.root.findComponents("element");

        uiElements.forEach(el => {
            if (el.text && el.text.length > 5 && el.text.length < 100) {
                const txt = el.text.toLowerCase();
                if (txt.includes("step") || txt.includes("quest") || txt.includes("find") || txt.includes("insert") || txt.includes("collect") || txt.includes("orb")) {
                    questKeywords = questKeywords.concat(txt.split(/[\\s_.:\\-]+/));
                    if (el.entity && el.entity.script) {
                        for (const sName in el.entity.script) {
                            const inst = el.entity.script[sName];
                            if (inst) {
                                for (const key in inst) {
                                    if (key.toLowerCase().includes("event") && typeof inst[key] === "string" && inst[key].length > 0) {
                                        questKeywords = questKeywords.concat(inst[key].toLowerCase().split(/[\\s_.:\\-]+/));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        });

        questKeywords = [...new Set(questKeywords)].filter(w => w.length > 3);
        const safetyWords = ["cube", "holo", "slot", "orb", "passcode", "password", "computer"];
        questKeywords = questKeywords.concat(safetyWords);

        let highSignalCount = 0;
        const relevantCandidates = candidates.filter(isPuzzleRelevant);

        relevantCandidates.forEach(entity => {
            if (!entity.script) {
                entity.isHighSignal = /collect|sticker|crystal|pickup/i.test(entity.name || "");
                if (entity.isHighSignal) highSignalCount++;
                return;
            }
            let matchesActiveQuestScope = false;
            if (/collect|sticker|crystal|pickup/i.test(entity.name || "") ||
                entity.script.inspectionObject || entity.script.collectable || entity.script.collectible) {
                matchesActiveQuestScope = true;
            }
            for (const sName in entity.script) {
                if (sName.startsWith("_")) continue;
                const instance = entity.script[sName];
                const attrs = instance.__attributes || {};
                const verifyPool = [
                    entity.name, sName, attrs.mouseUpEvent, attrs.takeEvent, attrs.event,
                    instance.event, instance.mouseUpEvent, instance.takeEvent
                ];
                verifyPool.forEach(val => {
                    if (typeof val === "string" && val.length > 0) {
                        const lowerVal = val.toLowerCase();
                        if (questKeywords.some(word => lowerVal.includes(word))) {
                            matchesActiveQuestScope = true;
                        }
                    }
                });
            }
            entity.isHighSignal = matchesActiveQuestScope;
            if (matchesActiveQuestScope) highSignalCount++;
        });

        // When the scene graph (graph.ts) found a quest manager, its objectives are exact: they replace the keyword guess.
        const graph = window.__adventurerGraph;
        let graphState = null;
        try { graphState = graph && graph.state(); } catch (e) {}
        if (graphState && graphState.ok && graphState.hasQuestManager && graphState.objectiveGuids.length) {
            relevantCandidates.forEach(entity => {
                let objective = false;
                try { objective = !!graph.isObjective(entity); } catch (e) {}
                entity.isHighSignal = objective;
            });
            return relevantCandidates;
        }

        if (highSignalCount === 0) {
            relevantCandidates.forEach(entity => { entity.isHighSignal = true; });
        }
        return relevantCandidates;
    }

    let hovered = null;
    let mouseX = 0;
    let mouseY = 0;

    const canvas = document.querySelector("canvas");

    let overlay = document.getElementById("adventurer-game-overlay");
    if (!overlay) {
        overlay = document.createElement("canvas");
        overlay.id = "adventurer-game-overlay";
        overlay.style.position = "absolute";
        overlay.style.top = "0";
        overlay.style.left = "0";
        overlay.style.pointerEvents = "none";
        overlay.style.zIndex = "2147483647";
        overlay.width = canvas.width;
        overlay.height = canvas.height;
        const parent = canvas.parentElement;
        if (parent) {
            parent.style.position = "relative";
            parent.appendChild(overlay);
        }
    }

    const ctx = overlay.getContext("2d");
    mouseX = canvas.width / 2;
    mouseY = canvas.height / 2;

    canvas.addEventListener("mousemove", function (e) {
        const rect = canvas.getBoundingClientRect();
        mouseX = e.clientX - rect.left;
        mouseY = e.clientY - rect.top;
    });

    let interactInputAttempts = 0;
    const interactInputTimer = setInterval(function () {
        if (window.interactInput) {
            clearInterval(interactInputTimer);
            return;
        }

        const inputEntity = app.root.findOne(function (node) {
            return node.script && node.script.interactablesInput;
        });

        if (inputEntity) {
            window.interactInput = inputEntity.script.interactablesInput;
            console.log("[Adventurer] Found interactablesInput on entity:", inputEntity.name);
            clearInterval(interactInputTimer);
            return;
        }

        interactInputAttempts++;
        if (interactInputAttempts === 20) {
            // ~10s of trying with nothing found — dump what script names *do*
            // exist in the scene so it's obvious whether "interactablesInput"
            // is just the wrong name for this particular quest game.
            const found = new Set();
            const scriptComponents = app.root.findComponents("script");
            scriptComponents.forEach(comp => {
                for (const key in comp) {
                    if (key.startsWith("_") || key === "entity" || key === "system" || key === "scripts") continue;
                    if (typeof comp[key] === "object" && comp[key] !== null) found.add(key);
                }
            });
            console.warn(
                "[Adventurer] Still haven't found an entity with a 'interactablesInput' script after 10s. " +
                "Script names actually present in this scene:",
                [...found].sort()
            );
        }
    }, 500);

    app.on("update", function () {
        if (!state.enabled) {
            ctx.clearRect(0, 0, overlay.width, overlay.height);
            return;
        }

        if (overlay.width !== canvas.width || overlay.height !== canvas.height) {
            overlay.width = canvas.width;
            overlay.height = canvas.height;
        }

        if (window.interactInput && typeof window.interactInput.raycastInteractables === "function") {
            try {
                window.interactInput.raycastInteractables({ x: mouseX, y: mouseY });
                if (window.interactInput.currentlySelectedInteractable) {
                    hovered = window.interactInput.currentlySelectedInteractable;
                } else if (window.interactInput.overInteractable) {
                    hovered = window.interactInput.overInteractable;
                } else {
                    hovered = null;
                }
            } catch (e) {}
        } else {
            const cam = app.root.findOne(e => e.camera && e.enabled);
            if (cam && cam.camera && typeof cam.camera.worldToScreen === "function") {
                const candidates = getInteractables();
                let closest = null, minDist = Infinity;
                for (let i = 0; i < candidates.length; i++) {
                    const ent = candidates[i];
                    if (!ent || ent.enabled === false) continue;
                    try {
                        const sp = cam.camera.worldToScreen(ent.getPosition());
                        if (sp && sp.z > 0) {
                            const dx = sp.x - mouseX, dy = sp.y - mouseY;
                            const dist = Math.sqrt(dx * dx + dy * dy);
                            if (dist < 45 && dist < minDist) {
                                minDist = dist;
                                closest = ent;
                            }
                        }
                    } catch (err) {}
                }
                hovered = closest;
            }
        }

        getInteractables().forEach(entity => {
            let boxColor = state.colorDim;
            if (entity.isHighSignal) boxColor = state.colorDefault;
            if (entity === hovered) boxColor = state.colorHover;
            drawBox(entity, boxColor);
        });

        ctx.clearRect(0, 0, overlay.width, overlay.height);

        if (hovered) {
            ctx.fillStyle = "#ffff00";
            ctx.font = "bold 16px monospace";
            ctx.fillText("Interactable!", 30, 50);
            if (hovered.name) ctx.fillText(hovered.name, 30, 80);
        }
    });

    function forceInteractDeep(entity) {
        if (!state.autoComplete || !entity) return;
        entity.enabled = true;
        if (entity.collision) entity.collision.enabled = true;

        if (entity.script) {
            const visited = new Set();
            function scanForEvents(obj, currentDepth) {
                currentDepth = currentDepth || 0;
                if (!obj || typeof obj !== "object" || currentDepth > 5) return;
                if (visited.has(obj)) return;
                visited.add(obj);
                for (const key in obj) {
                    if (key === "entity" || key === "app" || key === "_callbacks" || key === "system") continue;
                    try {
                        const value = obj[key];
                        if (typeof value === "string" && value.length > 0) {
                            const k = key.toLowerCase();
                            const val = value.toLowerCase();
                            if (/(?:close|off|stop|disable|lock|cancel|fail|reset|exit|down)/i.test(k) ||
                                /(?:close|off|stop|disable|lock|cancel|fail|reset|exit|down)/i.test(val)) {
                                continue;
                            }
                            if (value.includes(":") || k.includes("event") || k.includes("emit") || k.includes("trigger") || k.includes("success") || k.includes("unlock")) {
                                app.fire(value);
                            }
                        } else if (typeof value === "object" && value !== null) {
                            scanForEvents(value, currentDepth + 1);
                        }
                    } catch (e) {}
                }
            }
            for (const sName in entity.script) {
                if (sName.startsWith("_")) continue;
                const instance = entity.script[sName];
                if (instance.__attributes) scanForEvents(instance.__attributes, 0);
                scanForEvents(instance, 0);
                const coreMethods = ["execute", "onUse", "use", "activate", "click", "onInsert", "play"];
                for (let m = 0; m < coreMethods.length; m++) {
                    const method = coreMethods[m];
                    if (typeof instance[method] === "function") {
                        try { instance[method](); } catch (err) {}
                        break;
                    }
                }
            }
        }
        if (entity.children && entity.children.length > 0) {
            entity.children.forEach(child => forceInteractDeep(child));
        }
    }

    window.addEventListener("mousedown", function (e) {
        if (!state.autoComplete) return;
        if (e.button !== 0) return;
        if (!hovered) return;
        forceInteractDeep(hovered);
    });

    // Local quick-toggle, independent of the Adventurer setting above.
    window.addEventListener("keydown", function (e) {
        if (e.key === "b" || e.key === "B") state.enabled = !state.enabled;
    });
    } // end boot()

    boot();
})();`;
}

// Asks the main process to inject (and auto-reinject on future frame loads)
// the overlay script into any discordsays.com quest frame under this window.
// Everything that gets injected into a quest frame: the volume control, the ESP overlay, the minimap and the quest
// completion runner (each when enabled). Each part is an idempotent IIFE, so they can simply be concatenated.
function buildInjectedScript(): string {
    const parts: string[] = [];
    if (settings.store.experiencesVolumeControl) {
        parts.push(buildVolumeScript(settings.store.experiencesVolume, settings.store.experiencesMuted));
    }
    // The event graph serves the overlay and the completion runner (guessed recipes), so either one needs it. It is
    // pushed once, before both, and is idempotent in the frame.
    if (settings.store.experiencesHack || settings.store.experiencesAutoComplete) parts.push(buildGraphScript());
    if (settings.store.experiencesHack) parts.push(buildOverlayScript());
    if (settings.store.experiencesMinimap) parts.push(buildMinimapScript(minimapOptions()));
    // The runner gets the bundled recipes and the quest status. native.ts fills in the local (Workbench) profiles.
    // When auto-complete is disabled, enabled: false keeps all game hooks unattached while allowing manual Test Run / Execute Recipe.
    parts.push(buildCompletionScript({
        recipes: bundledRecipes,
        quests: completionQuests(),
        enabled: !!settings.store.experiencesAutoComplete
    }));
    parts.push(buildRecorderScript());
    const isPip = PictureInPictureStore?.isOpen ? PictureInPictureStore.isOpen() : false;
    const questAppIds = allQuestApplicationIds();
    _questAppIdsSig = JSON.stringify([...questAppIds].sort());
    parts.push(buildMenuScript({
        esp: !!settings.store.experiencesHack,
        minimap: !!settings.store.experiencesMinimap,
        autoComplete: !!settings.store.experiencesAutoComplete,
        questAppIds,
        isPip
    }));
    return parts.join("\n;\n");
}

// Every application id a quest can be played in: config.application.id plus the applications of each of its tasks
// (an activity quest lists its activity there).
function questApplicationIds(quest: any): string[] {
    const ids = new Set<string>();
    const add = (id: unknown) => {
        if (id !== null && id !== undefined && /^\d+$/.test(String(id))) ids.add(String(id));
    };
    add(quest?.config?.application?.id);
    add(getQuestAppId(quest));
    for (const task of Object.values<any>(quest?.config?.taskConfigV2?.tasks ?? {})) {
        for (const application of task?.applications ?? []) add(application?.id);
    }
    return [...ids];
}

// Every known and active quest application ID across all registered quests and bundled/saved profiles.
function allQuestApplicationIds(): string[] {
    const ids = new Set<string>();
    for (const quest of getAllQuests()) {
        if (!quest?.id) continue;
        for (const appId of questApplicationIds(quest)) ids.add(appId);
    }
    for (const r of bundledRecipes) {
        if (r && (r as any).application_id) ids.add(String((r as any).application_id));
    }
    return [...ids];
}

// Quest status per application id for the in-frame completion runner. Expired quests are left out. When several quests
// share an application the enrolled and unfinished one wins, then a completed one.
function computeCompletionQuests(): Record<string, CompletionQuestStatus> {
    const rank = (s: CompletionQuestStatus) => s.enrolled && !s.completed ? 2 : s.completed ? 1 : 0;
    const result: Record<string, CompletionQuestStatus> = {};
    for (const quest of getAllQuests()) {
        if (!quest?.id || isQuestExpired(quest)) continue;
        const status: CompletionQuestStatus = {
            questId: String(quest.id),
            name: String(quest.config?.messages?.questName ?? quest.id),
            enrolled: quest.userStatus !== null && quest.userStatus !== undefined,
            completed: isQuestComplete(quest)
        };
        for (const appId of questApplicationIds(quest)) {
            const known = result[appId];
            if (!known || rank(status) > rank(known)) result[appId] = status;
        }
        if (settings.store.experiencesAutoComplete && status.enrolled && !status.completed) {
            reportAssist(quest.id);
        }
    }
    return result;
}

const questSignature = (quests: Record<string, CompletionQuestStatus>) =>
    JSON.stringify(Object.entries(quests).sort(([a], [b]) => a.localeCompare(b)));

// The quest status the injected script was last built with, so quest events only re-inject when something changed.
let _completionQuestSig = "";
let _questAppIdsSig = "";
let _completedQuestIds: Set<string> | null = null;

function completionQuests(): Record<string, CompletionQuestStatus> {
    const quests = computeCompletionQuests();
    _completionQuestSig = questSignature(quests);
    return quests;
}

// Quest events after which the enrolled / completed state of a quest can differ.
const QUEST_SYNC_EVENTS = [
    "QUESTS_FETCH_CURRENT_QUESTS_SUCCESS",
    "QUESTS_ENROLL_SUCCESS",
    "QUESTS_SEND_HEARTBEAT_SUCCESS",
    "QUESTS_USER_STATUS_UPDATE",
    "QUESTS_USER_COMPLETION_UPDATE"
];

let _questSyncTimer: ReturnType<typeof setTimeout> | null = null;

// QuestStore handles the same events, so wait a moment for it to hold the new data before reading it.
function scheduleQuestSync() {
    if (_questSyncTimer) return;
    _questSyncTimer = setTimeout(() => {
        _questSyncTimer = null;
        if (normalizeAllQuests()) {
            try { findStoreLazy("QuestStore")?.emitChange?.(); } catch (e) { }
        }
        syncCompletionQuests();
        checkMarathonQuestCompletion();
    }, 300);
}

function broadcastPipState(isPip: boolean) {
    const msg = { [MENU_MESSAGE_TAG]: true, type: "pip_state", isPip };
    document.querySelectorAll("iframe").forEach(frame => {
        try {
            if (!/(^|\.)discordsays\.com$/i.test(new URL((frame as HTMLIFrameElement).src).hostname)) return;
            (frame as HTMLIFrameElement).contentWindow?.postMessage(msg, "*");
        } catch { }
    });
}

function broadcastQuestCompleted(questId: string, appIds: string[]) {
    const msg = { [MENU_MESSAGE_TAG]: true, type: "DISCORD_QUEST_COMPLETED", questId, appIds };
    document.querySelectorAll("iframe").forEach(frame => {
        try {
            const host = new URL((frame as HTMLIFrameElement).src).hostname;
            if (!/(^|\.)discordsays\.com$/i.test(host)) return;
            const frameAppId = host.split(".")[0];
            if (appIds.length > 0 && !appIds.includes(frameAppId)) return;
            (frame as HTMLIFrameElement).contentWindow?.postMessage(msg, "*");
        } catch { }
    });
}

function syncCompletionQuests() {
    const quests = computeCompletionQuests();
    if (_completedQuestIds === null) {
        _completedQuestIds = new Set<string>();
        for (const status of Object.values(quests)) {
            if (status.completed) _completedQuestIds.add(status.questId);
        }
    } else {
        const newlyCompleted = new Map<string, string[]>();
        for (const [appId, status] of Object.entries(quests)) {
            if (status.completed && !_completedQuestIds.has(status.questId)) {
                const arr = newlyCompleted.get(status.questId) ?? [];
                arr.push(appId);
                newlyCompleted.set(status.questId, arr);
            }
        }
        for (const [questId, appIds] of newlyCompleted.entries()) {
            _completedQuestIds.add(questId);
            broadcastQuestCompleted(questId, appIds);
        }
    }
    const currentAppIdsSig = JSON.stringify([...allQuestApplicationIds()].sort());
    const appIdsChanged = currentAppIdsSig !== _questAppIdsSig;
    const completionChanged = settings.store.experiencesAutoComplete && questSignature(quests) !== _completionQuestSig;
    if (!appIdsChanged && !completionChanged) return;
    refreshInjectedScripts();
}

// Switches the completion runner of the frames that are already running on or off.
function pushCompletion() {
    const message = buildCompletionMessage(!!settings.store.experiencesAutoComplete);
    document.querySelectorAll("iframe").forEach(frame => {
        try {
            if (!/(^|\.)discordsays\.com$/i.test(new URL((frame as HTMLIFrameElement).src).hostname)) return;
            (frame as HTMLIFrameElement).contentWindow?.postMessage(message, "*");
        } catch {
            // Not a URL we can parse or a frame that is gone: nothing to update.
        }
    });
}

function minimapOptions() {
    return {
        enabled: !!settings.store.experiencesMinimap,
        size: settings.store.experiencesMinimapSize,
        position: settings.store.experiencesMinimapPosition as "tl" | "tr" | "bl" | "br"
    };
}

// Live-updates the minimap of frames that are already running and refreshes what future frames start with.
function pushMinimap() {
    const message = buildMinimapMessage(minimapOptions());
    document.querySelectorAll("iframe").forEach(frame => {
        try {
            if (!/(^|\.)discordsays\.com$/i.test(new URL((frame as HTMLIFrameElement).src).hostname)) return;
            (frame as HTMLIFrameElement).contentWindow?.postMessage(message, "*");
        } catch {
            // Not a URL we can parse or a frame that is gone: nothing to update.
        }
    });
    if (Native && buildInjectedScript()) Native.setOverlayScript(buildInjectedScript()).catch(() => { });
}

async function startGameOverlay() {
    const script = buildInjectedScript();
    if (!script) return;
    if (!Native) {
        console.warn("[Adventurer] Game overlay's native bridge isn't available (VencordNative.pluginHelpers.Adventurer is missing). Either you're on a web/extension build (unsupported), or native.ts isn't sitting next to index.tsx in the plugin folder and wasn't picked up by the build.");
        return;
    }
    try {
        await Native.setOverlayScript(script);
    } catch (e) {
        console.error("[Adventurer] Failed to install game overlay:", e);
    }
}

function pushMenuState() {
    const isPip = PictureInPictureStore?.isOpen ? PictureInPictureStore.isOpen() : false;
    const message = buildMenuMessage({
        esp: !!settings.store.experiencesHack,
        minimap: !!settings.store.experiencesMinimap,
        autoComplete: !!settings.store.experiencesAutoComplete,
        questAppIds: allQuestApplicationIds(),
        isPip
    });
    document.querySelectorAll("iframe").forEach(frame => {
        try {
            if (!/(^|\.)discordsays\.com$/i.test(new URL((frame as HTMLIFrameElement).src).hostname)) return;
            (frame as HTMLIFrameElement).contentWindow?.postMessage(message, "*");
        } catch { }
    });
}

let _suppressVolumePush = false;

function handleExperienceToggle(e: MessageEvent) {
    const d = e && e.data;
    if (!d) return;
    if (d.__adventurerExperienceToggle) {
        if (d.feature === "esp") {
            settings.store.experiencesHack = !!d.enabled;
        } else if (d.feature === "minimap") {
            settings.store.experiencesMinimap = !!d.enabled;
        } else if (d.feature === "autoComplete") {
            settings.store.experiencesAutoComplete = !!d.enabled;
        }
        refreshInjectedScripts();
    } else if (d.__adventurerExperienceVolume) {
        _suppressVolumePush = true;
        try {
            if (typeof d.volume === "number") {
                settings.store.experiencesVolume = Math.min(100, Math.max(0, Math.round(d.volume)));
            }
            if (typeof d.muted === "boolean") {
                settings.store.experiencesMuted = d.muted;
            }
        } finally {
            _suppressVolumePush = false;
        }
    } else if (d.__adventurerSaveRecipe || d.type === "SAVE_RECIPE" || d.type === "RECIPE_RECORDING_COMPLETED") {
        const recipe = d.recipe;
        if (recipe && Native?.saveRecipe) {
            Native.saveRecipe(recipe).then(res => {
                if (res?.ok) {
                    showToastSafe({
                        message: "Recipe saved to ~/.adventurer/recipes!",
                        type: ToastType.SUCCESS,
                        id: toastGenId()
                    });
                } else {
                    console.error("[Adventurer] Failed to save recipe:", res?.error);
                }
            }).catch(err => {
                console.error("[Adventurer] Error calling Native.saveRecipe:", err);
            });
        }
    } else if (d.__adventurerShareRecipe || d.type === "SHARE_RECIPE") {
        const recipe = d.recipe;
        if (recipe && recipe.verifiedCompletion === true) {
            openRecipeForwardModal(recipe);
        } else {
            console.warn("[Adventurer] Share blocked: recipe quest completion not verified.", recipe);
        }
    }
}

// Re-evaluates which injected parts are wanted after a settings change: re-bakes what future frames get and tells
// the frames that are already running.
async function refreshInjectedScripts() {
    if (buildInjectedScript()) await startGameOverlay();
    else await stopGameOverlay();
    pushOverlayState(true);
    applyVolume();
    pushMinimap();
    pushCompletion();
    pushMenuState();
}

// Sends the current volume to the running activity frames and refreshes what future frames start with.
function applyVolume() {
    if (_suppressVolumePush || !settings.store.experiencesVolumeControl) return;
    pushVolume(settings.store.experiencesVolume, settings.store.experiencesMuted);
    if (Native) Native.setOverlayScript(buildInjectedScript()).catch(() => { });
}

async function stopGameOverlay() {
    if (!Native) return;
    try {
        await Native.clearOverlayScript();
    } catch (e) {
        console.error("[Adventurer] Failed to clear game overlay:", e);
    }
}

// Live-updates an already-injected overlay (color/enabled changes) without
// needing to reinject — postMessage works cross-origin even though direct
// DOM access to the iframe doesn't.
function pushOverlayState(force = false) {
    // `force` also pushes the "off" state, so turning the overlay off hides one that is already running.
    if (!settings.store.experiencesHack && !force) return;
    const enabled = !!settings.store.experiencesHack;
    const primary = hexToFloatRgb(settings.store.experiencesPrimaryColor);
    const secondary = hexToFloatRgb(settings.store.experiencesSecondaryColor);

    document.querySelectorAll("iframe").forEach(frame => {
        try {
            (frame as HTMLIFrameElement).contentWindow?.postMessage({
                [OVERLAY_MSG_TAG]: true,
                type: "state",
                enabled,
                primary,
                secondary
            }, "*");
        } catch (e) {
            // Cross-origin postMessage shouldn't throw, but be defensive anyway.
        }
    });

    // Also refresh what gets baked into future frame loads.
    if (Native && buildInjectedScript()) {
        Native.setOverlayScript(buildInjectedScript()).catch(() => { });
    }
}

(window as any).__adventurerFetchAndProcess = fetchAndProcess;

function sleep(ms: number) {
    return new Promise(res => setTimeout(res, ms));
}

let _debugGameQuestId: string | null = null;
let _activeDebugGame: any | null = null;
let _origGetRunningGames: (() => any[]) | null = null;
let _debugGamesChangeListener: ((action: any) => void) | null = null;

function stopGameDebug() {
    if (!_debugGameQuestId && !_activeDebugGame) return;

    if (_debugGamesChangeListener) {
        FluxDispatcher.unsubscribe("RUNNING_GAMES_CHANGE", _debugGamesChangeListener);
        _debugGamesChangeListener = null;
    }

    if (_origGetRunningGames && RunningGameStore) {
        RunningGameStore.getRunningGames = _origGetRunningGames;
        _origGetRunningGames = null;
    }

    const stoppedGame = _activeDebugGame;
    _activeDebugGame = null;
    _debugGameQuestId = null;

    if (stoppedGame) {
        const remainingGames = RunningGameStore?.getRunningGames?.() ?? [];
        FluxDispatcher.dispatch({
            type: "RUNNING_GAMES_CHANGE",
            games: remainingGames,
            added: [],
            removed: [stoppedGame]
        });
    }

    FluxDispatcher.dispatch({ type: "RUNNING_GAME_SET_DEBUG_GAME", game: null });
}

async function launchGameDebug(quest: any, forceExe?: string): Promise<boolean> {
    const appId = getQuestAppId(quest);
    if (!appId) {
        console.warn("[Adventurer] launchGameDebug: no appId found for quest", quest?.id);
        return false;
    }

    const appName = quest?.config?.application?.name ?? quest?.config?.messages?.gameTitle ?? quest?.config?.messages?.questName ?? appId;

    let exeName = `${appName}.exe`;

    if (forceExe) {
        exeName = forceExe;
    } else {
        try {
            const res = await fetch(`https://discord.com/api/v10/applications/public?application_ids=${appId}`);
            const data = await res.json();
            const appData = data?.[0];
            const exe = appData?.executables?.find((e: any) => e.os === "win32");
            if (exe?.name) {
                exeName = exe.name.replace(">", "");
            } else if (appData?.executables?.[0]?.name) {
                exeName = appData.executables[0].name.replace(">", "");
            } else {
                exeName = `${appName.replace(/[^\w\d]/g, "") || appName}.exe`;
            }
        } catch (e) {
            exeName = `${appName}.exe`;
        }
    }

    const minMs = (settings.store.questStartDelayMin ?? 15) * 1000;
    const maxMs = (settings.store.questStartDelayMax ?? 180) * 1000;
    const range = Math.max(0, maxMs - minMs);
    const startDelay = minMs + Math.random() * range;

    const endsAt = Date.now() + startDelay;
    await reportActiveStatus(quest.id, quest, { type: "waiting", endsAt });

    showToastSafe({
        message: `Starting "${appName}" in ${Math.round(startDelay / 1000)}s...`,
        type: ToastType.MESSAGE,
        id: toastGenId(),
        options: { duration: Math.min(startDelay, 5000) }
    });

    await sleep(startDelay);

    // Stop any previously active debug game cleanly
    if (_activeDebugGame || _debugGameQuestId) {
        stopGameDebug();
    }

    const pid = Math.floor(Math.random() * 30000) + 1000;
    const fakeGame = {
        id: String(appId),
        name: appName,
        exeName,
        exePath: `C:\\Program Files\\${appName}\\${exeName}`,
        pid,
        start: Date.now()
    };

    _activeDebugGame = fakeGame;
    _debugGameQuestId = quest.id;

    // 1. Hook RunningGameStore.getRunningGames so native scanner ticks don't overwrite it
    if (!_origGetRunningGames && RunningGameStore?.getRunningGames) {
        _origGetRunningGames = RunningGameStore.getRunningGames.bind(RunningGameStore);
        RunningGameStore.getRunningGames = () => {
            const real = _origGetRunningGames ? _origGetRunningGames() : [];
            if (_activeDebugGame && !real.some((g: any) => String(g?.id) === String(_activeDebugGame.id))) {
                return [...real, _activeDebugGame];
            }
            return real;
        };
    }

    // 2. Intercept incoming RUNNING_GAMES_CHANGE actions to prevent native scanner from removing our fake game
    if (!_debugGamesChangeListener) {
        _debugGamesChangeListener = (action: any) => {
            if (!_activeDebugGame) return;
            if (Array.isArray(action?.removed)) {
                action.removed = action.removed.filter((g: any) => String(g?.id) !== String(_activeDebugGame?.id));
            }
            if (Array.isArray(action?.games) && !action.games.some((g: any) => String(g?.id) === String(_activeDebugGame?.id))) {
                action.games.push(_activeDebugGame);
            }
        };
        FluxDispatcher.subscribe("RUNNING_GAMES_CHANGE", _debugGamesChangeListener);
    }

    // 3. Dispatch RUNNING_GAMES_CHANGE to wake up QuestStore heartbeat loop
    const currentGames = RunningGameStore?.getRunningGames?.() ?? [fakeGame];
    FluxDispatcher.dispatch({
        type: "RUNNING_GAMES_CHANGE",
        games: currentGames,
        added: [fakeGame],
        removed: []
    });

    // Also dispatch RUNNING_GAME_SET_DEBUG_GAME for overlay / compatibility
    FluxDispatcher.dispatch({ type: "RUNNING_GAME_SET_DEBUG_GAME", game: fakeGame });

    await reportActiveStatus(quest.id, quest, { type: "running", endsAt: 0 });
    return true;
}

async function stopGame(questName?: string, pauseAutoComplete = false) {
    if (settings.store.gameTrackingMode === "debug") {
        if (!_debugGameQuestId) return;

        const minMs = (settings.store.questStartDelayMin ?? 15) * 1000;
        const maxMs = (settings.store.questStartDelayMax ?? 180) * 1000;
        const range = Math.max(0, maxMs - minMs);
        const stopDelay = minMs + Math.random() * range;

        if (questName) {
            showToastSafe({
                message: `Stopping "${questName}" in ${Math.round(stopDelay / 1000)}s...`,
                type: ToastType.MESSAGE,
                id: toastGenId(),
                options: { duration: Math.min(stopDelay, 5000) }
            });
        }

        const currentQuest = getAllQuests().find(q => q.id === _debugGameQuestId);
        if (currentQuest) {
            const endsAt = Date.now() + stopDelay;
            await reportActiveStatus(_debugGameQuestId, currentQuest, { type: "stopping", endsAt });
        }

        await sleep(stopDelay);
        stopGameDebug();
        await reportActiveStatus(null, null, null);
    } else {
        if (_activeDebugGame) {
            stopGameDebug();
        }
        try {
            await requestServer("/stop", {
                method: "POST",
                body: { userId: getCurrentUserId(), pauseAutoComplete }
            });
        } catch (e) {
            console.error("[Adventurer] Failed to send stop command to game server:", e);
        }
    }
}

async function handleForceKill() {
    await stopGame(undefined, true);
    running = false;
    queue.length = 0;
    for (const q of getAcceptedQuests()) {
        if (q?.id) seen.add(q.id);
    }
    updateBar({ activeQuestName: null, forceKillVisible: false });
    showToastSafe({
        message: "Force killed active quest processes.",
        type: ToastType.FAILURE,
        id: toastGenId()
    });
}

// Discord's IdleStore marks the account idle after 10 minutes without activity and resets that clock
// from a 500 ms debounced listener on window for mouseup, wheel and keypress; nothing else listens for
// wheel there. A dispatched event is untrusted, so the browser runs no default action for it and it
// cannot scroll, and it does not bubble, so no element or React handler sees it.
function pokeIdleTimer() {
    if (!settings.store.idlePoke) return;
    window.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }));
}

async function launchGame(appId: string, quest: any, forceExe?: string): Promise<boolean> {
    if (quest?.id) reportAssist(quest.id);
    if (settings.store.gameTrackingMode === "debug") {
        const started = await launchGameDebug(quest, forceExe);
        if (started) pokeIdleTimer();
        return started;
    } else {
        try {
            const body: any = { id: appId, quest, userId: getCurrentUserId() };
            if (forceExe) body.forceExe = forceExe;

            const res = await requestServer("/run", {
                method: "POST",
                body
            });

            if (!res.ok) {
                let data: any;
                try { data = await res.json(); } catch { }

                if (data?.requires_confirmation && data.fallback_exe) {
                    const choice = await showFallbackModal(appId, data.fallback_exe);
                    if (choice === "try") {
                        addGameExecutable(appId, data.fallback_exe, questAppName(quest, appId));
                        return await launchGame(appId, quest, data.fallback_exe);
                    } else if (choice === "skip") {
                        toggleSkipQuest(quest.id);
                        document.querySelectorAll("article[id^='quest-tile-']").forEach(applySkipVisuals);
                        return false;
                    } else {
                        return false;
                    }
                }

                updateBar({ error: formatServerError(res.status, data) });
                return false;
            }

            // The server names the stub after a listed executable. One that this client's own list does not
            // name is added to it here, so the scanner reports the stub all the same.
            const data = await res.json().catch(() => null);
            if (data?.exe) ensureGameExecutable(appId, String(data.exe), data.name ?? questAppName(quest, appId));
            pokeIdleTimer();
            return true;
        } catch (e) {
            updateBar({ error: SERVER_OFFLINE_ERROR });
            return false;
        }
    }
}

async function waitForCompletion(quest: any, taskKey: string, target: number, questName: string, appId?: string, isVideo = false): Promise<boolean> {
    let gameWasDetected = (!isVideo && appId) ? isAppRunning(appId) : false;
    let gameClosed = false;

    const onGamesChange = (e: any) => {
        if (isVideo || !appId) return;
        const removed = e?.removed ?? [];
        if (removed.some((g: any) => String(g?.id) === String(appId))) {
            if (gameWasDetected) gameClosed = true;
        }
        if (isAppRunning(appId)) {
            gameWasDetected = true;
        }
    };

    if (!isVideo && appId) {
        FluxDispatcher.subscribe("RUNNING_GAMES_CHANGE", onGamesChange);
    }

    const cleanup = () => {
        if (!isVideo && appId) {
            FluxDispatcher.unsubscribe("RUNNING_GAMES_CHANGE", onGamesChange);
        }
    };

    if (settings.store.gameTrackingMode === "debug") {
        const completed = await new Promise<boolean>(resolve => {
            const onHeartbeat = (_event: any) => {
                if (gameClosed) {
                    FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
                    resolve(false);
                    return;
                }

                const updated = getAllQuests().find(q => q.id === quest.id);
                if (!updated) {
                    FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
                    resolve(false);
                    return;
                }

                const progress = updated?.userStatus?.progress?.[taskKey]?.value ?? 0;
                const isCompleted = !!updated?.userStatus?.completedAt;

                sendHeartbeat();

                if (progress >= target || isCompleted) {
                    FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
                    resolve(true);
                }
            };

            const onGamesChangeCheck = () => {
                if (gameClosed) {
                    FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
                    FluxDispatcher.unsubscribe("RUNNING_GAMES_CHANGE", onGamesChangeCheck);
                    resolve(false);
                }
            };

            FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
            if (!isVideo && appId) {
                FluxDispatcher.subscribe("RUNNING_GAMES_CHANGE", onGamesChangeCheck);
            }
        });

        cleanup();

        if (!completed || gameClosed) {
            showToastSafe({
                message: `Game closed — stopped "${questName}"`,
                type: ToastType.FAILURE,
                id: toastGenId(),
                options: { duration: 4000 }
            });
            running = false;
            queue.length = 0;
            await stopGame();
            return false;
        }

        const forceKillTimer = setTimeout(() => {
            updateBar({ forceKillVisible: true });
        }, 5000);

        await stopGame(questName);

        const buffer = 20 + Math.floor(Math.random() * 41);

        showToastSafe({
            message: `"${questName}" complete - waiting ${buffer}s buffer`,
            type: ToastType.SUCCESS,
            id: toastGenId(),
            options: { duration: 4000 }
        });

        const currentQuest = getAllQuests().find(q => q.id === quest.id);
        if (currentQuest) {
            const endsAt = Date.now() + (buffer * 1000);
            await reportActiveStatus(quest.id, currentQuest, { type: "cleanup", endsAt });
        }

        await sleep(buffer * 1000);
        clearTimeout(forceKillTimer);
        updateBar({ forceKillVisible: false });
        await reportActiveStatus(null, null, null);
        return true;
    }

    while (true) {
        await sleep(5000);

        if (!running) {
            cleanup();
            return false;
        }

        if (gameClosed) {
            cleanup();
            showToastSafe({
                message: `Game closed — stopped "${questName}"`,
                type: ToastType.FAILURE,
                id: toastGenId(),
                options: { duration: 4000 }
            });
            running = false;
            queue.length = 0;
            await stopGame(questName);
            return false;
        }

        const updated = getAllQuests().find(q => q.id === quest.id);
        if (!updated) {
            cleanup();
            await stopGame(questName);
            return false;
        }

        const progress = updated?.userStatus?.progress?.[taskKey]?.value ?? 0;
        const isCompleted = !!updated?.userStatus?.completedAt;

        updateBar({});

        const isOnline = await sendHeartbeat();

        if (progress >= target || isCompleted) {
            cleanup();
            const forceKillTimer = setTimeout(() => {
                updateBar({ forceKillVisible: true });
            }, 5000);

            await stopGame(questName);

            const buffer = 20 + Math.floor(Math.random() * 41);
            showToastSafe({
                message: `"${questName}" complete - waiting ${buffer}s buffer`,
                type: ToastType.SUCCESS,
                id: toastGenId(),
                options: { duration: 4000 }
            });
            await sleep(buffer * 1000);
            clearTimeout(forceKillTimer);
            updateBar({ forceKillVisible: false });
            return true;
        }

        if (!isOnline && _heartbeatFailureCount >= 2) {
            cleanup();
            return false;
        }
    }
}

async function runQueue() {
    if (running) { console.log("[Adventurer] runQueue: skipped (already running)"); return; }
    running = true;

    console.log(`[Adventurer] runQueue: starting with ${queue.length} items`);

    while (queue.length > 0 && running) {
        const current = queue.shift();
        if (!current) continue;

        const { quest, appId, questName, task } = current;

        console.log(`[Adventurer] runQueue: processing ${questName} (isVideo=${task.isVideo})`);
        updateBar({ activeQuestName: questName, error: null, forceKillVisible: false });
        reportAssist(quest.id);

        if (task.isVideo) {
            tryPatchNow();

            if (!patchedVideo) {
                console.log(`[Adventurer] runQueue: video player not active for "${questName}", skipping to next quest`);
                seen.delete(quest.id);
                continue;
            }

            showToastSafe({
                message: `Watching "${questName}" - tab away freely`,
                type: ToastType.MESSAGE,
                id: toastGenId(),
                options: { duration: 4000 }
            });

            const completed = await waitForCompletion(quest, task.key, task.target, questName, appId, task.isVideo);
            if (!completed) {
                console.log(`[Adventurer] runQueue: video quest "${questName}" was not completed`);
                if (!running) break;
                continue;
            }

        } else {
            if (!settings.store.enableGameTracking) { console.log(`[Adventurer] runQueue: game tracking disabled, skipping ${questName}`); continue; }

            console.log(`[Adventurer] runQueue: calling launchGame for ${questName} (appId=${appId})`);
            const ok = await launchGame(appId, quest);
            console.log(`[Adventurer] runQueue: launchGame returned ${ok} for ${questName}`);
            if (!ok) {
                console.log(`[Adventurer] runQueue: launchGame failed for "${questName}", skipping to next quest`);
                seen.delete(quest.id);
                if (!running) break;
                continue;
            }

            showToastSafe({
                message: `Running "${questName}"...`,
                type: ToastType.MESSAGE,
                id: toastGenId(),
                options: { duration: 3000 }
            });

            const completed = await waitForCompletion(quest, task.key, task.target, questName, appId, task.isVideo);
            if (!completed) {
                console.log(`[Adventurer] runQueue: quest "${questName}" was not completed`);
                if (!running) break;
                continue;
            }
        }

        showToastSafe({
            message: `Finished "${questName}"`,
            type: ToastType.SUCCESS,
            id: toastGenId(),
            options: { duration: 3000 }
        });
    }

    running = false;
    updateBar({ activeQuestName: null, forceKillVisible: false });
}

function isQuestExpired(quest: any): boolean {
    const expiresAt = quest?.config?.expiresAt;
    if (!expiresAt) return false;
    return Date.now() > new Date(expiresAt).getTime();
}

function isQuestComplete(quest: any): boolean {
    return !!quest?.userStatus?.completedAt;
}

export const enum QuestType {
    VIDEO = "VIDEO",
    EXPERIENCE = "EXPERIENCE",
    GAME = "GAME"
}

function getQuestAppId(quest: any, task?: any): string | null {
    return quest?.config?.application?.id
        ?? quest?.resolvedAppId
        ?? quest?.config?.taskConfigV2?.tasks?.["PLAY_ON_DESKTOP"]?.applications?.[0]?.id
        ?? quest?.config?.taskConfigV2?.tasks?.["STREAM_ON_DESKTOP"]?.applications?.[0]?.id
        ?? task?.applicationId
        ?? quest?.application_id
        ?? null;
}

function getQuestType(quest: any): QuestType {
    const tasks = quest?.config?.taskConfigV2?.tasks ?? {};

    if (tasks["WATCH_VIDEO"] || tasks["WATCH_VIDEO_ON_MOBILE"]) {
        return QuestType.VIDEO;
    }

    if (
        tasks["PLAY_EXPERIENCE"] ||
        tasks["LAUNCH_EXPERIENCE"] ||
        tasks["PLAY_ACTIVITY"] ||
        tasks["PLAY_ON_MOBILE"] ||
        tasks["MOBILE"]
    ) {
        return QuestType.EXPERIENCE;
    }

    const hasDesktopTask = !!(tasks["PLAY_ON_DESKTOP"] || tasks["STREAM_ON_DESKTOP"]);
    const appId = getQuestAppId(quest);

    if (hasDesktopTask && appId) {
        return QuestType.GAME;
    }

    return QuestType.EXPERIENCE;
}

function getQuestTask(quest: any): { key: string; target: number; isVideo: boolean; type: QuestType; applicationId?: string } | null {
    const tasks = quest?.config?.taskConfigV2?.tasks;
    if (!tasks) return null;

    const type = getQuestType(quest);

    const videoTask = tasks["WATCH_VIDEO"] ?? tasks["WATCH_VIDEO_ON_MOBILE"];
    if (type === QuestType.VIDEO && videoTask) {
        return {
            key: videoTask.type ?? (tasks["WATCH_VIDEO"] ? "WATCH_VIDEO" : "WATCH_VIDEO_ON_MOBILE"),
            target: videoTask.target ?? 0,
            isVideo: true,
            type: QuestType.VIDEO
        };
    }

    if (type === QuestType.GAME) {
        const desktopTask = tasks["PLAY_ON_DESKTOP"] ?? tasks["STREAM_ON_DESKTOP"];
        if (desktopTask) {
            const appId = getQuestAppId(quest);
            return {
                key: desktopTask.type ?? "PLAY_ON_DESKTOP",
                target: desktopTask.target ?? 0,
                isVideo: false,
                type: QuestType.GAME,
                applicationId: appId ?? undefined
            };
        }
    }

    const expKey = Object.keys(tasks)[0];
    const expTask = tasks[expKey];
    return {
        key: expKey ?? "EXPERIENCE",
        target: expTask?.target ?? 0,
        isVideo: false,
        type: QuestType.EXPERIENCE
    };
}

function checkForNewQuests() {
    if (!settings.store.notifyNewQuests) return;
    if (!_questIdsInitialized) return;

    const all = getAllQuests();
    const newQuests: any[] = [];

    for (const q of all) {
        if (!q?.id) continue;
        if (_knownQuestIds.has(q.id)) continue;
        _knownQuestIds.add(q.id);

        if (q?.userStatus !== null && q?.userStatus !== undefined) continue;
        if (q?.userStatus?.completedAt) continue;
        if (q?.userStatus?.claimedAt) continue;
        if (isQuestExpired(q)) continue;

        newQuests.push(q);
    }

    const filtered = newQuests.filter(quest => {
        const orbs = getOrbQuantity(quest);
        const isVideo = !!(quest?.config?.taskConfigV2?.tasks?.["WATCH_VIDEO"] || quest?.config?.taskConfigV2?.tasks?.["WATCH_VIDEO_ON_MOBILE"]);
        if (settings.store.notifyOrbsOnly && orbs === 0) return false;
        if (orbs < (settings.store.notifyMinOrbs ?? 0)) return false;
        if (isVideo && !settings.store.notifyVideoQuests) return false;
        return true;
    });

    if (filtered.length === 0) return;

    if (filtered.length === 1) {
        const quest = filtered[0];
        const orbs = getOrbQuantity(quest);
        const isVideo = !!(quest?.config?.taskConfigV2?.tasks?.["WATCH_VIDEO"] || quest?.config?.taskConfigV2?.tasks?.["WATCH_VIDEO_ON_MOBILE"]);
        const name = quest?.config?.messages?.questName ?? quest?.config?.messages?.gameTitle ?? quest?.id;
        const orbStr = orbs ? ` - ◇ ${orbs.toLocaleString()} orbs` : "";
        const kind = isVideo ? "Video quest" : "Game quest";

        const assets = quest?.config?.assets ?? {};
        let iconUrl: string | null = null;
        const tile = assets.gameTileDark ?? assets.gameTile;
        if (tile) {
            const tilePath = tile.startsWith("quests/") ? tile : `quests/${quest.config.id}/${tile}`;
            iconUrl = `https://cdn.discordapp.com/${tilePath}`;
        } else {
            iconUrl = "/assets/39556a7eb79145be.svg";
        }

        showNotification({
            title: "New Quest Available!",
            body: `${name}${orbStr}\n${kind}`,
            icon: iconUrl ?? undefined,
            onClick() { FluxDispatcher.dispatch({ type: "LAYER_POP_ALL" }); }
        });
    } else {
        const totalOrbs = filtered.reduce((sum, q) => sum + getOrbQuantity(q), 0);
        const orbStr = totalOrbs ? ` - ◇ ${totalOrbs.toLocaleString()} orbs total` : "";
        showNotification({
            title: `${filtered.length} New Quests Available!`,
            body: `${filtered.map(q => q?.config?.messages?.questName ?? q?.config?.messages?.gameTitle ?? q?.id).join(", ")}${orbStr}`,
            icon: "/assets/39556a7eb79145be.svg",
            onClick() { FluxDispatcher.dispatch({ type: "LAYER_POP_ALL" }); }
        });
    }
}

async function processQuests(): Promise<void> {
    // Even if the queue is actively running, still scan for new quests
    // and add them to the queue so runQueue() picks them up on its next
    // iteration. Only skip the heartbeat/checkForNewQuests part.
    const wasRunning = running;
    if (!wasRunning) {
        await sendHeartbeat();
        checkForNewQuests();
    }
    const accepted = getAcceptedQuests().sort((a, b) => {
        const getPct = (q: any) => {
            const tasks = q?.config?.taskConfigV2?.tasks ?? {};
            const progress = q?.userStatus?.progress ?? {};
            const key = Object.keys(tasks)[0];
            if (!key) return 0;
            const cur = progress[key]?.value
                ?? progress["WATCH_VIDEO"]?.value
                ?? progress["WATCH_VIDEO_ON_MOBILE"]?.value
                ?? 0;
            const total = tasks[key]?.target ?? 1;
            return cur / total;
        };
        const pctDiff = getPct(b) - getPct(a);
        if (Math.abs(pctDiff) > 0.0001) return pctDiff;
        const getExpiry = (q: any) => {
            const expiresAt = q?.config?.expiresAt;
            return expiresAt ? new Date(expiresAt).getTime() : Infinity;
        };
        return getExpiry(a) - getExpiry(b);
    });

    const skippedIds = getSkippedQuests();

    let newlyQueued = 0;
    for (const quest of accepted) {
        const task = getQuestTask(quest);
        const questName = quest?.config?.messages?.questName ?? quest?.id;

        if (isQuestComplete(quest)) continue;
        if (seen.has(quest.id)) continue;
        if (skippedIds.includes(quest.id)) continue;
        if (!task) continue;

        if (task.type !== QuestType.GAME) {
            continue;
        }

        const appId = getQuestAppId(quest, task);
        if (!appId) {
            continue;
        }

        if (!settings.store.enableGameTracking) continue;

        console.log(`[Adventurer] QUEUED GAME QUEST: ${questName} (appId=${appId})`);
        const item = { quest, appId, questName, task };
        if (_priorityQuestId && quest.id === _priorityQuestId) {
            queue.unshift(item);
            _priorityQuestId = null;
        } else {
            queue.push(item);
        }
        seen.add(quest.id);
        newlyQueued++;
    }

    if (newlyQueued > 0 || (queue.length > 0 && !wasRunning)) {
        console.log(`[Adventurer] processQuests: ${queue.length} quests queued (wasRunning=${wasRunning})`);
        if (queue.length > 0 && !wasRunning) runQueue();
    }
}

function onQuestsFetched() {
    if (normalizeAllQuests()) {
        try { findStoreLazy("QuestStore")?.emitChange?.(); } catch (e) { }
    }
    processQuests();
}

async function fetchAndProcess() {
    seen.clear();
    running = false;
    queue.length = 0;
    const all = getAllQuests();

    if (all.length === 0) {
        showToastSafe({ message: "No quests found.", type: ToastType.MESSAGE, id: toastGenId(), options: { duration: 3000 } });
        return;
    }

    const skippedIds = getSkippedQuests();

    const claimable = all.filter(isQuestClaimable);
    if (claimable.length > 0) {
        showToastSafe({ message: `Claiming ${claimable.length} reward(s)...`, type: ToastType.MESSAGE, id: toastGenId(), options: { duration: 3000 } });
        let captchaDeferrals = 0;
        let alreadyClaimed = 0;
        for (const q of claimable) {
            try {
                const res = await postClaimReward(q);
                dispatchClaimSuccess(q.id, res?.body?.claimed_at, res?.body?.entitlements);
            } catch (e: any) {
                if (isAlreadyClaimedError(e)) {
                    dispatchClaimSuccess(q.id, null, undefined);
                    alreadyClaimed++;
                } else if (isCaptchaClaimError(e)) {
                    // Discord serves a captcha popup; it settles (or fails) on
                    // its own. Leaving this one for the button/quest page
                    // keeps the burst from feeding the risk engine.
                    captchaDeferrals++;
                } else if (e?.status === 404 || (e?.status === 400 && !e?.body?.captcha_key)) {
                    // Discord fetches reward codes with GET, no body
                    await RestAPI.get({
                        url: `/quests/${q.id}/reward-code`
                    }).catch(() => { });
                }
            }
            // Randomized gap between claims; a fixed rapid burst looks like
            // API abuse and invites captcha challenges on the next claims.
            await sleep(1500 + Math.floor(Math.random() * 2500));
        }
        if (alreadyClaimed > 0) {
            showToastSafe({
                message: `${alreadyClaimed} reward(s) were already claimed.`,
                type: ToastType.MESSAGE,
                id: toastGenId(),
                options: { duration: 4000 }
            });
        }
        if (captchaDeferrals > 0) {
            showToastSafe({
                message: `${captchaDeferrals} reward(s) need a captcha. Solve them on the quest page or with the Claim Reward button.`,
                type: ToastType.FAILURE,
                id: toastGenId(),
                options: { duration: 6000 }
            });
        }
    }

    const unenrolled = all.filter(q =>
        (q?.userStatus === null || q?.userStatus === undefined) &&
        !isQuestExpired(q) &&
        !skippedIds.includes(q.id) &&
        getQuestTask(q) !== null
    );

    if (unenrolled.length > 0) {
        showToastSafe({ message: `Auto-enrolling in ${unenrolled.length} new quest(s)...`, type: ToastType.MESSAGE, id: toastGenId(), options: { duration: 3000 } });
        for (const q of unenrolled) {
            try {
                await RestAPI.post({
                    url: `/quests/${q.id}/enroll`,
                    body: { location: 11 }
                });
                await sleep(500);
            } catch (e) {
                console.error("[Adventurer] Failed to auto-enroll:", q.id, e);
            }
        }
        await sleep(1000);
    }

    const updatedAll = getAllQuests();
    const incomplete = updatedAll.filter(q =>
        q?.userStatus !== null &&
        q?.userStatus !== undefined &&
        !q?.userStatus?.completedAt &&
        !isQuestExpired(q) &&
        !skippedIds.includes(q.id)
    );

    if (incomplete.length === 0) {
        if (claimable.length === 0) {
            showToastSafe({ message: "No incomplete quests found.", type: ToastType.MESSAGE, id: toastGenId(), options: { duration: 3000 } });
        }
        return;
    }

    showToastSafe({
        message: `Found ${incomplete.length} quest${incomplete.length === 1 ? "" : "s"} to run...`,
        type: ToastType.MESSAGE,
        id: toastGenId(),
        options: { duration: 3000 }
    });

    await processQuests();
}

function isQuestClaimable(quest: any): boolean {
    return !!quest?.userStatus?.completedAt && !quest?.userStatus?.claimedAt;
}

// Discord's own claim request sends these attribution fields alongside
// platform/location. Its HTTP layer also auto-opens Discord's hCaptcha popup
// and retries with the solved token when the server answers 400 with a
// captcha_key. Requests without the sealed fields look like API abuse and
// get challenged far more often, so always send them.
function claimRewardBody(quest: any) {
    return {
        platform: 0,
        location: 11,
        metadata_sealed: null,
        traffic_metadata_sealed: quest?.trafficMetadataSealed ?? null
    };
}

// True when a claim failed because Discord served a captcha challenge that
// was not completed (hCaptcha passively failed, or the popup was closed).
// Discord's HTTP layer handles the popup itself; the promise only settles
// once that flow finishes.
function isCaptchaClaimError(e: any): boolean {
    if (e?.body?.captcha_key) return true;
    const errStr = String(e?.message || e);
    return /captcha/i.test(errStr) || errStr.includes("cancelled");
}

// Discord rejects duplicate claims with 403 code 260010 ("User has already
// claimed a reward for the given quest").
function isAlreadyClaimedError(e: any): boolean {
    return e?.status === 403 &&
        (e?.body?.code === 260010 || String(e?.body?.message || "").includes("already claimed"));
}

// The plugin claims through raw REST, which bypasses Discord's claim action,
// so nothing dispatches QUESTS_CLAIM_REWARD_SUCCESS and the quest store keeps
// reporting the quest as claimable until the next /quests/@me fetch. The bar
// would keep showing Claim Reward and a second click would hit the server's
// already-claimed rejection. Dispatch the update the store's reducer expects:
// entitlements.claimedAt sets userStatus.claimedAt, items must be non-empty
// because the reducer indexes items[0].
function dispatchClaimSuccess(questId: string, claimedAt?: string | null, entitlements?: any[]) {
    try {
        FluxDispatcher.dispatch({
            type: "QUESTS_CLAIM_REWARD_SUCCESS",
            questId,
            entitlements: {
                claimedAt: claimedAt ?? new Date().toISOString(),
                items: entitlements?.length ? entitlements : [{}],
                errors: []
            }
        });
    } catch (e) {
        console.warn("[Adventurer] Failed to update quest store after claim:", e);
    }
}

const CLAIM_RATE_LIMIT_MAX_WAIT_MS = 15000;

// POSTs the claim, honoring a 429's retry_after: a streak of captcha-backed
// claims trips Discord's rate limiter (observed retry_after ~5s after seven
// rapid claims), and the HTTP layer does not wait these out for
// plugin-issued REST calls. Waits the server-indicated time and retries once.
async function postClaimReward(quest: any): Promise<any> {
    try {
        return await RestAPI.post({
            url: `/quests/${quest.id}/claim-reward`,
            body: claimRewardBody(quest)
        });
    } catch (e: any) {
        if (e?.status !== 429) throw e;
        const retryAfterMs = Math.min((Number(e?.body?.retry_after) || 5) * 1000 + 500, CLAIM_RATE_LIMIT_MAX_WAIT_MS);
        console.warn(`[Adventurer] Claim rate limited, retrying in ${Math.round(retryAfterMs)}ms`);
        await sleep(retryAfterMs);
        return await RestAPI.post({
            url: `/quests/${quest.id}/claim-reward`,
            body: claimRewardBody(quest)
        });
    }
}

// Opens Discord's quest page. transitionTo is the exact call Discord's own
// sidebar Quests button makes, so it works from every route. (The old
// history-module lookup, findByProps("push", "replace", "goBack"), matches
// nothing on current clients and always fell through to DOM/URL fallbacks.)
function openQuestHome() {
    try {
        NavigationRouter.transitionTo("/quest-home");
    } catch (err) {
        console.warn("[Adventurer] transitionTo failed, falling back to DOM anchor:", err);
        // Only match Discord's own sidebar link, never the plugin's bar anchor
        // (marked with data-adventurer-anchor, clicking it would recurse).
        const domNode = document.querySelector('a[href="/quest-home"]:not([data-adventurer-anchor])') as HTMLElement | null;
        if (domNode) domNode.click();
        else window.open("https://discord.com/quest-home", "_blank");
    }
}

function AutoCompleteButton({ onClick, disabled }: { onClick: () => void; disabled: boolean; }) {
    const [hovered, setHovered] = React.useState(false);
    const isForceKill = _barState.forceKillVisible;

    let text = "Auto Complete";
    if (isForceKill) text = "Force kill";
    else if (disabled) text = "Running...";

    let bg = "var(--control-secondary-background-default)";
    let border = "var(--control-secondary-border-default)";
    let color = "var(--control-secondary-text-default)";

    if (isForceKill) {
        bg = hovered ? "var(--button-danger-background-hover)" : "var(--button-danger-background)";
        border = "transparent";
        color = "#fff";
    } else if (hovered && !disabled) {
        bg = "var(--control-secondary-background-active)";
        border = "var(--control-secondary-border-active)";
    }

    return (
        <button
            onClick={isForceKill ? handleForceKill : onClick}
            disabled={disabled && !isForceKill}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            style={{
                width: "100%",
                padding: "4px 0",
                fontSize: "14px",
                fontWeight: 500,
                borderRadius: "8px",
                cursor: (disabled && !isForceKill) ? "not-allowed" : "pointer",
                border: `1px solid ${border}`,
                backgroundColor: bg,
                color: color,
                opacity: (disabled && !isForceKill) ? 0.5 : 1,
                transition: "background-color 0.1s, border-color 0.1s",
            }}
        >
            {text}
        </button>
    );
}

function ClaimRewardButton({ onClick, claimState }: { onClick: () => void; claimState: string; }) {
    const [hovered, setHovered] = React.useState(false);

    let bg = "var(--control-primary-background-default)";
    let transitionTime = "0.1s";

    if (claimState === "claiming") {
        bg = "var(--control-connected-background-default)";
        transitionTime = "0.5s";
    } else if (claimState === "reverting") {
        bg = "var(--control-primary-background-default)";
        transitionTime = "0.25s";
    } else if (hovered) {
        bg = "var(--control-primary-background-hover)";
    }

    return (
        <button
            onClick={onClick}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            style={{
                width: "100%",
                padding: "4px 0",
                fontSize: "14px",
                fontWeight: 500,
                borderRadius: "8px",
                cursor: "pointer",
                border: "none",
                backgroundColor: bg,
                color: "#fff",
                transition: `background-color ${transitionTime} ease`,
            }}
        >
            Claim Reward
        </button>
    );
}

function DropdownItem({ label, onClick, danger }: { label: string, onClick: () => void, danger?: boolean }) {
    const [hovered, setHovered] = React.useState(false);
    return (
        <div
            role="menuitem"
            tabIndex={-1}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onClick={onClick}
            style={{
                padding: "6px 8px",
                margin: "2px 0",
                borderRadius: "4px",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                fontSize: "14px",
                fontWeight: 500,
                color: danger
                    ? (hovered ? "var(--white-500, #fff)" : "var(--text-danger, #da373c)")
                    : (hovered ? "var(--interactive-text-active, var(--interactive-active, #fff))" : "var(--interactive-text-default, var(--interactive-normal, #b5bac1))"),
                backgroundColor: hovered ? (danger ? "var(--button-danger-background, #da373c)" : "var(--background-modifier-hover)") : "transparent",
                transition: "background-color 0.1s, color 0.1s"
            }}
        >
            {label}
        </div>
    );
}

function ThreeDotMenu({ open, setOpen }: { open: boolean, setOpen: (v: boolean) => void }) {
    const [hovered, setHovered] = React.useState(false);
    const buttonRef = React.useRef<HTMLDivElement>(null);

    React.useEffect(() => {
        if (!open) return;
        const close = () => setOpen(false);
        document.addEventListener("click", close);
        return () => document.removeEventListener("click", close);
    }, [open, setOpen]);

    return (
        <>
            <div
                ref={buttonRef}
                role="button"
                tabIndex={0}
                onMouseEnter={() => setHovered(true)}
                onMouseLeave={() => setHovered(false)}
                onClick={(e) => {
                    e.stopPropagation();
                    setOpen(!open);
                }}
                style={{
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: "20px",
                    height: "20px",
                    color: hovered || open ? "var(--interactive-text-active, var(--interactive-active))" : "var(--interactive-text-default, var(--interactive-normal))",
                    transition: "color 0.1s"
                }}
            >
                <svg width="20" height="20" fill="none" viewBox="0 0 24 24">
                    <path fill="currentColor" fillRule="evenodd" d="M4 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10-2a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm8 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z" clipRule="evenodd"></path>
                </svg>
            </div>

            {open && buttonRef.current && (
                <div
                    className="adventurer-popout-bg"
                    style={{
                        position: "fixed",
                        left: buttonRef.current.getBoundingClientRect().right + 12,
                        top: buttonRef.current.getBoundingClientRect().top - 8,
                        padding: "6px 8px",
                        minWidth: "188px",
                        cursor: "default",
                        pointerEvents: "auto"
                    }}
                    onClick={(e) => e.stopPropagation()}
                >
                    <DropdownItem
                        label={settings.store.gameTrackingMode === "server" ? "Switch to Risky Tracking" : "Switch to Safe Tracking"}
                        onClick={() => {
                            settings.store.gameTrackingMode = settings.store.gameTrackingMode === "server" ? "debug" : "server";
                            showToastSafe({ message: `Switched to ${settings.store.gameTrackingMode} tracking mode`, type: ToastType.SUCCESS, id: toastGenId() });
                            setOpen(false);
                        }}
                    />
                    {running && (
                        <>
                            <div style={{ height: "1px", backgroundColor: "var(--background-modifier-accent)", margin: "4px 0" }}></div>
                            <DropdownItem
                                label="Skip quest"
                                onClick={() => {
                                    const activeQ = getAcceptedQuests().find(q => (q?.config?.messages?.questName ?? q?.id) === _barState.activeQuestName);
                                    if (activeQ) {
                                        toggleSkipQuest(activeQ.id);
                                        document.querySelectorAll("article[id^='quest-tile-']").forEach(applySkipVisuals);
                                    }
                                    setOpen(false);
                                }}
                            />
                            <DropdownItem
                                label="Kill game stub"
                                danger={true}
                                onClick={() => {
                                    handleForceKill();
                                    setOpen(false);
                                }}
                            />
                        </>
                    )}
                    <div role="separator" className="separator_c1e9c4" style={{ "--custom-menu-separator-margin": "8px" } as any}></div>
                    <DropdownItem
                        label="Hide This"
                        onClick={() => {
                            settings.store.barHidden = true;
                            setOpen(false);
                            if (_barUpdate) _barUpdate();
                            try { findStoreLazy("QuestStore")?.emitChange?.(); } catch (e) { }
                            FluxDispatcher.dispatch({ type: "QUEST_UPDATE" });
                        }}
                    />
                </div>
            )}
        </>
    );
}

function scheduleNextHeartbeat(delayMs = _heartbeatBackoffMs) {
    if (_heartbeatTimeoutHandle) {
        clearTimeout(_heartbeatTimeoutHandle);
        _heartbeatTimeoutHandle = null;
    }
    _heartbeatTimeoutHandle = setTimeout(async () => {
        await heartbeatTick();
    }, delayMs);
}

function triggerImmediateHeartbeat() {
    _heartbeatBackoffMs = HEARTBEAT_BASE_INTERVAL;
    scheduleNextHeartbeat(0);
}

async function heartbeatTick() {
    if (location.pathname.includes("/quest-home")) {
        if (normalizeAllQuests()) {
            try { findStoreLazy("QuestStore")?.emitChange?.(); } catch (e) { }
        }
        if (settings.store.barHidden) {
            settings.store.barHidden = false;
            try { findStoreLazy("QuestStore")?.emitChange?.(); } catch (e) { }
            FluxDispatcher.dispatch({ type: "QUEST_UPDATE" });
        }
    }

    const wasOnline = _serverOnline;
    const isOnline = await sendHeartbeat(true);

    if (isOnline) {
        _heartbeatBackoffMs = HEARTBEAT_BASE_INTERVAL;
        processQuests();
    } else {
        _heartbeatBackoffMs = Math.min(_heartbeatBackoffMs * 2, HEARTBEAT_MAX_BACKOFF);
    }

    scheduleNextHeartbeat(_heartbeatBackoffMs);
}

let _pipChangeListener: (() => void) | null = null;

export default definePlugin({
    name: "Adventurer",
    description: "Auto-runs Discord quests sequentially with completion tracking.",
    authors: [{ name: "ren", id: 163734654040539136n }],
    settings,
    dependencies: ["MessageAccessoriesAPI"],

    renderMessageAccessory(props: any) {
        return renderRecipeAccessory(props);
    },

    RecipeAccessory,
    renderRecipeAccessory,

    getQuestHomeComponent(NativeQuestHome: React.ComponentType<any>) {
        let wrapped = _questHomeWrapperCache.get(NativeQuestHome);
        if (!wrapped) {
            wrapped = function AdventurerQuestHomeWrapper(props: { topLevelRoute?: boolean }) {
                const { customQuestHome, customQuestHomeOnboarded } = settings.use([
                    "customQuestHome",
                    "customQuestHomeOnboarded",
                ]);
                const promptedRef = React.useRef(false);

                React.useEffect(() => {
                    if (promptedRef.current) return;
                    if (!customQuestHome && !customQuestHomeOnboarded) {
                        promptedRef.current = true;
                        openQuestHomeOnboardingModal({
                            onAccept: () => {
                                settings.store.customQuestHome = true;
                                settings.store.customQuestHomeOnboarded = true;
                            },
                            onKeepNative: () => {
                                settings.store.customQuestHome = false;
                                settings.store.customQuestHomeOnboarded = true;
                            },
                        });
                    }
                }, [customQuestHome, customQuestHomeOnboarded]);

                return customQuestHome
                    ? <CustomQuestHome {...props} NativeQuestHome={NativeQuestHome} />
                    : <NativeQuestHome {...props} />;
            };
            _questHomeWrapperCache.set(NativeQuestHome, wrapped);
        }
        return wrapped;
    },

    wrapOrbCheckout(origB4: (args: any) => any) {
        return function AdventurerOrbCheckout(args: any) {
            if (args?.skuId === NITRO_3_DAY_SKU && !settings.store.skipNitro3DayWarning) {
                const { price1Day, price3Day } = getCachedNitroPrices();
                openNitroPriceWarningModal({
                    price1Day,
                    price3Day,
                    onTakeMeThere: () => {
                        ensureNitro1DayInShop();
                        try {
                            NavigationRouter.transitionTo(NITRO_1_DAY_SHOP_URL);
                        } catch {
                            location.hash = `#itemSkuId=1298745361602449479`;
                        }
                    },
                    onProceedAndDontAsk: () => {
                        settings.store.skipNitro3DayWarning = true;
                        origB4(args);
                    },
                });
                return;
            }
            return origB4(args);
        };
    },

    ensureNitro1DayOrder(skuIds: readonly string[]) {
        return ensureNitro1DayOrder(skuIds);
    },

    shouldShowBar(quest: any) {
        if (settings.store.barHidden) return false;

        if (running || _barState.activeQuestName !== null) return true;

        const claimable = getAllQuests().some(q => isQuestClaimable(q));
        if (claimable) return true;

        const skippedIds = getSkippedQuests();
        const availableCount = getAllQuests().filter(q =>
            q && q.id &&
            !q?.userStatus?.completedAt &&
            !isQuestExpired(q) &&
            !skippedIds.includes(q.id)
        ).length;

        return availableCount > 0;
    },

    patches: [
        ...forwardModalPatches,
        {
            find: '"quest bar rendered"',
            replacement: {
                match: /\(0,(\i)\.jsx\)\(\i,\{quest:(\i)\}\)/,
                replace: "(!$self.shouldShowBar($2) ? null : (0,$1.jsx)($self.AdventurerBar,{quest:$2}))"
            }
        },
        {
            find: '"data-testid":"quest-bar-container"',
            replacement: {
                match: /(return\s*\(\s*0\s*,\s*(\i)\.(jsx|jsxs)\s*\)\s*\(\s*\i\.\i\s*,\s*\{\s*questOrQuests\s*:\s*(\i)\s*,\s*questContent\s*:\s*\i\.\i\.QUEST_BAR_V2)/,
                replace: "if(!$self.shouldShowBar($4)) return null;\nreturn (0,$2.$3)($self.AdventurerBar, { quest: $4 });\n$1"
            }
        },
        {
            find: '"Not rendered due to ineligibility"',
            replacement: {
                match: /return ([^;]+?"Not rendered due to ineligibility"[^;]*?,null);/,
                replace: "if(!$self.shouldShowBar(t)) return $1;"
            }
        },
        {
            // The quest header shown above a running activity (quest name, progress %, claim button). The volume
            // control goes first in the progress stack, next to the progress bar.
            find: '"quest-activity-header-popout"',
            replacement: {
                match: /(\(0,(\i)\.jsxs\)\(\i\.\i,\{className:\i\.\i,direction:"horizontal",align:"center",gap:16,children:\[)(?=\(0,\i\.jsxs\)\("div",\{className:\i\.\i,children:\[\(0,\i\.jsx\)\(\i\.\i,\{variant:"text-sm\/semibold")/,
                replace: "$1(0,$2.jsx)($self.QuestVolume,{}),"
            }
        },
        {
            find: '"quest-home-hero-banner"',
            replacement: {
                match: /([a-zA-Z0-9_$]+)\.d\(([a-zA-Z0-9_$]+),\{default:\(\)=>([a-zA-Z0-9_$]+)\}\)/,
                replace: "$1.d($2,{default:()=>$self.getQuestHomeComponent($3)})"
            }
        },
        {
            find: '"orb-checkout-payment-modal-key"',
            replacement: {
                match: /([a-zA-Z0-9_$]+)\.d\(([a-zA-Z0-9_$]+),\{\},\{B4:(function\([a-zA-Z0-9_$]+\)\{.+?\}),o6:/,
                replace: "$1.d($2,{},{B4:$self.wrapOrbCheckout($3),o6:"
            }
        },
        {
            find: '"shop_home_carousel"',
            replacement: {
                match: /([a-zA-Z0-9_$]+)\(([a-zA-Z0-9_$]+)\.rankedSkuIds\)/,
                replace: "$1($self.ensureNitro1DayOrder($2.rankedSkuIds))"
            }
        },
        {
            // CollectiblesCategoryStore mutates its products Map in place on COLLECTIBLES_PRODUCT_FETCH_SUCCESS,
            // so hooks memoizing on the Map reference (like the Orbs Shop hero row) never see injected products.
            find: 'displayName="CollectiblesCategoryStore"',
            replacement: {
                match: /(COLLECTIBLES_PRODUCT_FETCH_SUCCESS:function\([a-zA-Z0-9_$]+\)\{[\s\S]*?)([a-zA-Z0-9_$]+)\.set\(([a-zA-Z0-9_$]+),([a-zA-Z0-9_$]+)\),/,
                replace: "$1($2=new Map($2)).set($3,$4),"
            }
        },
        {
            // Discord hardcodes a client-side hide check for PREMIUM_TIER_2_1_DAY (1298745361602449479) in ShopProductCard.
            find: '"collectibles-shop-product-card"',
            replacement: {
                match: /([a-zA-Z0-9_$]+)===[a-zA-Z0-9_$]+\.[a-zA-Z0-9_$]+\.PREMIUM_TIER_2_1_DAY&&![a-zA-Z0-9_$]+/,
                replace: "false"
            }
        }
    ],

    CommunityShareCheckbox,

    commands: [
        {
            name: "stats",
            description: "Share your Adventurer quest statistics in this chat via Adventurer Bot.",
            inputType: ApplicationCommandInputType.BUILT_IN,
            options: [
                {
                    name: "private",
                    description: "Only show the stats to yourself (default: false)",
                    type: ApplicationCommandOptionType.BOOLEAN,
                    required: false
                },
                {
                    name: "scope",
                    description: "Show stats for this Discord account or all accounts",
                    type: ApplicationCommandOptionType.STRING,
                    required: false,
                    choices: [
                        { label: "This Account", name: "This Account", value: "account" },
                        { label: "All Accounts", name: "All Accounts", value: "all" }
                    ]
                }
            ],
            async execute(args: any[], ctx: any) {
                const isPrivate = Boolean(findOption(args, "private", false));
                const scope = findOption(args, "scope", "account");
                const userId = getCurrentUserId();

                if (!userId || userId === "unknown") {
                    sendBotMessage(ctx.channel.id, {
                        content: "Could not determine your Discord user ID."
                    });
                    return;
                }

                let statsToken: string;
                try {
                    const res = await requestServer(`/stats?userId=${encodeURIComponent(userId)}&scope=${encodeURIComponent(scope)}`);
                    if (!res.ok) {
                        throw new Error(`HTTP ${res.status}`);
                    }
                    const data = await res.json();
                    if (!data?.token) {
                        throw new Error("Missing stats token from Adventurer server");
                    }
                    statsToken = String(data.token);
                } catch {
                    sendBotMessage(ctx.channel.id, {
                        content: "Adventurer desktop app is not running. Start Adventurer and try `/stats` again."
                    });
                    return;
                }

                const fetchBotCommand = async () => {
                    try {
                        const idxRes = await RestAPI.get({ url: "/users/@me/application-command-index" });
                        const cmds: any[] = idxRes?.body?.application_commands ?? [];
                        return cmds.find(
                            c => String(c?.application_id) === ADVENTURER_BOT_ID && c?.name === "adventurer-stats"
                        ) ?? null;
                    } catch {
                        return null;
                    }
                };

                let botCmd = await fetchBotCommand();
                if (!botCmd) {
                    const authorized = await new Promise<boolean>(resolve => {
                        if (typeof OAuth2AuthorizeModal === "function" && typeof openModal === "function") {
                            let settled = false;
                            try {
                                openModal((props: any) => (
                                    <OAuth2AuthorizeModal
                                        {...props}
                                        clientId={ADVENTURER_BOT_ID}
                                        scopes={["applications.commands"]}
                                        integrationType={1}
                                        cancelCompletesFlow={false}
                                        callback={() => {
                                            settled = true;
                                            resolve(true);
                                        }}
                                    />
                                ), {
                                    onCloseCallback() {
                                        if (!settled) resolve(false);
                                    }
                                });
                            } catch {
                                resolve(false);
                            }
                        } else {
                            window.open(ADVENTURER_BOT_INSTALL_URL, "_blank");
                            resolve(false);
                        }
                    });

                    if (!authorized) {
                        sendBotMessage(ctx.channel.id, {
                            content: `Authorize Adventurer Bot first to share stats via embeds: ${ADVENTURER_BOT_INSTALL_URL}`
                        });
                        return;
                    }

                    botCmd = await fetchBotCommand();
                    if (!botCmd) {
                        sendBotMessage(ctx.channel.id, {
                            content: "Adventurer Bot was authorized, please run `/stats` again in a moment."
                        });
                        return;
                    }
                }

                try {
                    const sessionId = AuthenticationStore?.getSessionId?.() ?? crypto.randomUUID().replace(/-/g, "");
                    const nonce = String((BigInt(Date.now() - 1420070400000) << 22n));
                    const options: any[] = [
                        { type: 3, name: "token", value: statsToken }
                    ];
                    if (isPrivate) {
                        options.push({ type: 5, name: "private", value: true });
                    }

                    await RestAPI.post({
                        url: "/interactions",
                        body: {
                            type: 2,
                            application_id: ADVENTURER_BOT_ID,
                            guild_id: ctx.guild?.id ?? null,
                            channel_id: ctx.channel.id,
                            session_id: sessionId,
                            data: {
                                version: botCmd.version,
                                id: botCmd.id,
                                name: botCmd.name,
                                type: 1,
                                options,
                                application_command: botCmd,
                                attachments: []
                            },
                            nonce
                        }
                    });
                } catch (e: any) {
                    console.error("[Adventurer] Failed to invoke Adventurer Bot /adventurer-stats:", e);
                    sendBotMessage(ctx.channel.id, {
                        content: `Failed to trigger Adventurer Bot stats command (${e?.message || "unknown error"}).`
                    });
                }
            }
        }
    ],

    QuestVolume() {
        const { experiencesVolumeControl } = settings.use(["experiencesVolumeControl"]);
        if (!experiencesVolumeControl) return null;
        return <VolumeControl settings={settings as any} onChange={applyVolume} />;
    },

    AdventurerBar({ quest }: { quest: any; }) {
        const [, forceUpdate] = React.useReducer((x: number) => x + 1, 0);
        const [menuOpen, setMenuOpen] = React.useState(false);
        const [subtitleHovered, setSubtitleHovered] = React.useState(false);
        const [claimState, setClaimState] = React.useState<"idle" | "claiming" | "reverting">("idle");

        const [interpolatedProgress, setInterpolatedProgress] = React.useState<number | null>(null);

        // "idle"    — game not running, show raw value
        // "waiting" — game running, waiting for first/next heartbeat to sync baseline
        // "counting" — heartbeat received, ticking up every second
        const [syncState, setSyncState] = React.useState<"idle" | "waiting" | "counting">("idle");

        // Stores the synced baseline: the value and wall-clock time of the last heartbeat
        const heartbeatRef = React.useRef<{ value: number; at: number } | null>(null);

        // Compute the active quest ID here — before any effects — so we can
        // safely use it in dep arrays without hitting a temporal dead zone.
        const _activeQuestId: string | null = (() => {
            if (_barState.activeQuestName) {
                return getAllQuests().find(q =>
                    (q?.config?.messages?.questName ?? q?.id) === _barState.activeQuestName
                )?.id ?? null;
            }
            return getAllQuests().find(q => isQuestClaimable(q))?.id ?? null;
        })();

        // Flux subscriptions + bar update registration
        React.useEffect(() => {
            _barUpdate = forceUpdate;

            const handleSync = () => forceUpdate(Math.random());
            FluxDispatcher.subscribe("QUESTS_FETCH_CURRENT_QUESTS_SUCCESS", handleSync);
            FluxDispatcher.subscribe("QUEST_UPDATE", handleSync);

            const syncInterval = setInterval(handleSync, 5000);

            return () => {
                if (_barUpdate === forceUpdate) _barUpdate = null;
                FluxDispatcher.unsubscribe("QUESTS_FETCH_CURRENT_QUESTS_SUCCESS", handleSync);
                FluxDispatcher.unsubscribe("QUEST_UPDATE", handleSync);
                clearInterval(syncInterval);
            };
        }, []);

        // Heartbeat listener — on every QUESTS_SEND_HEARTBEAT_SUCCESS, read the
        // fresh value from the store, stamp it with the current time, and switch
        // to "counting" so the ticker starts from this known-good baseline.
        React.useEffect(() => {
            const onHeartbeat = () => {
                if (!running) return;
                const lq = getAllQuests().find(q => q.id === _activeQuestId);
                if (!lq) return;
                const tk = getQuestTask(lq)?.key;
                if (!tk) return;
                const value = lq?.userStatus?.progress?.[tk]?.value ?? 0;
                heartbeatRef.current = { value, at: Date.now() };
                setSyncState("counting");
            };

            FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
            return () => FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", onHeartbeat);
        }, [running, _activeQuestId]);

        // Reset sync state when the game stops or the active quest changes
        React.useEffect(() => {
            if (!running) {
                heartbeatRef.current = null;
                setSyncState("idle");
                setInterpolatedProgress(null);
            } else {
                // New quest started — wait for first heartbeat before counting
                heartbeatRef.current = null;
                setSyncState("waiting");
                setInterpolatedProgress(null);
            }
        }, [running, _activeQuestId]);

        // 1-second ticker — only active while "counting". Caps progression at 58s and waits 75s for heartbeat resync.
        React.useEffect(() => {
            if (syncState !== "counting" || !running) return;

            const tick = () => {
                if (!heartbeatRef.current) return;
                const { value, at } = heartbeatRef.current;
                const elapsed = (Date.now() - at) / 1000;
                const lq = getAllQuests().find(q => q.id === _activeQuestId);
                const tgt = lq ? (getQuestTask(lq)?.target ?? 1) : 1;

                const displayElapsed = Math.min(elapsed, 58);
                setInterpolatedProgress(Math.min(value + displayElapsed, tgt));

                if (elapsed >= 75) setSyncState("waiting");
            };

            tick();
            const ticker = setInterval(tick, 1000);
            return () => clearInterval(ticker);
        }, [syncState, running, _activeQuestId]);

        // Hook execution must ALWAYS finish before an early return
        if (settings.store.barHidden) return null;

        let liveQuest = getAllQuests().find(q => q.id === quest?.id) ?? quest;

        if (_barState.activeQuestName) {
            const runningQuest = getAllQuests().find(q =>
                (q?.config?.messages?.questName ?? q?.id) === _barState.activeQuestName
            );
            if (runningQuest) liveQuest = runningQuest;
        } else {
            const claimableQuest = getAllQuests().find(q => isQuestClaimable(q));
            if (claimableQuest) liveQuest = claimableQuest;
        }

        const taskInfo = getQuestTask(liveQuest);
        const taskKey = taskInfo?.key;

        const rawProgress = taskKey ? (liveQuest?.userStatus?.progress?.[taskKey]?.value ?? 0) : 0;
        // Only show interpolated progress while actively counting — show raw
        // value while waiting for first/next heartbeat so we never display a
        // stale or drifted estimate
        const current = (syncState === "counting" && interpolatedProgress !== null)
            ? interpolatedProgress
            : rawProgress;
        const total = taskInfo?.target ?? 1;

        const claimable = isQuestClaimable(liveQuest);
        const isComplete = isQuestComplete(liveQuest) || claimable;
        const pct = isComplete ? 1 : Math.min(1, total > 0 ? current / total : 0);

        const circumference = 122.52;

        let currentDashoffset = isComplete ? 0 : circumference * (1 - pct);
        let currentHue = isComplete ? 108 : 0;

        let filterTransition = "filter 0.5s ease";
        let circleTransition = "stroke-dashoffset 0.4s ease-in";

        if (claimState === "claiming") {
            currentDashoffset = circumference;
            currentHue = 0;
            circleTransition = "stroke-dashoffset 0.8s ease-in";
            filterTransition = "filter 0.8s ease";
        } else if (claimState === "reverting") {
            currentDashoffset = 0;
            currentHue = 108;
            circleTransition = "stroke-dashoffset 0.4s ease-in";
            filterTransition = "filter 0.25s ease";
        }

        const skippedIds = getSkippedQuests();
        const gameQuestCount = getAllQuests().filter(q =>
            getQuestType(q) === QuestType.GAME &&
            !isQuestExpired(q) &&
            !q?.userStatus?.completedAt &&
            !skippedIds.includes(q.id)
        ).length;

        const subtitle = _barState.activeQuestName
            ?? `${gameQuestCount} game quest${gameQuestCount !== 1 ? "s" : ""} available`;

        async function handleAutoComplete() {
            updateBar({ error: null });
            try {
                await fetch(`${getServer()}/start`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ userId: getCurrentUserId() })
                });
            } catch { }
            await fetchAndProcess();
        }

        async function handleClaim() {
            setClaimState("claiming");

            let resultSuccess = false;
            let resultAlreadyClaimed = false;
            let resultError: any = null;

            const claimPromise = (async () => {
                try {
                    const res = await postClaimReward(liveQuest);
                    dispatchClaimSuccess(liveQuest.id, res?.body?.claimed_at, res?.body?.entitlements);
                    resultSuccess = true;
                } catch (e: any) {
                    if (isAlreadyClaimedError(e)) {
                        // A previous attempt (or the quest page) already claimed
                        // this reward; sync the store and treat it as done.
                        dispatchClaimSuccess(liveQuest.id, null, undefined);
                        resultSuccess = true;
                        resultAlreadyClaimed = true;
                        return;
                    }

                    if (isCaptchaClaimError(e)) {
                        resultError = e;
                        return;
                    }

                    if (e?.status === 404 || (e?.status === 400 && !e?.body?.captcha_key)) {
                        try {
                            // Discord fetches reward codes with GET, no body
                            await RestAPI.get({
                                url: `/quests/${liveQuest.id}/reward-code`
                            });
                            resultSuccess = true;
                        } catch (e2: any) {
                            resultError = e2;
                        }
                    } else {
                        resultError = e;
                    }
                }
            })();

            // The promise stays pending while Discord's own hCaptcha popup is
            // open; it only settles after the popup flow finishes (solved
            // claims are retried internally by Discord's HTTP layer).
            await Promise.all([claimPromise.catch(() => { }), sleep(800)]);

            if (resultSuccess) {
                showToastSafe({
                    message: resultAlreadyClaimed ? "Reward was already claimed - all synced!" : "Reward claimed!",
                    type: ToastType.SUCCESS,
                    id: toastGenId(),
                    options: { duration: 3000 }
                });
                setClaimState("idle");
            } else {
                if (resultError) {
                    console.error("[Adventurer] Failed to claim reward:", resultError);
                    if (isCaptchaClaimError(resultError)) {
                        showToastSafe({
                            message: "Discord required a captcha for this claim. Solve (or don't close) the popup, then press Claim Reward again.",
                            type: ToastType.FAILURE,
                            id: toastGenId(),
                            options: { duration: 6000 }
                        });
                    } else {
                        const serverMsg = resultError?.body?.message;
                        const serverCode = resultError?.body?.code;
                        showToastSafe({
                            message: serverMsg
                                ? `Discord rejected the claim (code ${serverCode ?? "?"}): ${serverMsg}`
                                : "Failed to claim reward — check console",
                            type: ToastType.FAILURE,
                            id: toastGenId(),
                            options: { duration: 5000 }
                        });
                    }
                }
                setClaimState("reverting");
                setTimeout(() => setClaimState("idle"), 400);
            }
        }

        return (
            <div style={{ display: "flex", flexDirection: "column" }}>
                {_barState.error && (
                    <div style={{
                        position: "relative",
                        zIndex: 0,
                        background: "var(--status-danger)",
                        color: "#fff",
                        fontSize: "11px",
                        fontWeight: 600,
                        padding: "4px 8px",
                        textAlign: "center",
                        borderTopLeftRadius: "8px",
                        borderTopRightRadius: "8px",
                        marginBottom: "-6px",
                    }}>
                        {_barState.error}
                    </div>
                )}
                <div style={{
                    display: "flex",
                    flexDirection: "column",
                    padding: "10px 12px",
                    gap: "10px",
                    minHeight: "100px",
                    justifyContent: "center",
                    boxSizing: "border-box",
                    position: "relative",
                    zIndex: 1,
                    background: "var(--background-secondary)",
                }}>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                            <div style={{ position: "relative", width: 36, height: 36, flexShrink: 0 }}>
                                <svg viewBox="0 0 42 42" style={{
                                    width: "100%", height: "100%",
                                    transform: "rotate(-90deg)",
                                    transition: filterTransition,
                                    filter: `hue-rotate(${currentHue}deg)`
                                }}>
                                    <circle strokeWidth="3" fill="transparent" r="19.5" cx="21" cy="21"
                                        stroke="var(--background-mod-strong)" />
                                    <circle strokeWidth="3" fill="transparent" r="19.5" cx="21" cy="21"
                                        stroke={isComplete ? "#23a55a" : "rgba(98, 196, 101, 1)"}
                                        strokeDasharray="122.52 122.52"
                                        strokeDashoffset={currentDashoffset}
                                        strokeLinecap="round"
                                        style={{ transition: circleTransition }}
                                    />
                                </svg>
                                <img
                                    src={LOGO_URL}
                                    style={{
                                        position: "absolute",
                                        top: "50%", left: "50%",
                                        transform: "translate(-50%, -50%)",
                                        width: 20, height: 20,
                                        borderRadius: "50%",
                                        objectFit: "cover",
                                        pointerEvents: "none",
                                        transition: filterTransition,
                                        filter: `hue-rotate(${currentHue}deg)`
                                    }}
                                />
                            </div>

                            <div style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                                <span style={{
                                    fontSize: "14px", fontWeight: 600,
                                    color: "var(--text-strong, #f2f3f5)",
                                    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                                }}>
                                    {claimable ? "Quest Complete!" : "Adventurer"}
                                </span>
                                <a
                                    href="/quest-home"
                                    data-adventurer-anchor="true"
                                    onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        openQuestHome();
                                    }}
                                    style={{
                                        display: "block",
                                        fontSize: "12px",
                                        fontWeight: claimable ? 600 : "normal",
                                        color: "var(--text-subtle, #dbdee1)",
                                        overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                                        cursor: "pointer",
                                        textDecoration: subtitleHovered ? "underline" : "none"
                                    }}
                                    onMouseEnter={() => setSubtitleHovered(true)}
                                    onMouseLeave={() => setSubtitleHovered(false)}
                                >
                                    {claimable ? "Reward ready to collect" : subtitle}
                                </a>
                            </div>
                        </div>

                        <div style={{ display: "flex", alignItems: "center", gap: "12px", paddingRight: "4px" }}>
                            {!isComplete && total > 0 && (
                                <span style={{ fontSize: "14px", fontWeight: 600, color: "var(--text-subtle)" }}>
                                    {Math.floor(pct * 100)}%
                                </span>
                            )}
                            <ThreeDotMenu open={menuOpen} setOpen={setMenuOpen} />
                        </div>
                    </div>

                    {claimable
                        ? <ClaimRewardButton onClick={handleClaim} claimState={claimState} />
                        : <AutoCompleteButton onClick={handleAutoComplete} disabled={running} />
                    }
                </div>
            </div>
        );
    },

    settingsAboutComponent() {
        return (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <Button onClick={fetchAndProcess}>
                    Fetch & Run Quests
                </Button>
            </div>
        );
    },

    start() {
        console.log("[Adventurer] Plugin start() called!");

        queue.length = 0;
        seen.clear();
        running = false;
        _lastHeartbeatQuestIds = "";
        _heartbeatFailureCount = 0;
        _heartbeatBackoffMs = HEARTBEAT_BASE_INTERVAL;
        updateBar({ forceKillVisible: false });

        initKnownQuests();

        normalizeAllQuests();
        try { findStoreLazy("QuestStore")?.emitChange?.(); } catch (e) { }

        FluxDispatcher.subscribe("QUESTS_FETCH_CURRENT_QUESTS_SUCCESS", onQuestsFetched);
        FluxDispatcher.subscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", processQuests);
        FluxDispatcher.subscribe("QUESTS_ENROLL_SUCCESS", onQuestsFetched);
        FluxDispatcher.subscribe("COLLECTIBLES_SHOP_HOME_FETCH_SUCCESS", ensureNitro1DayInShop);
        FluxDispatcher.subscribe("COLLECTIBLES_CATEGORIES_FETCH_SUCCESS", ensureNitro1DayInShop);
        ensureNitro1DayInShop();

        if (settings.store.enableVideoTabOut) {
            startVideoObserver();
            tryPatchNow();
        }

        startGameOverlay();
        QUEST_SYNC_EVENTS.forEach(type => FluxDispatcher.subscribe(type, scheduleQuestSync));
        QuestStore?.addChangeListener?.(scheduleQuestSync);

        startUIObserver();
        installForwardModalDOMObserver();

        window.addEventListener("message", handleExperienceToggle);

        _pipChangeListener = () => {
            const isPip = PictureInPictureStore?.isOpen ? PictureInPictureStore.isOpen() : false;
            broadcastPipState(isPip);
        };
        PictureInPictureStore?.addChangeListener?.(_pipChangeListener);

        scheduleNextHeartbeat(0);
    },

    stop() {
        if (_pipChangeListener) {
            PictureInPictureStore?.removeChangeListener?.(_pipChangeListener);
            _pipChangeListener = null;
        }
        QuestStore?.removeChangeListener?.(scheduleQuestSync);
        FluxDispatcher.unsubscribe("QUESTS_FETCH_CURRENT_QUESTS_SUCCESS", onQuestsFetched);
        FluxDispatcher.unsubscribe("QUESTS_SEND_HEARTBEAT_SUCCESS", processQuests);
        FluxDispatcher.unsubscribe("QUESTS_ENROLL_SUCCESS", onQuestsFetched);
        FluxDispatcher.unsubscribe("COLLECTIBLES_SHOP_HOME_FETCH_SUCCESS", ensureNitro1DayInShop);
        FluxDispatcher.unsubscribe("COLLECTIBLES_CATEGORIES_FETCH_SUCCESS", ensureNitro1DayInShop);
        QUEST_SYNC_EVENTS.forEach(type => FluxDispatcher.unsubscribe(type, scheduleQuestSync));
        if (_questSyncTimer) {
            clearTimeout(_questSyncTimer);
            _questSyncTimer = null;
        }

        if (_heartbeatTimeoutHandle) {
            clearTimeout(_heartbeatTimeoutHandle);
            _heartbeatTimeoutHandle = null;
        }

        if (_debugGameQuestId || _activeDebugGame) stopGameDebug();
        removeGamesInterceptor();
        if (!_debugGameQuestId && _serverOnline) {
            requestServer("/stop", {
                method: "POST",
                body: { userId: getCurrentUserId(), pauseAutoComplete: true }
            }).catch(() => { });
        }

        stopVideoObserver();
        unpatchQuestVideo();
        uninstallFocusSpoof();
        cancelMarathonCountdown();
        _marathonWatchedQuestId = null;
        _marathonPendingQuestId = null;
        _marathonWasCompletedOnOpen = false;
        _marathonCompletedAdvancedIds.clear();
        stopGameOverlay();
        stopUIObserver();
        removeForwardModalDOMObserver();
        window.removeEventListener("message", handleExperienceToggle);

        queue.length = 0;
        seen.clear();
        running = false;
        _lastHeartbeatQuestIds = "";
        _heartbeatFailureCount = 0;
        _questIdsInitialized = false;
        _knownQuestIds.clear();
        _completedQuestIds = null;
        _questAppIdsSig = "";
        updateBar({ forceKillVisible: false });
    }
});

export { RecipeAccessory, renderRecipeAccessory };