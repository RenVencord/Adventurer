import { toCamelQuest } from "./convert.ts";
import type { AdventurerSettings, PhoenixQuest } from "./types.ts";

export interface ServerResponse {
  ok: boolean;
  status: number;
  text: string;
  json<T = any>(): T | null;
}

export interface HeartbeatResult {
  online: boolean;
  standDown: boolean;
  autoCompleteEnabled: boolean | null;
  multiStubMode: boolean;
  priorityQuestId: string | null;
  prioritySeq: number;
  skippedQuestIds: string[] | null;
  error: string | null;
}

export class CompanionClient {
  private readonly getSettings: () => AdventurerSettings;
  private readonly log: (msg: string) => void;

  public online = false;
  public standDown = false;
  public multiStubMode = false;
  public autoCompleteEnabled: boolean | null = null;
  public priorityQuestId: string | null = null;
  public prioritySeq = 0;
  public failureCount = 0;
  public backoffMs = 3000;
  private lastFingerprint = "";

  constructor(getSettings: () => AdventurerSettings, log: (msg: string) => void) {
    this.getSettings = getSettings;
    this.log = log;
  }

  public baseUrl(): string {
    const rawPort = Number(this.getSettings().serverPort);
    const port = Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? Math.floor(rawPort) : 5000;
    return `http://127.0.0.1:${port}`;
  }

  public async request(
    endpoint: string,
    options: { method?: string; body?: unknown; headers?: Record<string, string> } = {}
  ): Promise<ServerResponse> {
    const url = `${this.baseUrl()}${endpoint}`;
    const headers: Record<string, string> = {
      ...(options.headers || {}),
    };
    const init: Phoenix.FetchInit = {
      method: options.method || "GET",
      headers,
    };
    if (options.body !== undefined) {
      if (!headers["Content-Type"] && !headers["content-type"]) {
        headers["Content-Type"] = "application/json";
      }
      init.body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
    }

    try {
      const res = await phoenix.fetch(url, init);
      const text = res.text();
      return {
        ok: res.ok,
        status: res.status,
        text,
        json<T = any>() {
          try {
            return JSON.parse(text) as T;
          } catch {
            return null;
          }
        },
      };
    } catch (err) {
      const msg = String(err);
      return {
        ok: false,
        status: 0,
        text: msg,
        json() {
          return null;
        },
      };
    }
  }

  public resetFingerprint(): void {
    this.lastFingerprint = "";
  }

  public async sendHeartbeat(params: {
    quests: PhoenixQuest[];
    userId: string;
    username: string;
    avatar: string | null;
    skippedQuests: string[];
    assistedQuestIds: string[];
    pluginVersion: string;
    force?: boolean;
  }): Promise<HeartbeatResult> {
    const validQuests = params.quests.filter((q) => q && q.id);
    const fp = validQuests
      .map((q) => {
        const progress = q.user_status?.progress || {};
        const pStr = Object.entries(progress)
          .map(([k, v]) => `${k}:${v?.value ?? 0}`)
          .join("|");
        const enrolled = q.user_status !== null && q.user_status !== undefined;
        return `${q.id}@${enrolled}@${Boolean(q.user_status?.completed_at)}@${pStr}`;
      })
      .sort()
      .join(",");

    const shouldSkipBody = !params.force && this.online && fp === this.lastFingerprint;
    if (shouldSkipBody) {
      return {
        online: this.online,
        standDown: this.standDown,
        autoCompleteEnabled: this.autoCompleteEnabled,
        multiStubMode: this.multiStubMode,
        priorityQuestId: null,
        prioritySeq: this.prioritySeq,
        skippedQuestIds: null,
        error: null,
      };
    }

    const camelQuests = validQuests.map(toCamelQuest);
    const res = await this.request("/heartbeat", {
      method: "POST",
      body: {
        client: "sunbird",
        quests: camelQuests,
        userId: params.userId,
        username: params.username,
        avatar: params.avatar,
        skippedQuests: params.skippedQuests,
        assistedQuestIds: params.assistedQuestIds,
        pluginVersion: params.pluginVersion,
      },
    });

    if (!res.ok) {
      this.online = false;
      this.failureCount += 1;
      this.backoffMs = Math.min(30000, Math.max(3000, this.backoffMs * 2));
      const data = res.json<{ error?: string }>();
      const errText = res.status > 0
        ? `${res.status} - ${data?.error || "Server Error"}`
        : "Adventurer companion app offline";
      return {
        online: false,
        standDown: false,
        autoCompleteEnabled: null,
        multiStubMode: false,
        priorityQuestId: null,
        prioritySeq: 0,
        skippedQuestIds: null,
        error: this.failureCount >= 2 ? errText : null,
      };
    }

    const data = res.json<{
      stand_down?: boolean;
      auto_complete_enabled?: boolean;
      multi_stub_mode?: boolean;
      priority_quest_id?: string | null;
      priority_seq?: number;
      skipped_quest_ids?: string[];
    }>();

    const wasOffline = !this.online;
    this.online = true;
    this.failureCount = 0;
    this.backoffMs = 3000;
    this.lastFingerprint = fp;

    const standDown = Boolean(data?.stand_down);
    if (standDown !== this.standDown) {
      this.log(standDown ? "Standing down: Vencord client is active on this account" : "Resuming control: Vencord client is no longer active");
    }
    this.standDown = standDown;
    this.multiStubMode = Boolean(data?.multi_stub_mode);
    this.autoCompleteEnabled = typeof data?.auto_complete_enabled === "boolean" ? data.auto_complete_enabled : null;

    let newPriorityQuestId: string | null = null;
    if (data?.priority_seq && data.priority_seq !== this.prioritySeq && data.priority_quest_id) {
      this.prioritySeq = data.priority_seq;
      this.priorityQuestId = String(data.priority_quest_id);
      newPriorityQuestId = this.priorityQuestId;
    }

    if (wasOffline) {
      this.log(`Connected to companion server at ${this.baseUrl()}`);
    }

    return {
      online: true,
      standDown,
      autoCompleteEnabled: this.autoCompleteEnabled,
      multiStubMode: this.multiStubMode,
      priorityQuestId: newPriorityQuestId,
      prioritySeq: this.prioritySeq,
      skippedQuestIds: Array.isArray(data?.skipped_quest_ids) ? data.skipped_quest_ids : null,
      error: null,
    };
  }

  public async runQuestStub(appId: string, quest: PhoenixQuest, userId: string, forceExe?: string) {
    return this.request("/run", {
      method: "POST",
      body: {
        id: appId,
        quest: toCamelQuest(quest),
        userId,
        ...(forceExe ? { forceExe } : {}),
      },
    });
  }

  public async stopQuestStub(userId: string, pauseAutoComplete = false) {
    return this.request("/stop", {
      method: "POST",
      body: { userId, pauseAutoComplete },
    });
  }

  public async reportActiveQuest(questId: string | null, quest: PhoenixQuest | null, statusData: Record<string, unknown>, userId: string) {
    return this.request("/active", {
      method: "POST",
      body: {
        questId,
        quest: quest ? toCamelQuest(quest) : null,
        statusData,
        userId,
      },
    });
  }

  public async skipQuest(questId: string, userId: string) {
    return this.request("/skip", { method: "POST", body: { questId, userId } });
  }

  public async unskipQuest(questId: string, userId: string) {
    return this.request("/unskip", { method: "POST", body: { questId, userId } });
  }

  public async reportAssist(questId: string, userId: string) {
    return this.request("/assist", { method: "POST", body: { questId, userId } });
  }

  public async getStatsToken(userId: string, scope: string) {
    return this.request(`/stats?userId=${encodeURIComponent(userId)}&scope=${encodeURIComponent(scope)}`);
  }

  public async getAppExecutable(appId: string): Promise<{ name?: string; exe?: string } | null> {
    const res = await this.request(`/app_exe/${encodeURIComponent(appId)}`);
    if (!res.ok) return null;
    return res.json<{ name?: string; exe?: string }>();
  }

  public async listRecipes(applicationId?: string) {
    const q = applicationId ? `?applicationId=${encodeURIComponent(applicationId)}` : "";
    const res = await this.request(`/recipes${q}`);
    return res.ok ? res.json<{ ok: boolean; recipes: unknown[] }>() : null;
  }

  public async saveRecipe(recipe: unknown) {
    return this.request("/recipes", { method: "POST", body: { recipe } });
  }

  public async deleteRecipe(identifier: string) {
    return this.request(`/recipes/${encodeURIComponent(identifier)}`, { method: "DELETE" });
  }

  public async fetchAttachmentText(url: string) {
    return this.request("/fetch_attachment", { method: "POST", body: { url } });
  }

  public async setExperiencesScript(script: string, cdpPort?: number) {
    return this.request("/experiences/script", {
      method: "POST",
      body: { script, ...(cdpPort ? { cdpPort } : {}) },
    });
  }

  public async clearExperiencesScript() {
    return this.request("/experiences/script", { method: "DELETE" });
  }

  public async postExperienceMessage(payload: Record<string, unknown>) {
    return this.request("/experiences/message", { method: "POST", body: { payload } });
  }

  public async getExperienceEvents(cursor: number) {
    return this.request(`/experiences/events?cursor=${cursor}`);
  }

  public async getExperienceStatus() {
    return this.request("/experiences/status");
  }
}
