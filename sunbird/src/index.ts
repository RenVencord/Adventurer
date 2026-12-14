import { buildAvatarUrl, getQuestName, getQuestOrbQuantity } from "./convert.ts";
import { ExperiencesBridge } from "./experiences.ts";
import { QuestEngine } from "./quests.ts";
import { RecipeController } from "./recipes.ts";
import { CompanionClient } from "./server.ts";
import { StatsCommandController } from "./stats.ts";
import type { AdventurerSettings, GameTrackingMode, LogEntry, MinimapPosition } from "./types.ts";
import { UiController } from "./ui.ts";
import { VideoEngine } from "./video.ts";

const PLUGIN_VERSION = "1.2.3";
const GEN_KEY = "runGeneration";
const SKIPPED_KEY = "skippedQuestIds";

(() => {
  // Bump generation counter so any stale async loop from a Reload All stops immediately.
  let myGen = 1;
  try {
    const prev = Number(phoenix.storage.get(GEN_KEY)) || 0;
    myGen = prev + 1;
    phoenix.storage.set(GEN_KEY, myGen);
  } catch {
    myGen = 1;
  }

  let unloaded = false;
  const isAlive = (): boolean => {
    if (unloaded) return false;
    try {
      const cur = Number(phoenix.storage.get(GEN_KEY));
      if (Number.isFinite(cur) && cur > 0 && cur !== myGen) return false;
    } catch {
      // Ignore storage read error
    }
    return true;
  };

  const logs: LogEntry[] = [];
  const addLog = (text: string): void => {
    const now = new Date();
    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    const ts = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    logs.push({ ts, text });
    if (logs.length > 200) logs.shift();
    phoenix.log.info(`[Adventurer] ${text}`);
  };

  const loadSkippedIds = (): string[] => {
    try {
      const raw = phoenix.storage.get<string[]>(SKIPPED_KEY);
      return Array.isArray(raw) ? raw.map(String) : [];
    } catch {
      return [];
    }
  };
  let skippedIds = loadSkippedIds();
  const getSkippedIds = () => skippedIds;
  const setSkippedIds = (ids: string[]) => {
    skippedIds = Array.from(new Set(ids.map(String)));
    try {
      phoenix.storage.set(SKIPPED_KEY, skippedIds);
    } catch {
      // Ignore
    }
  };

  let cachedUserId = "unknown";
  let cachedUsername = "Unknown User";
  let cachedAvatar: string | null = null;
  const refreshIdentity = async (): Promise<void> => {
    try {
      const me = await phoenix.discord.me();
      if (me?.id) {
        cachedUserId = String(me.id);
        cachedUsername = me.username || me.global_name || "Unknown User";
        cachedAvatar = buildAvatarUrl(me);
      }
    } catch {
      // Client cache may not be synced yet on startup
    }
  };

  // Lazy forward refs for setting onChange callbacks
  let uiController: UiController | null = null;
  let questEngine: QuestEngine | null = null;
  let experiencesBridge: ExperiencesBridge | null = null;

  const settings = phoenix.settings.define({
    openMenuBtn: {
      type: "button",
      title: "Adventurer Control Menu",
      description: "Open the quick-action menu (quests, video runner, experiences, logs)",
      onPress: () => {
        void uiController?.openMainMenu();
      },
    },
    claimNowBtn: {
      type: "button",
      title: "Claim Ready Quest Rewards",
      description: "Attempt to claim all completed quests now",
      onPress: () => {
        void questEngine?.claimAllReady();
      },
    },
    autoClaimRewards: {
      type: "switch",
      title: "Auto-claim quest rewards",
      description: "Automatically attempt to claim quest rewards upon completion",
      default: true,
    },
    enableGameTracking: {
      type: "switch",
      title: "Auto-complete game quests",
      description: "Automatically track and complete enrolled desktop game quests",
      default: true,
    },
    gameTrackingMode: {
      type: "select",
      title: "Game tracking mode",
      description: "Safe launches the companion stub; Risky spoofs via update_processes (or REST heartbeat)",
      options: [
        { value: "server", label: "Safe - local companion stub (recommended)" },
        { value: "debug", label: "Risky - process spoof / REST heartbeat" },
      ],
      default: "server",
      onChange: () => {
        void questEngine?.stopCurrent(false).then(() => questEngine?.processQueue());
      },
    },
    questStartDelayMin: {
      type: "number",
      title: "Risky mode min delay (s)",
      description: "Minimum delay in seconds before starting a game quest in Risky mode",
      default: 15,
    },
    questStartDelayMax: {
      type: "number",
      title: "Risky mode max delay (s)",
      description: "Maximum delay in seconds before starting a game quest in Risky mode",
      default: 180,
    },
    serverPort: {
      type: "number",
      title: "Companion server port",
      description: "Local Adventurer Python server port (default 5000)",
      default: 5000,
    },
    enableVideoTabOut: {
      type: "switch",
      title: "Prevent video pause on tab-out (Route A)",
      description: "Keep Discord Phoenix focused/visible while an enrolled video quest is active",
      default: true,
    },
    enableFocusSpoof: {
      type: "switch",
      title: "Focus spoof during video quests (Route A)",
      description: "Re-assert window focus and visibility to prevent video pause on blur",
      default: true,
    },
    videoRiskyAutoComplete: {
      type: "switch",
      title: "Risky REST video auto-complete (Route B)",
      description: "Send paced REST /video-progress requests directly without playing the video (off by default)",
      default: false,
    },
    videoMarathonMode: {
      type: "switch",
      title: "Video marathon mode (Route B)",
      description: "Automatically continue to the next orb video quest when Risky REST video mode completes one",
      default: false,
    },
    idlePoke: {
      type: "switch",
      title: "Reset idle timer on quest start",
      description: "Calls set_idle(false) when starting a quest so your status does not go idle",
      default: true,
    },
    experiencesHack: {
      type: "switch",
      title: "Experiences ESP overlay",
      description: "Highlight interactable objects in PlayCanvas quest activities (requires WebView2 CDP)",
      default: true,
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesPrimaryColor: {
      type: "text",
      title: "Experiences primary color (hex)",
      description: "Color for objective interactables",
      default: "#00ff00",
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesSecondaryColor: {
      type: "text",
      title: "Experiences secondary color (hex)",
      description: "Color for other interactables",
      default: "#ff00ff",
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesHoverColor: {
      type: "text",
      title: "Experiences hover color (hex)",
      description: "Color for hovered interactables",
      default: "#ffff00",
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesMinimap: {
      type: "switch",
      title: "Experiences POI minimap",
      description: "Show a top-down POI minimap inside camera-POI activities",
      default: true,
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesMinimapSize: {
      type: "number",
      title: "Experiences minimap size (px)",
      description: "Minimap square size in pixels (120 to 640)",
      default: 220,
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesMinimapPosition: {
      type: "select",
      title: "Experiences minimap corner",
      options: [
        { value: "tl", label: "Top Left" },
        { value: "tr", label: "Top Right" },
        { value: "bl", label: "Bottom Left" },
        { value: "br", label: "Bottom Right" },
      ],
      default: "tr",
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesVolumeControl: {
      type: "switch",
      title: "Experiences volume control",
      description: "Scale HTML media and PlayCanvas sound manager volume in activities",
      default: true,
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesVolume: {
      type: "number",
      title: "Experiences volume (%)",
      description: "Activity master volume (0 to 100)",
      default: 100,
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesMuted: {
      type: "switch",
      title: "Mute experiences",
      description: "Mute audio inside quest activities",
      default: false,
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesAutoComplete: {
      type: "switch",
      title: "Experiences auto-complete",
      description: "Run bundled, saved, or guessed completion recipes in PlayCanvas quest activities",
      default: true,
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    experiencesCdpPort: {
      type: "number",
      title: "WebView2 CDP port",
      description: "Remote debugging port from WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS (default 9226)",
      default: 9226,
      onChange: () => {
        void experiencesBridge?.pushLiveState(questEngine?.getLatestQuests() || []);
      },
    },
    notifyNewQuests: {
      type: "switch",
      title: "Notify on new quests",
      description: "Show a notification when new quests appear",
      default: true,
    },
    notifyOrbsOnly: {
      type: "switch",
      title: "Only notify for Orb quests",
      description: "Ignore new quests without Orb rewards",
      default: true,
    },
    notifyMinOrbs: {
      type: "number",
      title: "Minimum Orbs for notification",
      description: "Minimum orb reward required to trigger a notification",
      default: 0,
    },
    notifyVideoQuests: {
      type: "switch",
      title: "Include video quests in notifications",
      description: "Show notifications for new video quests",
      default: true,
    },
  });

  const getSettings = (): AdventurerSettings => ({
    autoClaimRewards: Boolean(settings.autoClaimRewards),
    enableVideoTabOut: Boolean(settings.enableVideoTabOut),
    enableFocusSpoof: Boolean(settings.enableFocusSpoof),
    videoRiskyAutoComplete: Boolean(settings.videoRiskyAutoComplete),
    videoMarathonMode: Boolean(settings.videoMarathonMode),
    idlePoke: Boolean(settings.idlePoke),
    enableGameTracking: Boolean(settings.enableGameTracking),
    gameTrackingMode: (settings.gameTrackingMode as GameTrackingMode) || "server",
    questStartDelayMin: Number(settings.questStartDelayMin) || 15,
    questStartDelayMax: Number(settings.questStartDelayMax) || 180,
    serverPort: Number(settings.serverPort) || 5000,
    experiencesHack: Boolean(settings.experiencesHack),
    experiencesPrimaryColor: String(settings.experiencesPrimaryColor || "#00ff00"),
    experiencesSecondaryColor: String(settings.experiencesSecondaryColor || "#ff00ff"),
    experiencesHoverColor: String(settings.experiencesHoverColor || "#ffff00"),
    experiencesMinimap: Boolean(settings.experiencesMinimap),
    experiencesMinimapSize: Number(settings.experiencesMinimapSize) || 220,
    experiencesMinimapPosition: (settings.experiencesMinimapPosition as MinimapPosition) || "tr",
    experiencesVolumeControl: Boolean(settings.experiencesVolumeControl),
    experiencesVolume: Number(settings.experiencesVolume) ?? 100,
    experiencesMuted: Boolean(settings.experiencesMuted),
    experiencesAutoComplete: Boolean(settings.experiencesAutoComplete),
    experiencesCdpPort: Number(settings.experiencesCdpPort) || 9226,
    notifyNewQuests: Boolean(settings.notifyNewQuests),
    notifyOrbsOnly: Boolean(settings.notifyOrbsOnly),
    notifyMinOrbs: Number(settings.notifyMinOrbs) || 0,
    notifyVideoQuests: Boolean(settings.notifyVideoQuests),
  });

  const server = new CompanionClient(getSettings, addLog);

  questEngine = new QuestEngine({
    getSettings,
    getUserId: () => cachedUserId,
    isAlive,
    server,
    log: addLog,
    onBarUpdate: (patch) => uiController?.updateBarState(patch),
    getSkippedIds,
    setSkippedIds,
    onNotifyNewQuest: (quest) => {
      const name = getQuestName(quest);
      const orbs = getQuestOrbQuantity(quest);
      const body = orbs > 0 ? `${name} (${orbs} Orbs)` : name;
      phoenix.ui.notify({
        title: "New Discord Quest",
        body,
        durationMs: 7000,
      });
    },
  });

  const videoEngine = new VideoEngine({
    getSettings,
    isAlive,
    questEngine,
    isStandingDown: () => server.standDown,
    getSkippedIds,
    log: addLog,
    onBarUpdate: (patch) => uiController?.updateBarState(patch),
  });

  experiencesBridge = new ExperiencesBridge(getSettings, server, addLog);
  const recipesController = new RecipeController(server, experiencesBridge, addLog);
  const statsController = new StatsCommandController(server, () => cachedUserId, addLog);

  uiController = new UiController({
    getSettings,
    setTrackingMode: (mode) => {
      settings.gameTrackingMode = mode;
    },
    getUserId: () => cachedUserId,
    isAlive,
    server,
    questEngine,
    videoEngine,
    experiences: experiencesBridge,
    recipes: recipesController,
    getSkippedIds,
    setSkippedIds,
    getLogs: () => logs,
    log: addLog,
  });

  uiController.register();
  recipesController.register();
  statsController.register();

  phoenix.onUnload(() => {
    unloaded = true;
    videoEngine.stop();
    void questEngine?.stopCurrent(false);
    void server.clearExperiencesScript();
    uiController?.dispose();
    recipesController.dispose();
    statsController.dispose();
    addLog("Plugin unloaded");
  });

  // Main heartbeat + quest sync loop
  const heartbeatLoop = async (): Promise<void> => {
    await phoenix.sleep(1000);
    while (isAlive()) {
      await refreshIdentity();
      const quests = (await questEngine?.fetchQuests()) || [];
      const hb = await server.sendHeartbeat({
        quests,
        userId: cachedUserId,
        username: cachedUsername,
        avatar: cachedAvatar,
        skippedQuests: getSkippedIds(),
        assistedQuestIds: questEngine?.getAssistedQuestIds() || [],
        pluginVersion: PLUGIN_VERSION,
      });

      if (hb.online) {
        uiController?.updateBarState({ error: null });
        questEngine?.handleHeartbeatControl(hb);
        await experiencesBridge?.syncScript(quests);
      } else {
        uiController?.updateBarState({ error: hb.error, standDown: false });
        // In Risky mode, quest automation can still run even if companion server is offline
        if (getSettings().gameTrackingMode === "debug" && getSettings().enableGameTracking) {
          void questEngine?.processQueue();
        }
      }

      void videoEngine.runFocusSpoofTick(quests);
      uiController?.renderPanel();
      await phoenix.sleep(server.backoffMs);
    }
  };

  // Experiences event poll loop (saves recorded recipes via companion server)
  const experiencesEventLoop = async (): Promise<void> => {
    await phoenix.sleep(2000);
    while (isAlive()) {
      if (server.online && !server.standDown) {
        await experiencesBridge?.pollEvents();
      }
      await phoenix.sleep(2000);
    }
  };

  // 1-second UI progress interpolation loop while a quest is actively counting
  const uiTickLoop = async (): Promise<void> => {
    while (isAlive()) {
      const st = uiController?.getBarState();
      if (st && st.syncState === "counting") {
        uiController?.renderPanel();
      }
      await phoenix.sleep(1000);
    }
  };

  addLog(`Adventurer v${PLUGIN_VERSION} initialized on ${phoenix.platform}`);
  void heartbeatLoop();
  void experiencesEventLoop();
  void uiTickLoop();
})();
