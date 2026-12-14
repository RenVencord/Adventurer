import {
  getQuestName,
  getQuestOrbQuantity,
  getTaskProgress,
  getTaskTarget,
  getVideoTaskKey,
  isQuestCompleted,
  isQuestEnrolled,
  isQuestExpired,
} from "./convert.ts";
import type { QuestEngine } from "./quests.ts";
import type { AdventurerSettings, BarState, PhoenixQuest } from "./types.ts";

const VIDEO_LEEWAY_SEC = 10;

export interface VideoEngineDeps {
  getSettings: () => AdventurerSettings;
  isAlive: () => boolean;
  questEngine: QuestEngine;
  isStandingDown: () => boolean;
  getSkippedIds: () => string[];
  log: (msg: string) => void;
  onBarUpdate: (patch: Partial<BarState>) => void;
}

export class VideoEngine {
  private readonly deps: VideoEngineDeps;
  private runningRestVideo = false;
  private stopVideoFlag = false;
  private focusSpoofLoopActive = false;

  constructor(deps: VideoEngineDeps) {
    this.deps = deps;
  }

  public isRunning(): boolean {
    return this.runningRestVideo;
  }

  public stop(): void {
    this.stopVideoFlag = true;
  }

  /**
   * Route A: Native player focus spoof.
   * Re-asserts set_focused(true) and set_main_window_visible(true) every 2s while
   * enableVideoTabOut + enableFocusSpoof are enabled and an enrolled incomplete video quest exists.
   */
  public async runFocusSpoofTick(quests: PhoenixQuest[]): Promise<void> {
    const settings = this.deps.getSettings();
    if (!settings.enableVideoTabOut || !settings.enableFocusSpoof || this.deps.isStandingDown()) {
      this.focusSpoofLoopActive = false;
      return;
    }

    const hasActiveVideoQuest = quests.some((q) => {
      if (!q?.id || !isQuestEnrolled(q) || isQuestCompleted(q) || isQuestExpired(q)) return false;
      return Boolean(getVideoTaskKey(q));
    });

    if (!hasActiveVideoQuest) {
      this.focusSpoofLoopActive = false;
      return;
    }

    if (this.focusSpoofLoopActive) return;
    this.focusSpoofLoopActive = true;

    try {
      while (this.deps.isAlive()) {
        const cur = this.deps.getSettings();
        if (!cur.enableVideoTabOut || !cur.enableFocusSpoof || this.deps.isStandingDown()) {
          break;
        }
        const latest = this.deps.questEngine.getLatestQuests();
        const stillHasVideo = latest.some(
          (q) => q?.id && isQuestEnrolled(q) && !isQuestCompleted(q) && !isQuestExpired(q) && Boolean(getVideoTaskKey(q))
        );
        if (!stillHasVideo) break;

        try {
          await phoenix.discord.command("set_focused", { focused: true });
          await phoenix.discord.command("set_main_window_visible", { visible: true });
        } catch {
          // Non-fatal if command rejects
        }
        await phoenix.sleep(2000);
      }
    } finally {
      this.focusSpoofLoopActive = false;
    }
  }

  public getEligibleVideoQuests(quests: PhoenixQuest[], orbsOnly = false): PhoenixQuest[] {
    const skipped = new Set(this.deps.getSkippedIds());
    return quests.filter((q) => {
      if (!q?.id) return false;
      if (skipped.has(String(q.id))) return false;
      if (!isQuestEnrolled(q) || isQuestCompleted(q) || isQuestExpired(q)) return false;
      if (!getVideoTaskKey(q)) return false;
      if (orbsOnly && getQuestOrbQuantity(q) <= 0) return false;
      return true;
    });
  }

  /**
   * Route B (Risky): REST /quests/{id}/video-progress + optional Marathon Mode.
   * Only runs when videoRiskyAutoComplete is explicitly enabled by the user.
   */
  public async runRiskyVideoQueue(singleQuest?: PhoenixQuest): Promise<void> {
    const settings = this.deps.getSettings();
    if (!settings.videoRiskyAutoComplete) {
      phoenix.ui.toast("Enable 'Risky REST video auto-complete' in settings first");
      return;
    }
    if (this.deps.isStandingDown()) {
      phoenix.ui.toast("Standing down while Vencord is active");
      return;
    }
    if (this.runningRestVideo) {
      this.stopVideoFlag = true;
      phoenix.ui.toast("Stopping Risky video runner...");
      return;
    }

    this.runningRestVideo = true;
    this.stopVideoFlag = false;

    try {
      const quests = await this.deps.questEngine.fetchQuests();
      let queue: PhoenixQuest[];
      if (singleQuest) {
        queue = [singleQuest];
      } else {
        queue = this.getEligibleVideoQuests(quests, settings.videoMarathonMode);
        if (queue.length === 0 && settings.videoMarathonMode) {
          queue = this.getEligibleVideoQuests(quests, false);
        }
      }

      if (queue.length === 0) {
        phoenix.ui.toast("No enrolled incomplete video quests found");
        return;
      }

      for (let i = 0; i < queue.length; i++) {
        if (!this.deps.isAlive() || this.stopVideoFlag || this.deps.isStandingDown()) break;
        const cur = queue[i];
        const ok = await this.runSingleRestVideo(cur);
        if (!ok || !this.deps.isAlive() || this.stopVideoFlag) break;

        if (!this.deps.getSettings().videoMarathonMode) break;
        if (i + 1 < queue.length) {
          const gapMs = 3000 + Math.floor(Math.random() * 2000);
          this.deps.log(`Marathon mode: next video quest in ${Math.round(gapMs / 1000)}s`);
          await phoenix.sleep(gapMs);
        }
      }
    } finally {
      this.runningRestVideo = false;
      this.stopVideoFlag = false;
      this.deps.onBarUpdate({
        activeQuestId: null,
        activeQuestName: null,
        syncState: "idle",
      });
    }
  }

  private async runSingleRestVideo(quest: PhoenixQuest): Promise<boolean> {
    const qid = String(quest.id);
    const taskKey = getVideoTaskKey(quest);
    if (!taskKey) return false;

    const qName = getQuestName(quest);
    const needed = getTaskTarget(quest, taskKey);
    const enrolledAtStr = quest.user_status?.enrolled_at;
    const enrolledAtMs = enrolledAtStr ? new Date(enrolledAtStr).getTime() : Date.now();
    let done = getTaskProgress(quest, taskKey);

    this.deps.questEngine.markAssisted(qid);
    if (this.deps.getSettings().idlePoke) {
      try {
        await phoenix.discord.command("set_idle", { idle: false });
      } catch {
        // Non-fatal
      }
    }

    this.deps.log(`Starting Risky REST video progress for ${qName} (${done}/${needed}s)`);
    this.deps.onBarUpdate({
      activeQuestId: qid,
      activeQuestName: qName,
      subtitle: "Risky REST video progress",
      progress: done,
      target: needed,
      syncState: "counting",
      heartbeatValue: done,
      heartbeatAt: Date.now(),
      error: null,
    });

    while (done < needed && this.deps.isAlive() && !this.stopVideoFlag && !this.deps.isStandingDown()) {
      const allowed = Math.floor((Date.now() - enrolledAtMs) / 1000) + VIDEO_LEEWAY_SEC;
      if (allowed <= done) {
        const waitSec = Math.min(30, done - allowed + 7);
        this.deps.onBarUpdate({ subtitle: `Waiting ${waitSec}s for video pacing...` });
        await phoenix.sleep(waitSec * 1000);
        continue;
      }

      const ts = Math.min(needed, done + 7, allowed);
      const step = await this.deps.questEngine.restPostWithRecovery(qid, `/quests/${qid}/video-progress`, {
        timestamp: ts + Math.random() * 0.5,
      });
      if (step.abort) {
        this.deps.log(`Video progress aborted for ${qName}: ${step.reason}`);
        return false;
      }

      done = ts;
      this.deps.onBarUpdate({
        subtitle: "Risky REST video progress",
        progress: done,
        heartbeatValue: done,
        heartbeatAt: Date.now(),
      });

      if (step.completed) {
        this.deps.log(`Video quest completed: ${qName}`);
        if (this.deps.getSettings().autoClaimRewards) {
          await this.deps.questEngine.claimQuest(quest);
        }
        return true;
      }

      await phoenix.sleep(1500);
    }

    if (this.stopVideoFlag || !this.deps.isAlive()) return false;

    const finalStep = await this.deps.questEngine.restPostWithRecovery(qid, `/quests/${qid}/video-progress`, {
      timestamp: needed,
    });
    if (finalStep.completed || finalStep.ok) {
      this.deps.log(`Video quest completed: ${qName}`);
      if (this.deps.getSettings().autoClaimRewards) {
        const fresh = (await this.deps.questEngine.fetchQuests()).find((x) => String(x.id) === qid) || quest;
        await this.deps.questEngine.claimQuest(fresh);
      }
      return true;
    }
    return false;
  }
}
