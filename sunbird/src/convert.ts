import type { CamelQuest, PhoenixQuest, PhoenixTask } from "./types.ts";

const SNAKE_KEY_RE = /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/;

export function snakeToCamelKey(key: string): string {
  if (!SNAKE_KEY_RE.test(key)) return key;
  return key.replace(/_([a-z0-9]+)/g, (_match, part: string) => {
    return part.charAt(0).toUpperCase() + part.slice(1);
  });
}

export function deepSnakeToCamel(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(deepSnakeToCamel);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[snakeToCamelKey(k)] = deepSnakeToCamel(v);
    }
    return out;
  }
  return value;
}

export function toCamelQuest(quest: PhoenixQuest): CamelQuest {
  const converted = deepSnakeToCamel(quest) as CamelQuest;
  if (converted.config && !converted.config.taskConfigV2 && converted.config.taskConfig) {
    converted.config.taskConfigV2 = converted.config.taskConfig;
  }
  return converted;
}

export function getQuestName(quest: PhoenixQuest): string {
  return (
    quest.config?.messages?.quest_name ||
    quest.config?.messages?.game_title ||
    quest.id ||
    "Unknown Quest"
  );
}

export function getQuestTasks(quest: PhoenixQuest): Record<string, PhoenixTask> {
  return (
    quest.config?.task_config_v2?.tasks ||
    quest.config?.task_config?.tasks ||
    {}
  );
}

export function getDesktopTaskKey(quest: PhoenixQuest): "PLAY_ON_DESKTOP" | "STREAM_ON_DESKTOP" | null {
  const tasks = getQuestTasks(quest);
  if (tasks.PLAY_ON_DESKTOP) return "PLAY_ON_DESKTOP";
  if (tasks.STREAM_ON_DESKTOP) return "STREAM_ON_DESKTOP";
  return null;
}

export function getVideoTaskKey(quest: PhoenixQuest): "WATCH_VIDEO" | "WATCH_VIDEO_ON_MOBILE" | null {
  const tasks = getQuestTasks(quest);
  if (tasks.WATCH_VIDEO) return "WATCH_VIDEO";
  if (tasks.WATCH_VIDEO_ON_MOBILE) return "WATCH_VIDEO_ON_MOBILE";
  return null;
}

export function getQuestAppId(quest: PhoenixQuest): string | null {
  const cfgApp = quest.config?.application?.id;
  if (cfgApp) return String(cfgApp);
  const tasks = getQuestTasks(quest);
  for (const key of ["PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP", "PLAY_ACTIVITY", "ACHIEVEMENT_IN_ACTIVITY", "WATCH_VIDEO", "WATCH_VIDEO_ON_MOBILE"]) {
    const apps = tasks[key]?.applications;
    if (Array.isArray(apps) && apps.length > 0 && apps[0]?.id) {
      return String(apps[0].id);
    }
  }
  return null;
}

export function getQuestAppName(quest: PhoenixQuest): string {
  const tasks = getQuestTasks(quest);
  for (const key of ["PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP", "PLAY_ACTIVITY", "ACHIEVEMENT_IN_ACTIVITY"]) {
    const apps = tasks[key]?.applications;
    if (Array.isArray(apps) && apps.length > 0 && apps[0]?.name) {
      return String(apps[0].name);
    }
  }
  return (
    quest.config?.application?.name ||
    quest.config?.messages?.game_title ||
    quest.config?.messages?.quest_name ||
    "Game"
  );
}

export function getQuestOrbQuantity(quest: PhoenixQuest): number {
  const rewards = quest.config?.rewards_config?.rewards;
  if (!Array.isArray(rewards)) return 0;
  let total = 0;
  for (const r of rewards) {
    if (typeof r?.orb_quantity === "number" && r.orb_quantity > 0) {
      total += r.orb_quantity;
    }
  }
  return total;
}

export function isQuestExpired(quest: PhoenixQuest): boolean {
  const exp = quest.config?.expires_at;
  if (!exp) return false;
  const ms = new Date(exp).getTime();
  return Number.isFinite(ms) && ms <= Date.now();
}

export function isQuestEnrolled(quest: PhoenixQuest): boolean {
  return Boolean(quest.user_status && quest.user_status.enrolled_at);
}

export function isQuestCompleted(quest: PhoenixQuest): boolean {
  return Boolean(quest.user_status?.completed_at);
}

export function isQuestClaimed(quest: PhoenixQuest): boolean {
  return Boolean(quest.user_status?.claimed_at);
}

export function isQuestClaimable(quest: PhoenixQuest): boolean {
  return isQuestEnrolled(quest) && isQuestCompleted(quest) && !isQuestClaimed(quest) && !isQuestExpired(quest);
}

export function getTaskTarget(quest: PhoenixQuest, taskKey: string): number {
  const tasks = getQuestTasks(quest);
  const t = tasks[taskKey]?.target;
  return typeof t === "number" && t > 0 ? t : 0;
}

export function getTaskProgress(quest: PhoenixQuest, taskKey: string): number {
  const entry = quest.user_status?.progress?.[taskKey];
  if (entry && typeof entry.value === "number") {
    return entry.value;
  }
  if (taskKey === "STREAM_ON_DESKTOP" && typeof quest.user_status?.stream_progress_seconds === "number") {
    return quest.user_status.stream_progress_seconds;
  }
  return 0;
}

export function getQuestDurationRemaining(quest: PhoenixQuest): number {
  const desktopKey = getDesktopTaskKey(quest);
  const key = desktopKey || getVideoTaskKey(quest);
  if (!key) return Number.MAX_SAFE_INTEGER;
  const target = getTaskTarget(quest, key);
  const progress = getTaskProgress(quest, key);
  return Math.max(0, target - progress);
}

export function buildAvatarUrl(user: { id: string; avatar?: string | null } | null): string | null {
  if (!user || !user.id) return null;
  if (!user.avatar) return null;
  const ext = user.avatar.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=128`;
}

export function formatTimeMmSs(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins < 10 ? "0" + mins : mins}:${rem < 10 ? "0" + rem : rem}`;
}
