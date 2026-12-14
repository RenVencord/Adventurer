import {
  getDesktopTaskKey,
  getQuestAppId,
  getQuestAppName,
  getQuestDurationRemaining,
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
import type { CompanionClient } from "./server.ts";
import type { AdventurerSettings, BarState, PhoenixQuest } from "./types.ts";

export interface QuestEngineDeps {
  getSettings: () => AdventurerSettings;
  getUserId: () => string;
  isAlive: () => boolean;
  server: CompanionClient;
  log: (msg: string) => void;
  onBarUpdate: (patch: Partial<BarState>) => void;
  getSkippedIds: () => string[];
  setSkippedIds: (ids: string[]) => void;
  onNotifyNewQuest: (quest: PhoenixQuest) => void;
}

export class QuestEngine {
  private readonly deps: QuestEngineDeps;
  private knownQuestIds = new Set<string>();
  private initializedQuests = false;
  private assistedQuestIds = new Set<string>();
  private seenSessionIds = new Set<string>();
  private latestQuests: PhoenixQuest[] = [];
  private running = false;
  private stopFlag = false;
  private lastPrioritySeq = 0;
  private priorityQuestId: string | null = null;
  private prevAutoComplete: boolean | null = null;
  private activeFakeProcess: Record<string, unknown> | null = null;
  private captchaBlockedIds = new Set<string>();

  constructor(deps: QuestEngineDeps) {
    this.deps = deps;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public getLatestQuests(): PhoenixQuest[] {
    return this.latestQuests;
  }

  public getAssistedQuestIds(): string[] {
    return Array.from(this.assistedQuestIds);
  }

  public markAssisted(questId: string): void {
    if (!questId) return;
    this.assistedQuestIds.add(String(questId));
    void this.deps.server.reportAssist(String(questId), this.deps.getUserId());
  }

  public clearSessionSeen(): void {
    this.seenSessionIds.clear();
  }

  public async fetchQuests(): Promise<PhoenixQuest[]> {
    try {
      const res = await phoenix.discord.command<PhoenixQuest[]>("quests");
      if (Array.isArray(res)) {
        this.latestQuests = res;
        this.checkNewQuests(res);
        return res;
      }
    } catch {
      // Fallback to REST if desktop command rejects during startup
    }
    try {
      const res = await phoenix.discord.get("/quests/@me");
      if (res.ok) {
        const body = res.json<{ quests?: PhoenixQuest[] } | PhoenixQuest[]>();
        const list = Array.isArray(body) ? body : body?.quests;
        if (Array.isArray(list)) {
          this.latestQuests = list;
          this.checkNewQuests(list);
          return list;
        }
      }
    } catch {
      // Ignore while client is still initializing HTTP stack
    }
    return this.latestQuests;
  }

  private checkNewQuests(quests: PhoenixQuest[]): void {
    if (!this.initializedQuests) {
      for (const q of quests) {
        if (q?.id) this.knownQuestIds.add(String(q.id));
      }
      this.initializedQuests = true;
      return;
    }
    const settings = this.deps.getSettings();
    for (const q of quests) {
      if (!q?.id) continue;
      const qid = String(q.id);
      if (this.knownQuestIds.has(qid)) continue;
      this.knownQuestIds.add(qid);

      if (isQuestCompleted(q) || isQuestExpired(q)) continue;
      if (!settings.notifyNewQuests) continue;

      const isVideo = Boolean(getVideoTaskKey(q));
      if (isVideo && !settings.notifyVideoQuests) continue;

      const orbs = getQuestOrbQuantity(q);
      if (settings.notifyOrbsOnly && orbs <= 0) continue;
      if (settings.notifyMinOrbs > 0 && orbs < settings.notifyMinOrbs) continue;

      this.deps.onNotifyNewQuest(q);
    }
  }

  public handleHeartbeatControl(params: {
    standDown: boolean;
    autoCompleteEnabled: boolean | null;
    multiStubMode: boolean;
    priorityQuestId: string | null;
    prioritySeq: number;
    skippedQuestIds: string[] | null;
  }): void {
    if (params.standDown) {
      if (this.running) {
        void this.stopCurrent(false);
      }
      this.deps.onBarUpdate({ standDown: true, activeQuestId: null, activeQuestName: null, subtitle: "Standing down (Vencord active)", syncState: "idle" });
      return;
    }

    this.deps.onBarUpdate({ standDown: false });

    if (params.skippedQuestIds) {
      const current = this.deps.getSkippedIds();
      const same =
        params.skippedQuestIds.length === current.length &&
        params.skippedQuestIds.every((id) => current.includes(id));
      if (!same) {
        this.deps.setSkippedIds(params.skippedQuestIds);
      }
    }

    if (params.priorityQuestId && params.prioritySeq !== this.lastPrioritySeq) {
      this.lastPrioritySeq = params.prioritySeq;
      this.priorityQuestId = params.priorityQuestId;
      this.seenSessionIds.delete(this.priorityQuestId);
    }

    if (params.multiStubMode) {
      if (this.running) {
        this.stopFlag = true;
      }
      return;
    }

    if (params.autoCompleteEnabled === false && this.running) {
      void this.stopCurrent(false);
      return;
    }

    if (params.autoCompleteEnabled === true) {
      if (this.prevAutoComplete === false || !this.running || this.priorityQuestId) {
        void this.processQueue();
      }
    }
    this.prevAutoComplete = params.autoCompleteEnabled;
  }

  public async stopCurrent(pauseAutoComplete = true): Promise<void> {
    this.stopFlag = true;
    this.activeFakeProcess = null;
    try {
      await phoenix.discord.command("update_processes", { processes: [] });
    } catch {
      // Ignore if unavailable
    }
    if (this.deps.getSettings().gameTrackingMode === "server") {
      await this.deps.server.stopQuestStub(this.deps.getUserId(), pauseAutoComplete);
    }
    this.running = false;
    this.deps.onBarUpdate({
      activeQuestId: null,
      activeQuestName: null,
      subtitle: pauseAutoComplete ? "Paused" : null,
      progress: 0,
      target: 0,
      syncState: "idle",
    });
  }

  public async enrollQuest(questId: string): Promise<boolean> {
    try {
      await phoenix.discord.command("quest_enroll", { quest_id: questId });
      return true;
    } catch {
      // Fall back to REST enroll
    }
    try {
      const res = await phoenix.discord.post(`/quests/${questId}/enroll`, { location: 11 });
      return res.ok;
    } catch (err) {
      this.deps.log(`Enroll failed for ${questId}: ${String(err)}`);
      return false;
    }
  }

  public async claimQuest(quest: PhoenixQuest): Promise<boolean> {
    const qid = String(quest.id);
    if (this.captchaBlockedIds.has(qid)) return false;

    const name = getQuestName(quest);
    try {
      await phoenix.discord.command("quest_claim_reward", { quest_id: qid });
      this.deps.log(`Claimed reward for ${name}`);
      phoenix.ui.toast(`Claimed reward: ${name}`);
      return true;
    } catch {
      // Fallback to REST claim
    }

    const tryPost = async (path: string) => {
      const res = await phoenix.discord.post(path, { platform: 0, location: 11 });
      if (res.ok) return { ok: true, captcha: false };
      let body: any = null;
      try {
        body = res.json();
      } catch {
        body = null;
      }
      if (res.status === 403 && body && (body.captcha_key || body.captcha_sitekey)) {
        return { ok: false, captcha: true };
      }
      return { ok: false, captcha: false };
    };

    try {
      const r1 = await tryPost(`/quests/${qid}/claim-reward`);
      if (r1.ok) {
        this.deps.log(`Claimed reward for ${name}`);
        phoenix.ui.toast(`Claimed reward: ${name}`);
        return true;
      }
      if (r1.captcha) {
        this.captchaBlockedIds.add(qid);
        this.deps.log(`Claim requires captcha for ${name}; please claim manually in Discord.`);
        phoenix.ui.toast(`Captcha required to claim ${name}`);
        return false;
      }
      const r2 = await tryPost(`/quests/${qid}/reward-code`);
      if (r2.ok) {
        this.deps.log(`Claimed reward code for ${name}`);
        phoenix.ui.toast(`Claimed reward: ${name}`);
        return true;
      }
      if (r2.captcha) {
        this.captchaBlockedIds.add(qid);
        this.deps.log(`Claim requires captcha for ${name}; please claim manually in Discord.`);
        phoenix.ui.toast(`Captcha required to claim ${name}`);
      }
    } catch (err) {
      this.deps.log(`Claim error for ${name}: ${String(err)}`);
    }
    return false;
  }

  public async claimAllReady(): Promise<number> {
    const quests = await this.fetchQuests();
    const claimable = quests.filter((q) => isQuestClaimable(q) && !this.captchaBlockedIds.has(String(q.id)));
    let claimed = 0;
    for (const q of claimable) {
      if (!this.deps.isAlive()) break;
      if (await this.claimQuest(q)) claimed += 1;
      await phoenix.sleep(1000);
    }
    return claimed;
  }

  public getEligibleGameQuests(quests: PhoenixQuest[]): PhoenixQuest[] {
    const skipped = new Set(this.deps.getSkippedIds());
    const list = quests.filter((q) => {
      if (!q?.id) return false;
      const qid = String(q.id);
      if (skipped.has(qid) || this.seenSessionIds.has(qid)) return false;
      if (!isQuestEnrolled(q) || isQuestCompleted(q) || isQuestExpired(q)) return false;
      const taskKey = getDesktopTaskKey(q);
      const appId = getQuestAppId(q);
      return Boolean(taskKey && appId);
    });

    list.sort((a, b) => {
      const aPri = this.priorityQuestId === String(a.id) ? 1 : 0;
      const bPri = this.priorityQuestId === String(b.id) ? 1 : 0;
      if (aPri !== bPri) return bPri - aPri;
      const aRem = getQuestDurationRemaining(a);
      const bRem = getQuestDurationRemaining(b);
      if (aRem !== bRem) return aRem - bRem;
      const aExp = a.config?.expires_at ? new Date(a.config.expires_at).getTime() : Number.MAX_SAFE_INTEGER;
      const bExp = b.config?.expires_at ? new Date(b.config.expires_at).getTime() : Number.MAX_SAFE_INTEGER;
      return aExp - bExp;
    });
    return list;
  }

  private async pokeIdleIfEnabled(): Promise<void> {
    if (!this.deps.getSettings().idlePoke) return;
    try {
      await phoenix.discord.command("set_idle", { idle: false });
    } catch {
      // Non-fatal
    }
  }

  private async randomWait(minSec: number, maxSec: number): Promise<boolean> {
    const lo = Math.max(0, Math.min(minSec, maxSec));
    const hi = Math.max(lo, maxSec);
    const ms = Math.round((lo + Math.random() * (hi - lo)) * 1000);
    const step = 500;
    for (let elapsed = 0; elapsed < ms; elapsed += step) {
      if (!this.deps.isAlive() || this.stopFlag || this.deps.server.standDown) return false;
      await phoenix.sleep(Math.min(step, ms - elapsed));
    }
    return true;
  }

  public async processQueue(): Promise<void> {
    const settings = this.deps.getSettings();
    if (!settings.enableGameTracking) return;
    if (this.deps.server.standDown || this.deps.server.multiStubMode) return;
    if (this.running) return;
    if (settings.gameTrackingMode === "server" && !this.deps.server.online) return;
    if (this.deps.server.autoCompleteEnabled === false) return;

    this.running = true;
    this.stopFlag = false;

    try {
      while (this.deps.isAlive() && !this.stopFlag) {
        const curSettings = this.deps.getSettings();
        if (!curSettings.enableGameTracking || this.deps.server.standDown || this.deps.server.multiStubMode) {
          break;
        }
        if (curSettings.gameTrackingMode === "server" && !this.deps.server.online) {
          break;
        }
        if ((this.deps.server.autoCompleteEnabled as boolean | null) === false) {
          break;
        }

        const quests = await this.fetchQuests();
        if (curSettings.autoClaimRewards) {
          for (const cq of quests) {
            if (isQuestClaimable(cq) && !this.captchaBlockedIds.has(String(cq.id))) {
              await this.claimQuest(cq);
            }
          }
        }

        const eligible = this.getEligibleGameQuests(quests);
        if (eligible.length === 0) {
          this.deps.onBarUpdate({
            activeQuestId: null,
            activeQuestName: null,
            subtitle: "Idle - no active game quests",
            progress: 0,
            target: 0,
            syncState: "idle",
          });
          break;
        }

        const quest = eligible[0];
        if (this.priorityQuestId === String(quest.id)) {
          this.priorityQuestId = null;
        }
        const ok = await this.runSingleGameQuest(quest);
        if (!ok || !this.deps.isAlive() || this.stopFlag) {
          break;
        }

        // 20 to 60s buffer between quests (matches Vencord behavior)
        this.deps.onBarUpdate({
          activeQuestId: null,
          activeQuestName: "Cooldown",
          subtitle: "Waiting before next quest...",
          progress: 0,
          target: 0,
          syncState: "waiting",
        });
        const keptGoing = await this.randomWait(20, 60);
        if (!keptGoing) break;
      }
    } finally {
      this.running = false;
      this.activeFakeProcess = null;
      this.deps.onBarUpdate({
        activeQuestId: null,
        activeQuestName: null,
        syncState: "idle",
      });
    }
  }

  private async runSingleGameQuest(quest: PhoenixQuest): Promise<boolean> {
    const qid = String(quest.id);
    const appId = getQuestAppId(quest);
    const taskKey = getDesktopTaskKey(quest);
    if (!appId || !taskKey) {
      this.seenSessionIds.add(qid);
      return true;
    }

    const mode = this.deps.getSettings().gameTrackingMode;
    this.markAssisted(qid);
    await this.pokeIdleIfEnabled();

    if (mode === "server") {
      return await this.runSafeModeQuest(quest, appId, taskKey);
    }
    return await this.runRiskyModeQuest(quest, appId, taskKey);
  }

  private async runSafeModeQuest(quest: PhoenixQuest, appId: string, taskKey: string): Promise<boolean> {
    const qid = String(quest.id);
    const qName = getQuestName(quest);
    const target = getTaskTarget(quest, taskKey);
    const initialProg = getTaskProgress(quest, taskKey);
    const userId = this.deps.getUserId();

    this.deps.log(`Starting Safe mode stub for ${qName}`);
    const runRes = await this.deps.server.runQuestStub(appId, quest, userId);

    if (!runRes.ok) {
      const errData = runRes.json<{ error?: string; requires_confirmation?: boolean; fallback_exe?: string }>();
      if (runRes.status === 400 && errData?.requires_confirmation) {
        const choice = await phoenix.ui.choose({
          title: "Executable Not Found",
          message: `No Windows executable was found for "${qName}" (suggested: ${errData.fallback_exe || "unknown"}).`,
          options: ["Skip Quest", "Use Risky Mode for This Quest", "Cancel"],
        });
        if (choice === 0) {
          await this.deps.server.skipQuest(qid, userId);
          this.deps.setSkippedIds([...new Set([...this.deps.getSkippedIds(), qid])]);
          return true;
        }
        if (choice === 1) {
          return await this.runRiskyModeQuest(quest, appId, taskKey);
        }
        this.seenSessionIds.add(qid);
        return false;
      }
      this.deps.log(`Server /run failed for ${qName}: ${errData?.error || runRes.status}`);
      this.deps.onBarUpdate({ error: errData?.error || `Server /run HTTP ${runRes.status}` });
      this.seenSessionIds.add(qid);
      return false;
    }

    this.deps.onBarUpdate({
      activeQuestId: qid,
      activeQuestName: qName,
      subtitle: "Safe mode (stub running)",
      progress: initialProg,
      target,
      syncState: initialProg > 0 ? "counting" : "waiting",
      heartbeatValue: initialProg,
      heartbeatAt: Date.now(),
      error: null,
    });

    let lastVal = initialProg;
    while (this.deps.isAlive() && !this.stopFlag) {
      if (
        this.deps.server.standDown ||
        this.deps.server.multiStubMode ||
        (this.deps.server.autoCompleteEnabled as boolean | null) === false
      ) {
        await this.deps.server.stopQuestStub(userId, false);
        return false;
      }
      if (this.deps.getSkippedIds().includes(qid)) {
        await this.deps.server.stopQuestStub(userId, false);
        return true;
      }

      await phoenix.sleep(5000);
      if (!this.deps.isAlive() || this.stopFlag) break;

      const quests = await this.fetchQuests();
      const fresh = quests.find((x) => String(x.id) === qid);
      if (!fresh) continue;

      const prog = getTaskProgress(fresh, taskKey);
      if (prog !== lastVal) {
        lastVal = prog;
        this.deps.onBarUpdate({
          progress: prog,
          syncState: "counting",
          heartbeatValue: prog,
          heartbeatAt: Date.now(),
        });
      }

      if (isQuestCompleted(fresh)) {
        this.deps.log(`Quest completed: ${qName}`);
        await this.deps.server.stopQuestStub(userId, false);
        if (this.deps.getSettings().autoClaimRewards) {
          await this.claimQuest(fresh);
        }
        return true;
      }
    }

    await this.deps.server.stopQuestStub(userId, false);
    return false;
  }

  private async resolveRiskyExePath(quest: PhoenixQuest, appId: string): Promise<string> {
    const appName = getQuestAppName(quest).replace(/[<>:"/\\|?*]/g, "_");
    const info = await this.deps.server.getAppExecutable(appId);
    if (info?.exe) {
      const cleanExe = info.exe.replace(/\//g, "\\");
      return `C:\\Program Files\\${appName}\\${cleanExe}`;
    }
    return `C:\\Program Files\\${appName}\\${appName}.exe`;
  }

  private async runRiskyModeQuest(quest: PhoenixQuest, appId: string, taskKey: string): Promise<boolean> {
    const settings = this.deps.getSettings();
    const qid = String(quest.id);
    const qName = getQuestName(quest);
    const target = getTaskTarget(quest, taskKey);
    const initialProg = getTaskProgress(quest, taskKey);

    this.deps.onBarUpdate({
      activeQuestId: qid,
      activeQuestName: qName,
      subtitle: "Risky mode (waiting start delay)",
      progress: initialProg,
      target,
      syncState: "waiting",
      heartbeatValue: initialProg,
      heartbeatAt: Date.now(),
      error: null,
    });

    const minDelay = Math.max(0, Number(settings.questStartDelayMin) || 0);
    const maxDelay = Math.max(minDelay, Number(settings.questStartDelayMax) || minDelay);
    if (maxDelay > 0) {
      if (!(await this.randomWait(minDelay, maxDelay))) return false;
    }

    const exePath = await this.resolveRiskyExePath(quest, appId);
    const fakeProc = {
      pid: 40000 + Math.floor(Math.random() * 20000),
      exe_path: exePath,
      cmdline: "",
      window_title: getQuestAppName(quest),
      has_window: true,
      focused: true,
      store: null,
      parent_pid: null,
      window_handle: null,
      elevated: false,
      sandboxed: false,
    };

    let useUpdateProcesses = false;
    try {
      await phoenix.discord.command("update_processes", { processes: [fakeProc] });
      const rg = await phoenix.discord.command<{ application_id?: string }[]>("running_games");
      useUpdateProcesses = Array.isArray(rg) && rg.some((g) => String(g.application_id) === appId);
    } catch {
      useUpdateProcesses = false;
    }

    if (useUpdateProcesses) {
      this.deps.log(`Risky mode (update_processes) active for ${qName} (${exePath})`);
      this.activeFakeProcess = fakeProc;
      this.deps.onBarUpdate({ subtitle: "Risky mode (process spoof)" });
      let lastVal = initialProg;
      let elapsedMs = 0;

      try {
        while (this.deps.isAlive() && !this.stopFlag) {
          if (this.deps.server.standDown || this.deps.getSkippedIds().includes(qid)) break;
          await phoenix.discord.command("update_processes", { processes: [fakeProc] });
          await phoenix.sleep(2500);
          elapsedMs += 2500;
          if (!this.deps.isAlive() || this.stopFlag) break;

          if (elapsedMs % 5000 === 0) {
            const quests = await this.fetchQuests();
            const fresh = quests.find((x) => String(x.id) === qid);
            if (fresh) {
              const prog = getTaskProgress(fresh, taskKey);
              if (prog !== lastVal) {
                lastVal = prog;
                this.deps.onBarUpdate({
                  progress: prog,
                  syncState: "counting",
                  heartbeatValue: prog,
                  heartbeatAt: Date.now(),
                });
              }
              if (isQuestCompleted(fresh)) {
                this.deps.log(`Quest completed (update_processes): ${qName}`);
                await phoenix.discord.command("update_processes", { processes: [] });
                this.activeFakeProcess = null;
                if (this.deps.getSettings().autoClaimRewards) {
                  await this.claimQuest(fresh);
                }
                return true;
              }
            }
          }
        }
      } finally {
        this.activeFakeProcess = null;
        try {
          await phoenix.discord.command("update_processes", { processes: [] });
        } catch {
          // Ignore
        }
      }
      return false;
    }

    // Fallback: REST-only /quests/{id}/heartbeat
    this.deps.log(`Risky mode (REST heartbeat fallback) active for ${qName}`);
    this.deps.onBarUpdate({ subtitle: "Risky mode (REST heartbeat)" });
    return await this.runRestHeartbeatQuest(quest, appId, taskKey);
  }

  private async runRestHeartbeatQuest(quest: PhoenixQuest, appId: string, taskKey: string): Promise<boolean> {
    const qid = String(quest.id);
    const qName = getQuestName(quest);
    const target = getTaskTarget(quest, taskKey);
    let lastProg = getTaskProgress(quest, taskKey);
    let stalled = 0;

    while (this.deps.isAlive() && !this.stopFlag) {
      if (this.deps.server.standDown || this.deps.getSkippedIds().includes(qid)) return false;

      const step = await this.restPostWithRecovery(qid, `/quests/${qid}/heartbeat`, {
        application_id: appId,
        terminal: false,
      });

      if (step.completed) {
        this.deps.log(`Quest completed (REST heartbeat): ${qName}`);
        await this.restPostWithRecovery(qid, `/quests/${qid}/heartbeat`, {
          application_id: appId,
          terminal: true,
        });
        if (this.deps.getSettings().autoClaimRewards) {
          const fresh = (await this.fetchQuests()).find((x) => String(x.id) === qid) || quest;
          await this.claimQuest(fresh);
        }
        return true;
      }

      if (step.abort) {
        this.deps.log(`REST heartbeat aborted for ${qName}: ${step.reason}`);
        this.seenSessionIds.add(qid);
        return false;
      }

      const prog = Math.floor(
        step.body?.progress?.[taskKey]?.value ??
        step.body?.user_status?.progress?.[taskKey]?.value ??
        step.body?.stream_progress_seconds ??
        lastProg
      );

      this.deps.onBarUpdate({
        progress: prog,
        syncState: prog > lastProg ? "counting" : "waiting",
        heartbeatValue: prog,
        heartbeatAt: Date.now(),
      });

      if (prog >= target || step.body?.completed_at) {
        await this.restPostWithRecovery(qid, `/quests/${qid}/heartbeat`, {
          application_id: appId,
          terminal: true,
        });
        this.deps.log(`Quest completed (REST heartbeat): ${qName}`);
        if (this.deps.getSettings().autoClaimRewards) {
          const fresh = (await this.fetchQuests()).find((x) => String(x.id) === qid) || quest;
          await this.claimQuest(fresh);
        }
        return true;
      }

      stalled = prog > lastProg ? 0 : stalled + 1;
      lastProg = prog;
      if (stalled >= 4) {
        this.deps.log(`REST heartbeat progress stalled at ${prog}s for ${qName}`);
        this.seenSessionIds.add(qid);
        return false;
      }

      await phoenix.sleep(20000);
    }

    return false;
  }

  public async restPostWithRecovery(
    questId: string,
    path: string,
    body: Record<string, unknown>
  ): Promise<{ ok: boolean; completed?: boolean; abort?: boolean; reason?: string; body?: any }> {
    let softErrors = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (!this.deps.isAlive() || this.stopFlag) return { ok: false, abort: true, reason: "stopped" };
      let res: Phoenix.FetchResponse;
      try {
        res = await phoenix.discord.post(path, body);
      } catch (err) {
        softErrors += 1;
        if (softErrors >= 5) return { ok: false, abort: true, reason: String(err) };
        await phoenix.sleep(5000);
        continue;
      }

      let parsed: any = null;
      try {
        parsed = res.json();
      } catch {
        parsed = null;
      }

      if (res.ok) {
        return { ok: true, completed: Boolean(parsed?.completed_at), body: parsed };
      }

      if (res.status === 429) {
        const retrySec = Number(parsed?.retry_after) || 2;
        await phoenix.sleep(Math.ceil(retrySec * 1000) + 250);
        continue;
      }

      if (res.status === 403 || res.status === 404 || res.status >= 500) {
        softErrors += 1;
        const quests = await this.fetchQuests();
        const fresh = quests.find((x) => String(x.id) === String(questId));
        if (fresh && isQuestCompleted(fresh)) {
          return { ok: true, completed: true, body: fresh.user_status };
        }
        if (fresh && !isQuestEnrolled(fresh)) {
          return { ok: false, abort: true, reason: "not enrolled" };
        }
        if (softErrors >= 5) {
          return { ok: false, abort: true, reason: `HTTP ${res.status}` };
        }
        await phoenix.sleep(15000);
        continue;
      }

      return { ok: false, abort: true, reason: `HTTP ${res.status}` };
    }
    return { ok: false, abort: true, reason: "rate limit retries exhausted" };
  }
}
