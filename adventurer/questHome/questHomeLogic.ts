export enum QuestHomeTab {
    ALL = "all",
    CLAIMED = "claimed",
    PREVIEW_TOOL = "preview_tool",
}

export enum QuestSortMethod {
    SUGGESTED = "suggested",
    MOST_RECENT = "most_recent",
    EXPIRING_SOON = "expiring_soon",
    RECENTLY_ENROLLED = "recently_enrolled",
}

export enum QuestTaskFilter {
    VIDEO = "task_video",
    PLAY = "task_play",
    GAME = "task_game",
    EXPERIENCE = "task_experience",
}

export enum QuestRewardFilter {
    VIRTUAL_CURRENCY = "reward_virtual_currency",
    COLLECTIBLE = "reward_collectible",
    IN_GAME = "reward_in_game",
}

export enum QuestStatusFilter {
    COMPLETED = "status_completed",
    CLAIMED = "status_claimed",
}

export type QuestFilterGroup = "reward" | "task" | "status";
export type QuestFilterValue = QuestTaskFilter | QuestRewardFilter | QuestStatusFilter;

export interface QuestFilterEntry {
    group: QuestFilterGroup;
    filter: QuestFilterValue;
}

export interface QuestFilterGroupDef {
    group: QuestFilterGroup;
    heading: string;
    options: Array<{
        group: QuestFilterGroup;
        filter: QuestFilterValue;
        label: string;
    }>;
}

export const DEFAULT_SORT_METHOD = QuestSortMethod.EXPIRING_SOON;

export const DEFAULT_QUEST_FILTERS: QuestFilterEntry[] = [
    { group: "status", filter: QuestStatusFilter.COMPLETED },
    { group: "status", filter: QuestStatusFilter.CLAIMED },
];

export const QUEST_HOME_PINNED_QUEST_ID = "1410358070831480904";
export const QUEST_HOME_ORBS_LEARN_MORE_ID = "1333839522189938740";
const STALE_ENROLLED_THRESHOLD_MS = 20 * 60 * 1000;
const EXPIRED_CLAIMABLE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000; // 2592e6

export const QUEST_SORT_OPTIONS: Array<{ value: QuestSortMethod; label: string }> = [
    { value: QuestSortMethod.SUGGESTED, label: "Suggested" },
    { value: QuestSortMethod.MOST_RECENT, label: "Most Recent" },
    { value: QuestSortMethod.EXPIRING_SOON, label: "Expiring Soon" },
    { value: QuestSortMethod.RECENTLY_ENROLLED, label: "Started" },
];

export const QUEST_SORT_LABELS: Record<QuestSortMethod, string> = {
    [QuestSortMethod.SUGGESTED]: "Suggested",
    [QuestSortMethod.MOST_RECENT]: "Most Recent",
    [QuestSortMethod.EXPIRING_SOON]: "Expiring Soon",
    [QuestSortMethod.RECENTLY_ENROLLED]: "Started",
};

export const QUEST_FILTER_GROUPS: QuestFilterGroupDef[] = [
    {
        group: "reward",
        heading: "Reward",
        options: [
            { group: "reward", filter: QuestRewardFilter.VIRTUAL_CURRENCY, label: "Orbs" },
            { group: "reward", filter: QuestRewardFilter.COLLECTIBLE, label: "Avatar Decoration" },
            { group: "reward", filter: QuestRewardFilter.IN_GAME, label: "In-Game Rewards" },
        ],
    },
    {
        group: "task",
        heading: "Quest Type",
        options: [
            { group: "task", filter: QuestTaskFilter.GAME, label: "Game" },
            { group: "task", filter: QuestTaskFilter.EXPERIENCE, label: "Experience" },
            { group: "task", filter: QuestTaskFilter.VIDEO, label: "Watch" },
        ],
    },
    {
        group: "status",
        heading: "Status",
        options: [
            { group: "status", filter: QuestStatusFilter.COMPLETED, label: "Completed" },
            { group: "status", filter: QuestStatusFilter.CLAIMED, label: "Claimed" },
        ],
    },
];

export const QUEST_TAB_LABELS: Record<QuestHomeTab, string> = {
    [QuestHomeTab.ALL]: "All Quests",
    [QuestHomeTab.CLAIMED]: "Claimed Quests",
    [QuestHomeTab.PREVIEW_TOOL]: "Preview Tool",
};

// Reward type enum matching Discord module 440703
export const RewardType = {
    REWARD_CODE: 1,
    IN_GAME: 2,
    COLLECTIBLE: 3,
    VIRTUAL_CURRENCY: 4,
    FRACTIONAL_PREMIUM: 5,
} as const;

// Quest CTA state machine matching Discord module 79545.UA
export const QuestState = {
    UNENROLLED: 0,
    ENROLLED: 1,
    INCOMPLETE: 2,
    COMPLETED: 3,
    CLAIMED: 4,
    EXPIRED: 5,
    EXPIRED_CLAIMABLE: 6,
    EXPIRED_CLAIMED: 7,
} as const;

export const QuestSurface = {
    QUEST_BAR_FOOTER: 1,
    QUEST_HOME_TILE_FOOTER: 2,
    QUEST_EMBED: 3,
    ACTIVITY_PANEL: 4,
    VOICE_CALL_HEADER: 5,
    QUEST_HOME_TILE_V2_FOOTER: 6,
    QUEST_HOME_SERIES_SHELF_TILE: 7,
} as const;

const IN_GAME_TASKS = new Set([
    "ACHIEVEMENT_IN_GAME",
]);

export function getQuestTasks(quest: any): Record<string, any> {
    return quest?.config?.taskConfigV2?.tasks
        ?? quest?.config?.taskConfig?.tasks
        ?? {};
}

export function getQuestRewards(quest: any): any[] {
    return quest?.config?.rewardsConfig?.rewards ?? [];
}

export function isQuestExpired(quest: any): boolean {
    const expiresAt = quest?.config?.expiresAt;
    if (!expiresAt) return false;
    return new Date(expiresAt).valueOf() <= Date.now();
}

export function isRewardsExpired(quest: any): boolean {
    const rewardsExpireAt = quest?.config?.rewardsConfig?.rewardsExpireAt;
    if (!rewardsExpireAt) return false;
    return new Date(rewardsExpireAt).valueOf() <= Date.now();
}

export function isQuestCompletedUnclaimed(quest: any): boolean {
    const us = quest?.userStatus;
    return us != null && us.completedAt != null && us.claimedAt == null;
}

export function isWithinExpiredClaimableWindow(quest: any): boolean {
    if (!isQuestExpired(quest)) return false;
    const expiresAt = quest?.config?.expiresAt;
    if (!expiresAt) return false;
    const cutoff = Date.now() - EXPIRED_CLAIMABLE_WINDOW_MS;
    return new Date(expiresAt).valueOf() > cutoff;
}

export function isVideoQuest(quest: any): boolean {
    const tasks = getQuestTasks(quest);
    return tasks.WATCH_VIDEO != null || tasks.WATCH_VIDEO_ON_MOBILE != null;
}

export function isDesktopVideoQuest(quest: any): boolean {
    const tasks = getQuestTasks(quest);
    return tasks.WATCH_VIDEO != null;
}

export function isMobileOnlyVideoQuest(quest: any): boolean {
    const tasks = getQuestTasks(quest);
    return tasks.WATCH_VIDEO_ON_MOBILE != null && tasks.WATCH_VIDEO == null;
}

export function isActivityQuest(quest: any): boolean {
    const tasks = getQuestTasks(quest);
    return tasks.PLAY_ACTIVITY != null;
}

export function isAchievementInActivityQuest(quest: any): boolean {
    const tasks = getQuestTasks(quest);
    return tasks.ACHIEVEMENT_IN_ACTIVITY != null;
}

export function isAchievementInPlatformQuest(quest: any): boolean {
    const tasks = getQuestTasks(quest);
    return tasks.ACHIEVEMENT_IN_PLATFORM != null;
}

export function isConsoleQuest(quest: any): boolean {
    const tasks = getQuestTasks(quest);
    return tasks.PLAY_ON_XBOX != null || tasks.PLAY_ON_PLAYSTATION != null;
}

export function isGameQuest(quest: any): boolean {
    const tasks = getQuestTasks(quest);
    return (
        tasks.PLAY_ON_DESKTOP != null ||
        tasks.STREAM_ON_DESKTOP != null ||
        tasks.PLAY_ON_XBOX != null ||
        tasks.PLAY_ON_PLAYSTATION != null ||
        Object.keys(tasks).some(k => IN_GAME_TASKS.has(k))
    );
}

export function isExperienceQuest(quest: any): boolean {
    const tasks = getQuestTasks(quest);
    return tasks.PLAY_ACTIVITY != null || tasks.ACHIEVEMENT_IN_ACTIVITY != null;
}

export function isPlayQuest(quest: any): boolean {
    return isGameQuest(quest) || isExperienceQuest(quest);
}

export function isVirtualCurrencyReward(quest: any): boolean {
    return getQuestRewards(quest).some(r => r?.type === RewardType.VIRTUAL_CURRENCY);
}

export function isCollectibleReward(quest: any): boolean {
    return getQuestRewards(quest).some(r => r?.type === RewardType.COLLECTIBLE);
}

export function isInGameOrCodeReward(quest: any): boolean {
    return getQuestRewards(quest).some(
        r => r?.type === RewardType.IN_GAME || r?.type === RewardType.REWARD_CODE
    );
}

export function isFractionalPremiumReward(quest: any): boolean {
    return getQuestRewards(quest).some(r => r?.type === RewardType.FRACTIONAL_PREMIUM);
}

export function isShareableQuest(quest: any): boolean {
    return quest?.config?.sharePolicy !== "not_shareable";
}

export function matchesTaskFilter(quest: any, filter: string): boolean {
    switch (filter) {
        case QuestTaskFilter.VIDEO:
            return isVideoQuest(quest);
        case QuestTaskFilter.GAME:
            return isGameQuest(quest);
        case QuestTaskFilter.EXPERIENCE:
            return isExperienceQuest(quest);
        case QuestTaskFilter.PLAY:
            return isPlayQuest(quest);
        default:
            return false;
    }
}

export function matchesRewardFilter(quest: any, filter: string): boolean {
    switch (filter) {
        case QuestRewardFilter.VIRTUAL_CURRENCY:
            return isVirtualCurrencyReward(quest);
        case QuestRewardFilter.COLLECTIBLE:
            return isCollectibleReward(quest);
        case QuestRewardFilter.IN_GAME:
            return isInGameOrCodeReward(quest);
        default:
            return false;
    }
}

/**
 * Filter combination predicate:
 * - Reward & Quest Type: AND across groups, OR within each group.
 * - Status: "Completed" controls completed & unclaimed quests; "Claimed" controls claimed quests.
 *   Both are checked by default so unchecking hides that status.
 */
export function filterQuests(quests: any[], filters: QuestFilterEntry[]): any[] {
    const showCompleted = filters.some(
        f => f.group === "status" && f.filter === QuestStatusFilter.COMPLETED
    );
    const showClaimed = filters.some(
        f => f.group === "status" && f.filter === QuestStatusFilter.CLAIMED
    );

    const grouped: Record<string, QuestFilterEntry[]> = {};
    for (const entry of filters) {
        if (entry.group === "status") continue;
        if (!grouped[entry.group]) grouped[entry.group] = [];
        grouped[entry.group].push(entry);
    }

    return quests.filter(quest => {
        const isClaimed = quest?.userStatus?.claimedAt != null;
        const isCompletedUnclaimed = isQuestCompletedUnclaimed(quest);
        if (isClaimed && !showClaimed) return false;
        if (isCompletedUnclaimed && !showCompleted) return false;

        return Object.entries(grouped).every(([group, groupFilters]) => {
            if (groupFilters.length === 0) return true;
            const pred = group === "task" ? matchesTaskFilter : matchesRewardFilter;
            return groupFilters.some(item => pred(quest, item.filter));
        });
    });
}

export function countActiveFilterDifferences(filters: QuestFilterEntry[]): number {
    const nonStatusCount = filters.filter(f => f.group !== "status").length;
    const hideCompleted = !filters.some(
        f => f.group === "status" && f.filter === QuestStatusFilter.COMPLETED
    );
    const hideClaimed = !filters.some(
        f => f.group === "status" && f.filter === QuestStatusFilter.CLAIMED
    );
    return nonStatusCount + (hideCompleted ? 1 : 0) + (hideClaimed ? 1 : 0);
}

/**
 * Formats seconds cleanly for video quest buttons:
 * e.g. 61 -> "1m 1s", 60 -> "1m", 29 -> "29s", 161 -> "2m 41s".
 */
export function formatVideoDuration(seconds: number): string {
    const total = Math.max(0, Math.ceil(seconds));
    const mins = Math.floor(total / 60);
    const rem = total % 60;
    if (mins > 0 && rem > 0) return `${mins}m ${rem}s`;
    if (mins > 0) return `${mins}m`;
    return `${rem}s`;
}

/**
 * Returns the exact button label for unenrolled or in-progress video quests,
 * or null if not an active video quest.
 */
export function getVideoQuestButtonLabel(quest: any): string | null {
    if (!isVideoQuest(quest)) return null;
    if (quest?.userStatus?.completedAt != null || quest?.userStatus?.claimedAt != null) return null;

    const tasks = getQuestTasks(quest);
    const task: any = tasks.WATCH_VIDEO ?? tasks.WATCH_VIDEO_ON_MOBILE;
    const target = Number(task?.target ?? 0);
    if (target <= 0) return null;

    const enrolled = quest?.userStatus?.enrolledAt != null;
    if (!enrolled) {
        return `Watch ${formatVideoDuration(target)}`;
    }

    const progress = Number(
        quest?.userStatus?.progress?.[task.type]?.value
        ?? quest?.userStatus?.streamProgressSeconds
        ?? 0
    );
    const remaining = Math.max(0, target - progress);
    return `Resume ${formatVideoDuration(remaining)}`;
}

/**
 * String comparator matching Discord's `eh(a, b, dir)`:
 * dir === 0 -> descending, dir === 1 -> ascending.
 */
export function compareDateStrings(a: string | null | undefined, b: string | null | undefined, dir: 0 | 1): number {
    const sa = a ?? "";
    const sb = b ?? "";
    return sa.localeCompare(sb) * (dir === 0 ? -1 : 1);
}

function isStaleEnrolled(quest: any, thresholdMs: number): boolean {
    const enrolledAt = quest?.userStatus?.enrolledAt;
    const completedAt = quest?.userStatus?.completedAt;
    if (enrolledAt == null || completedAt != null) return false;
    return Date.now() - new Date(enrolledAt).getTime() > thresholdMs;
}

/**
 * Exact `SUGGESTED` comparator from Discord module 859799 (`el`).
 */
export function compareSuggested(
    a: any,
    b: any,
    heroQuestIds: Set<string>,
    isQuestHomeHeroShelfEnabled = false
): number {
    const aPinned = a.id === QUEST_HOME_PINNED_QUEST_ID && a.userStatus?.completedAt == null;
    const bPinned = b.id === QUEST_HOME_PINNED_QUEST_ID && b.userStatus?.completedAt == null;
    if (aPinned !== bPinned) return aPinned ? -1 : 1;

    const active = !isQuestExpired(a);
    const aClaimed = a.userStatus?.claimedAt != null;
    const bClaimed = b.userStatus?.claimedAt != null;
    const aEnrolled = a.userStatus?.enrolledAt != null;
    const bEnrolled = b.userStatus?.enrolledAt != null;
    const aStale = isStaleEnrolled(a, STALE_ENROLLED_THRESHOLD_MS);
    const bStale = isStaleEnrolled(b, STALE_ENROLLED_THRESHOLD_MS);

    if (active) {
        if (heroQuestIds.size > 0 && !isQuestHomeHeroShelfEnabled) {
            const aHero = heroQuestIds.has(a.id);
            const bHero = heroQuestIds.has(b.id);
            if (aHero || bHero) return aHero ? -1 : 1;
        }
        if (aStale !== bStale && (aStale || bStale)) return aStale ? 1 : -1;
        if (aClaimed !== bClaimed) return aClaimed ? 1 : -1;
        if (aEnrolled !== bEnrolled) return aEnrolled ? -1 : 1;
        return compareDateStrings(a.config?.expiresAt, b.config?.expiresAt, 1);
    }

    if (aClaimed !== bClaimed) return aClaimed ? -1 : 1;
    if (aEnrolled !== bEnrolled) return aEnrolled ? -1 : 1;
    return compareDateStrings(a.config?.expiresAt, b.config?.expiresAt, 0);
}

export function compareMostRecent(a: any, b: any): number {
    return compareDateStrings(a.config?.startsAt, b.config?.startsAt, 0);
}

export function compareRecentlyEnrolled(a: any, b: any): number {
    const aEnrolled = a.userStatus?.enrolledAt;
    const bEnrolled = b.userStatus?.enrolledAt;
    if (aEnrolled == null && bEnrolled == null) {
        return compareDateStrings(a.config?.expiresAt, b.config?.expiresAt, 0);
    }
    if (aEnrolled != null && bEnrolled == null) return -1;
    if (aEnrolled == null && bEnrolled != null) return 1;
    return compareDateStrings(aEnrolled, bEnrolled, 0);
}

export function compareExpiringSoon(a: any, b: any): number {
    return compareDateStrings(a.config?.expiresAt, b.config?.expiresAt, 1);
}

/**
 * Exact sorting pipeline from Discord module 859799 (`eA`):
 * Non-expired quests ALWAYS sort before expired quests regardless of sort method.
 */
export function sortQuests(
    quests: any[],
    sortMethod: QuestSortMethod,
    heroQuestIds: Set<string> = new Set()
): any[] {
    const copy = [...quests];
    copy.sort((a, b) => {
        const aActive = !isQuestExpired(a);
        const bActive = !isQuestExpired(b);
        if (aActive !== bActive) return aActive ? -1 : 1;

        switch (sortMethod) {
            case QuestSortMethod.MOST_RECENT:
                return compareMostRecent(a, b);
            case QuestSortMethod.RECENTLY_ENROLLED:
                return compareRecentlyEnrolled(a, b);
            case QuestSortMethod.EXPIRING_SOON:
                return compareExpiringSoon(a, b);
            case QuestSortMethod.SUGGESTED:
            default:
                return compareSuggested(a, b, heroQuestIds);
        }
    });
    return copy;
}

/**
 * Full visibility + filter + sort pipeline for the "All Quests" tab.
 * Drops expired quests unless completed and unclaimed (per 859799 `em`).
 */
export function getVisibleAllQuests(
    quests: any[],
    sortMethod: QuestSortMethod,
    filters: QuestFilterEntry[],
    heroQuestIds: Set<string> = new Set(),
    removeExpired = true
): any[] {
    const filtered = filterQuests(quests, filters);
    const sorted = sortQuests(filtered, sortMethod, heroQuestIds);
    if (!removeExpired) return sorted;
    return sorted.filter(q => !isQuestExpired(q) || isQuestCompletedUnclaimed(q));
}

/**
 * Claimed tab ordering (per `957664` `n5`): descending by `claimedAt`.
 */
export function getClaimedQuestsSorted(claimedQuests: any[]): any[] {
    return [...claimedQuests]
        .filter(q => q?.userStatus?.claimedAt != null)
        .sort((a, b) => compareDateStrings(a.userStatus?.claimedAt, b.userStatus?.claimedAt, 0));
}

export function getQuestProgressPercent(quest: any): number {
    if (quest?.userStatus?.completedAt != null) return 1;
    const tasks = getQuestTasks(quest);
    const taskList = Object.values(tasks);
    if (taskList.length === 0) return 0;

    const task: any = tasks.WATCH_VIDEO
        ?? tasks.WATCH_VIDEO_ON_MOBILE
        ?? tasks.PLAY_ON_DESKTOP
        ?? tasks.PLAY_ACTIVITY
        ?? tasks.STREAM_ON_DESKTOP
        ?? taskList[0];

    const target = Number(task?.target ?? 0);
    if (target <= 0) return 0;

    const rawVal = Number(
        quest?.userStatus?.progress?.[task.type]?.value
        ?? quest?.userStatus?.streamProgressSeconds
        ?? 0
    );
    return Math.max(0, Math.min(rawVal / target, 1));
}

export function getQuestState(quest: any): number {
    const enrolled = quest?.userStatus?.enrolledAt != null;
    const completed = quest?.userStatus?.completedAt != null;
    const claimed = quest?.userStatus?.claimedAt != null;
    const hasProgress = getQuestProgressPercent(quest) > 0;

    if (isQuestExpired(quest)) {
        if (claimed) return QuestState.EXPIRED_CLAIMED;
        if (enrolled && !completed && isAchievementInPlatformQuest(quest) && !isRewardsExpired(quest)) {
            return QuestState.ENROLLED;
        }
        if (isWithinExpiredClaimableWindow(quest) && completed) {
            return QuestState.EXPIRED_CLAIMABLE;
        }
        return QuestState.EXPIRED;
    }

    if (claimed) return QuestState.CLAIMED;
    if (enrolled && completed) return QuestState.COMPLETED;
    if (enrolled && hasProgress) return QuestState.INCOMPLETE;
    return enrolled ? QuestState.ENROLLED : QuestState.UNENROLLED;
}

export function formatShortEndDate(isoDate: string | null | undefined, locale?: string): string {
    if (!isoDate) return "";
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return "";
    try {
        return d.toLocaleDateString(locale || undefined, { month: "2-digit", day: "2-digit" });
    } catch {
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        return `${m}/${day}`;
    }
}

export function parseFilterParam(raw: string): QuestFilterEntry | null {
    if ((Object.values(QuestTaskFilter) as string[]).includes(raw)) {
        return { group: "task", filter: raw as QuestTaskFilter };
    }
    if ((Object.values(QuestRewardFilter) as string[]).includes(raw)) {
        return { group: "reward", filter: raw as QuestRewardFilter };
    }
    return null;
}

export function readQuestHomeUrlState(search: string): {
    tab: QuestHomeTab;
    sort: QuestSortMethod;
    filters: QuestFilterEntry[];
} {
    const params = new URLSearchParams(search);
    const rawTab = params.get("tab");
    const tab = (Object.values(QuestHomeTab) as string[]).includes(rawTab ?? "")
        ? (rawTab as QuestHomeTab)
        : QuestHomeTab.ALL;

    const rawSort = params.get("sort");
    const sort = (Object.values(QuestSortMethod) as string[]).includes(rawSort ?? "")
        ? (rawSort as QuestSortMethod)
        : DEFAULT_SORT_METHOD;

    const rawFilter = params.get("filter") ?? "";
    const parsedFilters = rawFilter
        .split(",")
        .map(s => s.trim())
        .filter(Boolean)
        .map(parseFilterParam)
        .filter((f): f is QuestFilterEntry => f !== null);

    const hideSet = new Set(
        (params.get("hide") ?? "")
            .split(",")
            .map(s => s.trim().toLowerCase())
            .filter(Boolean)
    );
    const filters: QuestFilterEntry[] = [...parsedFilters];
    if (!hideSet.has("completed")) {
        filters.push({ group: "status", filter: QuestStatusFilter.COMPLETED });
    }
    if (!hideSet.has("claimed")) {
        filters.push({ group: "status", filter: QuestStatusFilter.CLAIMED });
    }

    return { tab, sort, filters };
}

export function writeQuestHomeUrlState(
    tab: QuestHomeTab,
    sort: QuestSortMethod,
    filters: QuestFilterEntry[]
): void {
    try {
        const url = new URL(window.location.href);
        if (tab === QuestHomeTab.ALL) url.searchParams.delete("tab");
        else url.searchParams.set("tab", tab);

        if (sort === DEFAULT_SORT_METHOD) url.searchParams.delete("sort");
        else url.searchParams.set("sort", sort);

        const nonStatus = filters.filter(f => f.group !== "status");
        if (nonStatus.length === 0) url.searchParams.delete("filter");
        else url.searchParams.set("filter", nonStatus.map(f => f.filter).join(","));

        const hidden: string[] = [];
        if (!filters.some(f => f.group === "status" && f.filter === QuestStatusFilter.COMPLETED)) {
            hidden.push("completed");
        }
        if (!filters.some(f => f.group === "status" && f.filter === QuestStatusFilter.CLAIMED)) {
            hidden.push("claimed");
        }
        if (hidden.length === 0) url.searchParams.delete("hide");
        else url.searchParams.set("hide", hidden.join(","));

        window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    } catch {
        // Ignore history restrictions
    }
}

export function buildDirectQuestAssetUrl(
    quest: any,
    assetPath: string | null | undefined,
    theme: "dark" | "light" = "dark"
): string | null {
    if (!assetPath) return null;
    if (assetPath.startsWith("blob:") || assetPath.startsWith("http://") || assetPath.startsWith("https://")) {
        return assetPath;
    }
    const base = "https://cdn.discordapp.com/";
    if (assetPath.includes("/")) return `${base}${assetPath}`;
    return `${base}quests/${quest.id}/${theme}/${assetPath}`;
}

export function getQuestRewardLabel(quest: any): string {
    const reward = getQuestRewards(quest)[0];
    if (!reward) return "";
    if (reward.type === RewardType.VIRTUAL_CURRENCY) {
        const qty = reward.orbQuantity ?? 0;
        return `${qty} Orbs`;
    }
    return reward.messages?.name ?? "";
}

export function getQuestOrbQuantity(quest: any): number | null {
    const reward = getQuestRewards(quest).find(r => r?.type === RewardType.VIRTUAL_CURRENCY);
    return reward?.orbQuantity ?? null;
}

export const DEFAULT_ORBS_HERO_WEBM =
    "https://cdn.discordapp.com/assets/content/fbd6cf99b9be35ba1d953fd30b81a35c9bd8edf7808b576ef6fc7c65cbc1d9a6.webm";
export const DEFAULT_ORBS_HERO_MP4 =
    "https://cdn.discordapp.com/assets/content/529e0aea2b87be4a587568435eaac176bf71b8dd46035db9c88acdee11187eb8.mp4";
export const ORBS_TERMS_URL = "https://discord.com/terms/orbs";
