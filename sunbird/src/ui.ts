import {
  formatTimeMmSs,
  getDesktopTaskKey,
  getQuestName,
  getQuestOrbQuantity,
  getTaskProgress,
  getTaskTarget,
  getVideoTaskKey,
  isQuestClaimable,
  isQuestCompleted,
  isQuestEnrolled,
  isQuestExpired,
} from "./convert.ts";
import type { ExperiencesBridge } from "./experiences.ts";
import type { QuestEngine } from "./quests.ts";
import type { RecipeController } from "./recipes.ts";
import type { CompanionClient } from "./server.ts";
import type { AdventurerSettings, BarState, LogEntry, PhoenixQuest } from "./types.ts";
import type { VideoEngine } from "./video.ts";

export interface UiControllerDeps {
  getSettings: () => AdventurerSettings;
  setTrackingMode: (mode: "server" | "debug") => void;
  getUserId: () => string;
  isAlive: () => boolean;
  server: CompanionClient;
  questEngine: QuestEngine;
  videoEngine: VideoEngine;
  experiences: ExperiencesBridge;
  recipes: RecipeController;
  getSkippedIds: () => string[];
  setSkippedIds: (ids: string[]) => void;
  getLogs: () => LogEntry[];
  log: (msg: string) => void;
}

export class UiController {
  private readonly deps: UiControllerDeps;
  private panelHandle: Phoenix.UserPanelHandle | null = null;
  private headerBtnHandle: Phoenix.ButtonRemover | null = null;
  private shortcutRemover: (() => void) | null = null;
  private questBarHideRemover: (() => void) | null = null;
  private panelHidden = false;
  private barState: BarState = {
    activeQuestId: null,
    activeQuestName: null,
    subtitle: null,
    progress: 0,
    target: 0,
    syncState: "idle",
    heartbeatValue: 0,
    heartbeatAt: 0,
    error: null,
    standDown: false,
  };

  constructor(deps: UiControllerDeps) {
    this.deps = deps;
    try {
      this.panelHidden = Boolean(phoenix.storage.get<boolean>("barHidden"));
    } catch {
      this.panelHidden = false;
    }
  }

  public getBarState(): BarState {
    return this.barState;
  }

  public updateBarState(patch: Partial<BarState>): void {
    Object.assign(this.barState, patch);
    this.renderPanel();
  }

  public register(): void {
    if (typeof phoenix.ui?.addUserPanel === "function") {
      try {
        this.panelHandle = phoenix.ui.addUserPanel({
          title: "Adventurer",
          subtitle: "Initializing...",
          buttons: [],
        });
      } catch (err) {
        this.deps.log(`addUserPanel unavailable: ${String(err)}`);
      }
    }

    if (typeof phoenix.ui?.addHeaderButton === "function") {
      try {
        this.headerBtnHandle = phoenix.ui.addHeaderButton({
          icon: "res://ic_mana_trophy",
          label: "Adventurer",
          onPress: () => {
            void this.openMainMenu();
          },
        });
      } catch (err) {
        this.deps.log(`addHeaderButton unavailable: ${String(err)}`);
      }
    }

    if (typeof phoenix.ui?.addShortcut === "function") {
      try {
        this.shortcutRemover = phoenix.ui.addShortcut({
          key: "A",
          ctrl: true,
          alt: true,
          run: () => {
            void this.openMainMenu();
          },
        });
      } catch (err) {
        this.deps.log(`addShortcut unavailable: ${String(err)}`);
      }
    }

    this.syncQuestBarHiding();
    this.renderPanel();
  }

  public dispose(): void {
    try {
      this.panelHandle?.();
    } catch {
      // Ignore
    }
    try {
      this.headerBtnHandle?.();
    } catch {
      // Ignore
    }
    try {
      this.shortcutRemover?.();
    } catch {
      // Ignore
    }
    try {
      this.questBarHideRemover?.();
    } catch {
      // Ignore
    }
    this.panelHandle = null;
    this.headerBtnHandle = null;
    this.shortcutRemover = null;
    this.questBarHideRemover = null;
  }

  private syncQuestBarHiding(): void {
    if (this.panelHidden) {
      if (this.questBarHideRemover) {
        try {
          this.questBarHideRemover();
        } catch {
          // Ignore
        }
        this.questBarHideRemover = null;
      }
      return;
    }

    if (!this.questBarHideRemover && typeof phoenix.ui?.hide === "function") {
      try {
        this.questBarHideRemover = phoenix.ui.hide("quest_bar");
      } catch {
        this.questBarHideRemover = null;
      }
    }
  }

  private computeDisplayProgress(): number {
    if (this.barState.syncState === "counting" && this.barState.heartbeatAt > 0 && this.barState.target > 0) {
      const elapsedSec = Math.max(0, (Date.now() - this.barState.heartbeatAt) / 1000);
      return Math.min(this.barState.target, Math.floor(this.barState.heartbeatValue + elapsedSec));
    }
    return Math.max(0, Math.floor(this.barState.progress));
  }

  public renderPanel(): void {
    if (!this.panelHandle) return;
    if (this.panelHidden) {
      try {
        this.panelHandle.update(null);
      } catch {
        // Ignore
      }
      return;
    }

    const quests = this.deps.questEngine.getLatestQuests();
    const claimableCount = quests.filter((q) => isQuestClaimable(q)).length;
    const settings = this.deps.getSettings();
    const modeLabel = settings.gameTrackingMode === "server" ? "Safe" : "Risky";

    let title = "Adventurer";
    let subtitle = `${modeLabel} mode`;
    let progress: Phoenix.UserPanel["progress"] | undefined;

    if (this.barState.standDown) {
      title = "Adventurer (Stand-down)";
      subtitle = "Vencord is active on this account";
    } else if (this.barState.activeQuestName) {
      title = this.barState.activeQuestName.slice(0, 42);
      if (this.barState.target > 0) {
        const cur = this.computeDisplayProgress();
        const pct = Math.min(1, Math.max(0, cur / this.barState.target));
        const pctText = Math.round(pct * 100);
        subtitle = `${this.barState.subtitle || modeLabel} (${pctText}%)`;
        progress = {
          value: pct,
          start: formatTimeMmSs(cur),
          end: formatTimeMmSs(this.barState.target),
        };
      } else {
        subtitle = this.barState.subtitle || `${modeLabel} mode`;
      }
    } else if (this.barState.error) {
      subtitle = this.barState.error.slice(0, 48);
    } else if (claimableCount > 0) {
      subtitle = `${claimableCount} reward(s) ready to claim`;
    } else if (this.deps.server.online) {
      const eligibleCount = this.deps.questEngine.getEligibleGameQuests(quests).length;
      subtitle = eligibleCount > 0 ? `${eligibleCount} game quest(s) queued` : `Idle (${modeLabel})`;
    } else {
      subtitle = `Server offline (${modeLabel})`;
    }

    const buttons: Phoenix.UserPanelButton[] = [];
    if (claimableCount > 0) {
      buttons.push({
        label: `Claim (${claimableCount})`,
        active: true,
        onPress: () => {
          void this.deps.questEngine.claimAllReady();
        },
      });
    }

    if (this.deps.questEngine.isRunning() || this.deps.videoEngine.isRunning()) {
      buttons.push({
        label: "Stop",
        onPress: () => {
          this.deps.videoEngine.stop();
          void this.deps.questEngine.stopCurrent(true);
        },
      });
    } else {
      buttons.push({
        label: "Start",
        active: this.deps.server.autoCompleteEnabled === true,
        onPress: () => {
          void this.startAutoComplete();
        },
      });
    }

    if (this.barState.activeQuestId) {
      const activeId = this.barState.activeQuestId;
      buttons.push({
        label: "Skip",
        onPress: () => {
          void this.skipQuestById(activeId);
        },
      });
    }

    buttons.push({
      label: "Menu",
      onPress: () => {
        void this.openMainMenu();
      },
    });

    try {
      this.panelHandle.update({
        title,
        subtitle,
        ...(progress ? { progress } : {}),
        buttons,
      });
    } catch {
      // Ignore transient UI update errors
    }
  }

  private async startAutoComplete(): Promise<void> {
    if (this.deps.server.standDown) {
      phoenix.ui.toast("Standing down while Vencord is active");
      return;
    }
    if (this.deps.getSettings().gameTrackingMode === "server" && this.deps.server.online) {
      await this.deps.server.request("/start", {
        method: "POST",
        body: { userId: this.deps.getUserId() },
      });
    }
    this.deps.server.autoCompleteEnabled = true;
    await this.deps.questEngine.processQueue();
  }

  private async skipQuestById(questId: string): Promise<void> {
    const cur = new Set(this.deps.getSkippedIds());
    cur.add(questId);
    this.deps.setSkippedIds(Array.from(cur));
    if (this.deps.server.online) {
      await this.deps.server.skipQuest(questId, this.deps.getUserId());
    }
    phoenix.ui.toast("Quest skipped");
    this.renderPanel();
  }

  private async unskipQuestById(questId: string): Promise<void> {
    const next = this.deps.getSkippedIds().filter((id) => id !== questId);
    this.deps.setSkippedIds(next);
    if (this.deps.server.online) {
      await this.deps.server.unskipQuest(questId, this.deps.getUserId());
    }
    phoenix.ui.toast("Quest unskipped");
    this.renderPanel();
  }

  public async openMainMenu(): Promise<void> {
    const settings = this.deps.getSettings();
    const quests = await this.deps.questEngine.fetchQuests();
    const claimable = quests.filter((q) => isQuestClaimable(q)).length;
    const isRunning = this.deps.questEngine.isRunning() || this.deps.videoEngine.isRunning();
    const nextMode = settings.gameTrackingMode === "server" ? "Risky" : "Safe";

    const options: (string | { label: string; danger?: boolean })[] = [
      isRunning ? "Stop / Pause Quests" : "Start Auto Complete",
      `Switch Game Mode (to ${nextMode})`,
      claimable > 0 ? `Claim Ready Rewards (${claimable})` : "Claim Ready Rewards",
      "Manage Quests & Skip List",
      settings.videoRiskyAutoComplete
        ? (this.deps.videoEngine.isRunning() ? "Stop Risky Video Runner" : "Run Video Quests (Risky REST)")
        : "Video Quests (Status / Info)",
      "Experiences (WebView2 CDP) & Recipes",
      this.panelHidden ? "Show Adventurer Panel" : "Hide Adventurer Panel",
      "View Logs",
      "Close",
    ];

    const idx = await phoenix.ui.choose({
      title: `Adventurer (${settings.gameTrackingMode === "server" ? "Safe" : "Risky"})`,
      options,
    });

    if (idx === 0) {
      if (isRunning) {
        this.deps.videoEngine.stop();
        await this.deps.questEngine.stopCurrent(true);
        phoenix.ui.toast("Adventurer paused");
      } else {
        await this.startAutoComplete();
      }
    } else if (idx === 1) {
      const target = settings.gameTrackingMode === "server" ? "debug" : "server";
      await this.deps.questEngine.stopCurrent(false);
      this.deps.setTrackingMode(target);
      phoenix.ui.toast(`Switched to ${target === "server" ? "Safe" : "Risky"} mode`);
      this.renderPanel();
    } else if (idx === 2) {
      const n = await this.deps.questEngine.claimAllReady();
      phoenix.ui.toast(n > 0 ? `Claimed ${n} reward(s)` : "No claimable rewards found");
    } else if (idx === 3) {
      await this.openQuestManager(quests);
    } else if (idx === 4) {
      if (settings.videoRiskyAutoComplete) {
        await this.deps.videoEngine.runRiskyVideoQueue();
      } else {
        await phoenix.ui.choose({
          title: "Video Quests",
          message:
            "Route A (native player focus spoof) is active when 'Prevent video pause on tab-out' and 'Focus spoof' are enabled. To enable headless REST video completion and Marathon mode, turn on 'Risky REST video auto-complete' in Adventurer plugin settings.",
          options: ["OK"],
        });
      }
    } else if (idx === 5) {
      await this.openExperiencesMenu(quests);
    } else if (idx === 6) {
      this.panelHidden = !this.panelHidden;
      try {
        phoenix.storage.set("barHidden", this.panelHidden);
      } catch {
        // Ignore
      }
      this.syncQuestBarHiding();
      this.renderPanel();
    } else if (idx === 7) {
      this.openLogsPage();
    }
  }

  private async openQuestManager(quests: PhoenixQuest[]): Promise<void> {
    const active = quests.filter((q) => !isQuestCompleted(q) && !isQuestExpired(q));
    if (active.length === 0) {
      phoenix.ui.toast("No active quests available");
      return;
    }

    const skippedSet = new Set(this.deps.getSkippedIds());
    const shown = active.slice(0, 20);
    const options = shown.map((q) => {
      const name = getQuestName(q);
      const orbs = getQuestOrbQuantity(q);
      const enrolled = isQuestEnrolled(q);
      const dKey = getDesktopTaskKey(q);
      const vKey = getVideoTaskKey(q);
      const k = dKey || vKey;
      const progStr = k ? ` ${Math.floor(getTaskProgress(q, k))}/${getTaskTarget(q, k)}s` : "";
      const flags = [
        skippedSet.has(String(q.id)) ? "SKIPPED" : null,
        enrolled ? "Enrolled" : "Not Enrolled",
        orbs > 0 ? `${orbs} Orbs` : null,
      ]
        .filter(Boolean)
        .join(", ");
      return `${name}${progStr} [${flags}]`;
    });
    options.push("Back");

    const idx = await phoenix.ui.choose({
      title: `Quests (${active.length})`,
      options,
    });
    if (idx < 0 || idx >= shown.length) return;

    const picked = shown[idx];
    const qid = String(picked.id);
    const isSkipped = skippedSet.has(qid);
    const isEnrolled = isQuestEnrolled(picked);
    const isVideo = Boolean(getVideoTaskKey(picked));

    const actions: string[] = [];
    if (!isEnrolled) actions.push("Enroll in Quest");
    actions.push(isSkipped ? "Unskip Quest" : "Skip Quest");
    if (isEnrolled && isVideo && this.deps.getSettings().videoRiskyAutoComplete) {
      actions.push("Run Video Quest (Risky REST)");
    }
    actions.push("Back");

    const actIdx = await phoenix.ui.choose({
      title: getQuestName(picked),
      options: actions,
    });
    if (actIdx < 0) return;

    const chosenLabel = actions[actIdx];
    if (chosenLabel === "Enroll in Quest") {
      const ok = await this.deps.questEngine.enrollQuest(qid);
      phoenix.ui.toast(ok ? `Enrolled in ${getQuestName(picked)}` : "Enroll failed");
    } else if (chosenLabel === "Skip Quest") {
      await this.skipQuestById(qid);
    } else if (chosenLabel === "Unskip Quest") {
      await this.unskipQuestById(qid);
    } else if (chosenLabel === "Run Video Quest (Risky REST)") {
      await this.deps.videoEngine.runRiskyVideoQueue(picked);
    }
  }

  private async openExperiencesMenu(quests: PhoenixQuest[]): Promise<void> {
    const idx = await phoenix.ui.choose({
      title: "Experiences & Recipes",
      options: [
        "Check WebView2 CDP Status",
        "Re-push Experiences Scripts",
        "Manage Saved Recipes",
        "Back",
      ],
    });
    if (idx === 0) {
      const summary = await this.deps.experiences.getStatusSummary();
      phoenix.ui.openPage({
        title: "Experiences WebView2 CDP Status",
        sections: [
          { type: "code", title: "Status", text: summary, monospace: true, highlight: false },
          {
            type: "buttons",
            buttons: [
              {
                label: "Copy env var",
                onPress: () => {
                  const port = Number(this.deps.getSettings().experiencesCdpPort) || 9226;
                  phoenix.ui.copy(`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=${port}`);
                  phoenix.ui.toast("Copied environment variable");
                },
              },
            ],
          },
        ],
      });
    } else if (idx === 1) {
      await this.deps.experiences.pushLiveState(quests);
      phoenix.ui.toast("Pushed Experiences scripts & state");
    } else if (idx === 2) {
      await this.deps.recipes.openRecipesManager();
    }
  }

  private openLogsPage(): void {
    const entries = this.deps.getLogs();
    const text = entries.map((e) => `[${e.ts}] ${e.text}`).join("\n") || "(no log entries yet)";
    phoenix.ui.openPage({
      title: "Adventurer Logs",
      sections: [
        {
          type: "buttons",
          buttons: [
            {
              label: "Copy Logs",
              onPress: () => {
                phoenix.ui.copy(text);
                phoenix.ui.toast("Copied logs");
              },
            },
          ],
        },
        {
          type: "code",
          title: "Recent Activity",
          text,
          monospace: true,
          highlight: false,
        },
      ],
    });
  }
}
