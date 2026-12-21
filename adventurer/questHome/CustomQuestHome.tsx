import { React } from "@webpack/common";
import {
    copyQuestShareLink,
    dismissQuestContent,
    enrollAndOpenVideoQuest,
    enrollInQuest,
    fetchCurrentQuests,
    getNativeBalanceWidgetMenu,
    getNativeQuestActionsMenu,
    getNativeQuestTileCTA,
    getQuestAssetUrl,
    getVirtualCurrencyStore,
    launchQuestActivity,
    LocaleStore,
    openClaimOrRewardModal,
    openGameLink,
    openOrbsShop,
    openVideoQuestModal,
    QuestStore,
    resizeAssetUrl,
} from "./discordQuestModules";
import {
    countActiveFilterDifferences,
    DEFAULT_QUEST_FILTERS,
    formatShortEndDate,
    getQuestOrbQuantity,
    getQuestProgressPercent,
    getQuestRewardLabel,
    getQuestState,
    getQuestTasks,
    getVideoQuestButtonLabel,
    getVisibleAllQuests,
    isActivityQuest,
    isDesktopVideoQuest,
    isShareableQuest,
    isVideoQuest,
    isVirtualCurrencyReward,
    QUEST_FILTER_GROUPS,
    QUEST_SORT_LABELS,
    QUEST_SORT_OPTIONS,
    QuestFilterEntry,
    QuestHomeTab,
    QuestSortMethod,
    QuestState,
    QuestSurface,
    readQuestHomeUrlState,
    writeQuestHomeUrlState,
} from "./questHomeLogic";

const QUEST_HOME_DESKTOP_CONTENT = 11;

interface CustomQuestHomeProps {
    topLevelRoute?: boolean;
    NativeQuestHome?: React.ComponentType<any>;
}

function QuestsHeaderIcon() {
    return (
        <svg aria-hidden="true" role="img" xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" viewBox="0 0 24 24">
            <path
                fill="currentColor"
                d="M7.5 21.7a8.95 8.95 0 0 1 9 0 1 1 0 0 0 1-1.73c-.6-.35-1.24-.64-1.9-.87.54-.3 1.05-.65 1.52-1.07a3.98 3.98 0 0 0 5.49-1.8.77.77 0 0 0-.24-.95 3.98 3.98 0 0 0-2.02-.76A4 4 0 0 0 23 10.47a.76.76 0 0 0-.71-.71 4.06 4.06 0 0 0-1.6.22 3.99 3.99 0 0 0 .54-5.35.77.77 0 0 0-.95-.24c-.75.36-1.37.95-1.77 1.67V6a4 4 0 0 0-4.9-3.9.77.77 0 0 0-.6.72 4 4 0 0 0 3.7 4.17c.89 1.3 1.3 2.95 1.3 4.51 0 3.66-2.75 6.5-6 6.5s-6-2.84-6-6.5c0-1.56.41-3.21 1.3-4.51A4 4 0 0 0 11 2.82a.77.77 0 0 0-.6-.72 4.01 4.01 0 0 0-4.9 3.96A4.02 4.02 0 0 0 3.73 4.4a.77.77 0 0 0-.95.24 3.98 3.98 0 0 0 .55 5.35 4 4 0 0 0-1.6-.22.76.76 0 0 0-.72.71l-.01.28a4 4 0 0 0 2.65 3.77c-.75.06-1.45.33-2.02.76-.3.22-.4.62-.24.95a4 4 0 0 0 5.49 1.8c.47.42.98.78 1.53 1.07-.67.23-1.3.52-1.91.87a1 1 0 1 0 1 1.73Z"
            />
        </svg>
    );
}

function ChevronDownIcon({ className }: { className?: string }) {
    return (
        <svg className={className} aria-hidden="true" role="img" width="16" height="16" fill="none" viewBox="0 0 24 24">
            <path fill="currentColor" d="M3.3 8.3a1 1 0 0 1 1.4 0l7.3 7.29 7.3-7.3a1 1 0 1 1 1.4 1.42l-8 8a1 1 0 0 1-1.4 0l-8-8a1 1 0 0 1 0-1.42Z" />
        </svg>
    );
}

function FiltersIcon({ className }: { className?: string }) {
    return (
        <svg className={className} aria-hidden="true" role="img" width="16" height="16" fill="none" viewBox="0 0 24 24">
            <path
                fill="currentColor"
                d="M22 5a1 1 0 0 1-1 1h-8.2a2.5 2.5 0 1 1 0-2H21a1 1 0 0 1 1 1ZM6 5c0 .34.04.67.11 1H3a1 1 0 0 1 0-2h3.11A4.5 4.5 0 0 0 6 5ZM22 19a1 1 0 0 1-1 1h-8.2a2.5 2.5 0 1 1 0-2H21a1 1 0 0 1 1 1ZM6 19c0 .34.04.67.11 1H3a1 1 0 1 1 0-2h3.11A4.5 4.5 0 0 0 6 19ZM21 13a1 1 0 1 0 0-2h-3.2a2.5 2.5 0 1 0 0 2H21ZM11.11 13a4.5 4.5 0 0 1 0-2H3a1 1 0 1 0 0 2h8.11Z"
            />
        </svg>
    );
}

function PlayIcon({ className }: { className?: string }) {
    return (
        <svg className={className} aria-hidden="true" role="img" width="24" height="24" fill="none" viewBox="0 0 24 24">
            <path
                fill="currentColor"
                d="M9.25 3.35C7.87 2.45 6 3.38 6 4.96v14.08c0 1.58 1.87 2.5 3.25 1.61l10.85-7.04a1.9 1.9 0 0 0 0-3.22L9.25 3.35Z"
            />
        </svg>
    );
}

function MoreActionsIcon({ className }: { className?: string }) {
    return (
        <svg className={className} aria-hidden="true" role="img" width="24" height="24" fill="none" viewBox="0 0 24 24">
            <path
                fill="currentColor"
                fillRule="evenodd"
                d="M4 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm10-2a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm8 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z"
                clipRule="evenodd"
            />
        </svg>
    );
}

function VerifiedBadgeIcon() {
    return (
        <div className="flowerStarContainer_d3vyhc verifiedIcon_CXA5dw" style={{ width: 16, height: 16 }}>
            <svg aria-label="Verified" className="flowerStar_d3vyhc" aria-hidden="false" role="img" width="16" height="16" viewBox="0 0 16 16">
                <path
                    fill="var(--green-360)"
                    fillRule="evenodd"
                    clipRule="evenodd"
                    d="M5.52995 0.431867C6.27995 0.181867 7.2 1.23199 8 1.23199C8.8 1.23199 9.75007 0.231867 10.4701 0.431867C11.19 0.631965 11.38 2.07173 12 2.52171C12.62 2.9717 14.0003 2.70184 14.4603 3.32184C14.9199 3.94191 14.2303 5.16178 14.4603 5.91169C14.6903 6.66159 15.9998 7.21166 16 8.00153C16 8.79146 14.72 9.38146 14.4798 10.0914C14.2398 10.8014 14.9198 12.0919 14.4798 12.6819C14.0397 13.2716 12.6401 13.0321 12.0202 13.482C11.4002 13.932 11.2298 15.3219 10.4798 15.5719C9.72987 15.8216 8.80967 14.7717 8.00973 14.7717C7.2098 14.7719 6.25964 15.7718 5.53971 15.5719C4.81995 15.3716 4.61982 13.9321 4 13.482C3.38 13.032 1.99971 13.3019 1.53971 12.6819C1.07975 12.0619 1.76971 10.8414 1.53971 10.0914C1.30939 9.34159 0 8.79139 0 8.00153C0.000177681 7.21159 1.2802 6.62163 1.52018 5.91169C1.76012 5.20167 1.08021 3.91183 1.52018 3.32184C1.96018 2.73184 3.36999 3.0017 4 2.52171C4.62997 2.04173 4.78003 0.681954 5.52995 0.431867Z"
                />
            </svg>
            <div className="childContainer_d3vyhc">
                <svg aria-hidden="true" role="img" xmlns="http://www.w3.org/2000/svg" width="13" height="13" fill="none" viewBox="0 0 24 24">
                    <path
                        fill="var(--white)"
                        fillRule="evenodd"
                        d="M19.06 6.94a1.5 1.5 0 0 1 0 2.12l-8 8a1.5 1.5 0 0 1-2.12 0l-4-4a1.5 1.5 0 0 1 2.12-2.12L10 13.88l6.94-6.94a1.5 1.5 0 0 1 2.12 0Z"
                        clipRule="evenodd"
                    />
                </svg>
            </div>
        </div>
    );
}

function OrbsBalanceIcon({ className }: { className?: string }) {
    return (
        <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                d="M11.75 7.57a5.12 5.12 0 0 1-3.86 3.87.42.42 0 0 0 0 .82 5.1 5.1 0 0 1 3.86 3.86.42.42 0 0 0 .81 0 5.12 5.12 0 0 1 3.87-3.86.42.42 0 0 0 0-.82 5.15 5.15 0 0 1-3.87-3.86.42.42 0 0 0-.81-.01Z"
                fill="currentColor"
            />
            <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M11.64.22c.3-.12.62-.12.91 0l7.49 3.1c.29.12.52.35.64.64l3.1 7.49c.12.29.12.62 0 .9l-3.1 7.5c-.12.28-.35.51-.64.63l-7.49 3.1c-.29.13-.62.13-.9 0l-7.5-3.1c-.28-.12-.52-.35-.64-.64l-3.1-7.48c-.12-.3-.12-.62 0-.91l3.1-7.49c.12-.29.36-.52.65-.64l7.48-3.1ZM20.6 11.5 12.5 3.4a.56.56 0 0 0-.8 0l-8.1 8.1a.56.56 0 0 0 0 .8l8.1 8.1c.22.22.57.22.8 0l8.1-8.1a.56.56 0 0 0 0-.8Zm-8.85-3.94a5.12 5.12 0 0 1-3.86 3.87.42.42 0 0 0 0 .82 5.1 5.1 0 0 1 3.86 3.86.42.42 0 0 0 .81 0 5.12 5.12 0 0 1 3.87-3.86.42.42 0 0 0 0-.82 5.15 5.15 0 0 1-3.87-3.86.42.42 0 0 0-.81-.01Z"
                fill="currentColor"
            />
        </svg>
    );
}

function NitroWheelIcon({ className }: { className?: string }) {
    return (
        <svg className={className} xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                fill="currentColor"
                d="M16.23 12c0 1.29-.95 2.25-2.22 2.25A2.18 2.18 0 0 1 11.8 12c0-1.29.95-2.25 2.22-2.25 1.27 0 2.22.96 2.22 2.25ZM23 12c0 5.01-4 9-8.99 9a8.93 8.93 0 0 1-8.75-6.9H3.34l-.9-4.2H5.3c.26-.96.68-1.89 1.21-2.7H1.89L1 3h12.74C19.13 3 23 6.99 23 12Zm-4.26 0c0-2.67-2.1-4.8-4.73-4.8A4.74 4.74 0 0 0 9.28 12c0 2.67 2.1 4.8 4.73 4.8a4.74 4.74 0 0 0 4.73-4.8Z"
            />
        </svg>
    );
}

function CheckIcon() {
    return (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
                fill="currentColor"
                fillRule="evenodd"
                d="M21.7 5.3a1 1 0 0 1 0 1.4l-12 12a1 1 0 0 1-1.4 0l-6-6a1 1 0 1 1 1.4-1.4L9 16.58l11.3-11.3a1 1 0 0 1 1.4 0Z"
                clipRule="evenodd"
            />
        </svg>
    );
}

function useQuestStoreSnapshot() {
    const [tick, setTick] = React.useState(0);

    React.useEffect(() => {
        const bump = () => setTick(t => t + 1);
        const stores = [QuestStore, getVirtualCurrencyStore()].filter(Boolean);
        for (const store of stores) {
            store.addChangeListener?.(bump);
        }
        return () => {
            for (const store of stores) {
                store.removeChangeListener?.(bump);
            }
        };
    }, []);

    return React.useMemo(() => {
        const questsMap: Map<string, any> | undefined = QuestStore?.quests;
        const claimedMap: Map<string, any> | undefined = QuestStore?.claimedQuests;
        const quests = questsMap ? [...questsMap.values()] : [];
        const claimedQuests = claimedMap ? [...claimedMap.values()] : [];
        const vcStore = getVirtualCurrencyStore();
        const balance: number | null = vcStore?.balance ?? null;
        const isFetchingCurrentQuests = Boolean(QuestStore?.isFetchingCurrentQuests);
        const isFetchingClaimedQuests = Boolean(QuestStore?.isFetchingClaimedQuests);
        return {
            tick,
            quests,
            claimedQuests,
            balance,
            isFetchingCurrentQuests,
            isFetchingClaimedQuests,
        };
    }, [tick]);
}

function useOutsideClick(ref: React.RefObject<HTMLElement | null>, active: boolean, onClose: () => void) {
    React.useEffect(() => {
        if (!active) return;
        const handler = (e: MouseEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) {
                onClose();
            }
        };
        document.addEventListener("mousedown", handler);
        return () => document.removeEventListener("mousedown", handler);
    }, [ref, active, onClose]);
}

function OrbsHeaderWidget({ balance }: { balance: number | null }) {
    const NativeBalanceWidget = React.useMemo(() => getNativeBalanceWidgetMenu(), []);
    if (NativeBalanceWidget) {
        return (
            <NativeBalanceWidget
                analyticsPage="Global Discovery Quests"
                cardAlignment="end"
                ctaText="Explore Orbs Shop"
                ctaOnClick={() => openOrbsShop("ORBS_BALANCE_MENU")}
            />
        );
    }

    return (
        <div className="container_CHR0Z4 visible_CHR0Z4">
            <div
                className="clickable_0XT54_"
                aria-expanded="false"
                aria-haspopup="dialog"
                aria-label={`Orbs balance: ${balance ?? 0} orbs`}
                id="balance-widget-pill"
                role="button"
                tabIndex={0}
                onClick={() => openOrbsShop("ORBS_BALANCE_MENU")}
                onKeyDown={e => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openOrbsShop("ORBS_BALANCE_MENU");
                    }
                }}
            >
                <span className="container_0XT54_ default_0XT54_">
                    <div className="orbsLottieContainer_0XT54_">
                        <OrbsBalanceIcon className="orbsLottie_0XT54_" />
                    </div>
                    <span className="balanceCounterText_yIKdvW balanceCounterTextRightAlign_yIKdvW balanceCounterMarginRightAlign_yIKdvW">
                        {balance ?? 0}
                    </span>
                </span>
            </div>
        </div>
    );
}

function FallbackQuestActionsButton({ quest }: { quest: any }) {
    const [open, setOpen] = React.useState(false);
    const ref = React.useRef<HTMLDivElement | null>(null);
    useOutsideClick(ref, open, () => setOpen(false));

    const shareable = isShareableQuest(quest);
    const ctaLabel = quest?.config?.ctaConfig?.buttonLabel || "Learn More";

    return (
        <div ref={ref} className="adv-qh-popout-anchor">
            <div
                className="utilButtonWrapper_CXA5dw"
                aria-expanded={open}
                aria-label="Actions"
                role="button"
                tabIndex={0}
                onClick={e => {
                    e.stopPropagation();
                    setOpen(v => !v);
                }}
                onKeyDown={e => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        setOpen(v => !v);
                    }
                }}
            >
                <MoreActionsIcon className="utilButtonIcon_CXA5dw" />
            </div>
            {open && (
                <div className="adv-qh-popout" role="menu" aria-label="Quest Actions">
                    <button
                        type="button"
                        className="adv-qh-popout-item"
                        onClick={() => {
                            setOpen(false);
                            openGameLink(quest);
                        }}
                    >
                        <span>{ctaLabel}</span>
                    </button>
                    {shareable && (
                        <button
                            type="button"
                            className="adv-qh-popout-item"
                            onClick={() => {
                                setOpen(false);
                                copyQuestShareLink(quest.id);
                            }}
                        >
                            <span>Copy Link</span>
                        </button>
                    )}
                    <div className="adv-qh-popout-divider" />
                    <button
                        type="button"
                        className="adv-qh-popout-item"
                        onClick={() => {
                            setOpen(false);
                            dismissQuestContent(quest.id, QUEST_HOME_DESKTOP_CONTENT);
                        }}
                    >
                        <span>Hide Quest</span>
                    </button>
                </div>
            )}
        </div>
    );
}

function FallbackQuestCTA({ quest }: { quest: any }) {
    const state = getQuestState(quest);
    const videoQuest = isVideoQuest(quest);
    const activityQuest = isActivityQuest(quest);
    const [busy, setBusy] = React.useState(false);

    const handlePrimary = async () => {
        if (busy) return;
        try {
            setBusy(true);
            switch (state) {
                case QuestState.UNENROLLED: {
                    if (videoQuest) {
                        await enrollAndOpenVideoQuest(quest, {
                            questContent: QUEST_HOME_DESKTOP_CONTENT,
                            sourceQuestContent: QUEST_HOME_DESKTOP_CONTENT,
                        });
                    } else if (activityQuest) {
                        await enrollInQuest(quest.id, QUEST_HOME_DESKTOP_CONTENT);
                        const appId = getQuestTasks(quest)?.PLAY_ACTIVITY?.applications?.[0]?.id;
                        if (appId) launchQuestActivity(appId);
                    } else {
                        await enrollInQuest(quest.id, QUEST_HOME_DESKTOP_CONTENT);
                    }
                    break;
                }
                case QuestState.ENROLLED:
                case QuestState.INCOMPLETE: {
                    if (videoQuest) {
                        await openVideoQuestModal(quest, {
                            questContent: QUEST_HOME_DESKTOP_CONTENT,
                            sourceQuestContent: QUEST_HOME_DESKTOP_CONTENT,
                        });
                    } else if (activityQuest) {
                        const appId = getQuestTasks(quest)?.PLAY_ACTIVITY?.applications?.[0]?.id;
                        if (appId) launchQuestActivity(appId);
                    } else {
                        openGameLink(quest);
                    }
                    break;
                }
                case QuestState.COMPLETED:
                case QuestState.EXPIRED_CLAIMABLE: {
                    openClaimOrRewardModal(quest, QUEST_HOME_DESKTOP_CONTENT, QUEST_HOME_DESKTOP_CONTENT);
                    break;
                }
                case QuestState.CLAIMED:
                case QuestState.EXPIRED_CLAIMED: {
                    if (isVirtualCurrencyReward(quest)) {
                        openOrbsShop("QUEST_HOME_PAGE");
                    } else {
                        openClaimOrRewardModal(quest, QUEST_HOME_DESKTOP_CONTENT, QUEST_HOME_DESKTOP_CONTENT);
                    }
                    break;
                }
                default:
                    break;
            }
        } finally {
            setBusy(false);
        }
    };

    let label = "Accept Quest";
    let variant = "primary_F7qvhY";
    let disabled = false;

    switch (state) {
        case QuestState.UNENROLLED:
            label = videoQuest
                ? (getVideoQuestButtonLabel(quest) ?? "Start Video Quest")
                : activityQuest
                    ? "Start Activity"
                    : "Accept Quest";
            break;
        case QuestState.ENROLLED:
        case QuestState.INCOMPLETE:
            if (videoQuest) label = getVideoQuestButtonLabel(quest) ?? "Watch Video";
            else if (activityQuest) label = "Open Activity";
            else {
                label = "Claim Reward";
                variant = "secondary_F7qvhY";
                disabled = true;
            }
            break;
        case QuestState.COMPLETED:
        case QuestState.EXPIRED_CLAIMABLE:
            label = "Claim Reward";
            break;
        case QuestState.CLAIMED:
        case QuestState.EXPIRED_CLAIMED:
            label = isVirtualCurrencyReward(quest) ? "Explore Orbs Shop" : "View Reward";
            variant = "secondary_F7qvhY";
            break;
        case QuestState.EXPIRED:
        default:
            label = "Quest Ended";
            variant = "secondary_F7qvhY";
            disabled = true;
            break;
    }

    return (
        <div className="ctaItem_DLRZY4">
            <button
                data-mana-component="button"
                role="button"
                type="button"
                disabled={disabled || busy}
                onClick={handlePrimary}
                className={`button_F7qvhY md_F7qvhY ${variant} fullWidth_F7qvhY hasText_F7qvhY`}
            >
                <div className="buttonChildrenWrapper_F7qvhY">
                    <div className="buttonChildren_F7qvhY">
                        <span className="lineClamp1_MMUIw6 body-md/medium_RAOoio" data-text-variant="body-md/medium">
                            {busy ? "..." : label}
                        </span>
                    </div>
                </div>
            </button>
        </div>
    );
}

function getQuestDescriptionText(quest: any): string {
    const gameTitle = quest?.config?.messages?.gameTitle ?? "";
    const rewards = quest?.config?.rewardsConfig?.rewards ?? [];
    const rw = rewards[0];
    const orbQty = rw?.orbQuantity;
    const rewardWithArticle =
        orbQty != null
            ? `${orbQty} Orbs`
            : rw?.messages?.nameWithArticle || rw?.messages?.name || "a reward";

    const tasks = getQuestTasks(quest);
    const taskList = Object.values(tasks) as any[];
    if (isVideoQuest(quest)) {
        return `Watch the video to win ${rewardWithArticle}!`;
    }
    const playTask =
        tasks.PLAY_ON_DESKTOP ??
        tasks.PLAY_ACTIVITY ??
        tasks.STREAM_ON_DESKTOP ??
        tasks.PLAY_ON_XBOX ??
        tasks.PLAY_ON_PLAYSTATION ??
        taskList[0];
    const minutes = playTask?.target ? Math.max(1, Math.round(Number(playTask.target) / 60)) : 15;
    if (gameTitle) {
        return `Play ${gameTitle} for ${minutes} minutes and win ${rewardWithArticle}.`;
    }
    return `Complete the quest to win ${rewardWithArticle}.`;
}

function CustomQuestTile({ quest, position, rowIndex }: { quest: any; position: number; rowIndex: number }) {
    const NativeActionsMenu = React.useMemo(() => getNativeQuestActionsMenu(), []);
    const NativeCTA = React.useMemo(() => getNativeQuestTileCTA(), []);

    const messages = quest?.config?.messages ?? {};
    const questName = messages.questName ?? "Quest";
    const publisher = messages.gamePublisher ?? "";
    const gameTitle = messages.gameTitle ?? "";
    const locale = LocaleStore?.locale;
    const endDateStr = formatShortEndDate(quest?.config?.expiresAt, locale);

    const heroAsset = getQuestAssetUrl(quest, "hero_image", "dark");
    const heroUrl = heroAsset?.url ? resizeAssetUrl(heroAsset.url, 1320, 370) : null;
    const logoAsset = getQuestAssetUrl(quest, "logo_type", "dark");
    // Use "reward" so both Orbs animated webm and collectible mp4/webm resolve properly
    const rewardAsset = getQuestAssetUrl(quest, "reward", "dark");

    const showPlayBtn = isDesktopVideoQuest(quest);
    const firstReward = quest?.config?.rewardsConfig?.rewards?.[0];
    const orbQty = getQuestOrbQuantity(quest);
    const premiumOrbQty: number | null = firstReward?.premiumOrbQuantity ?? null;
    const showMultiplier =
        orbQty != null && premiumOrbQty != null && orbQty > 0 && premiumOrbQty > orbQty;
    const multiplierText = showMultiplier
        ? `${Math.round((premiumOrbQty! / orbQty!) * 100) / 100}x`
        : null;
    const rewardLabel = getQuestRewardLabel(quest);
    const rewardClaimHeading =
        orbQty != null
            ? null
            : `Claim ${firstReward?.messages?.nameWithArticle || rewardLabel}`;
    const descriptionText = getQuestDescriptionText(quest);

    const enrolled = quest?.userStatus?.enrolledAt != null;
    const completed = quest?.userStatus?.completedAt != null;
    const pct = getQuestProgressPercent(quest);

    const titleId = `adv-quest-title-${quest.id}`;

    const ringRadius = 37;
    const ringCircumference = 2 * Math.PI * ringRadius;
    const ringOffset = ringCircumference * (1 - Math.max(0, Math.min(pct, 1)));

    const renderRewardMedia = () => {
        if (rewardAsset?.url) {
            if (rewardAsset.isVideo) {
                return (
                    <video
                        className="adv-qh-reward-media"
                        src={rewardAsset.url}
                        autoPlay
                        muted
                        loop
                        playsInline
                    />
                );
            }
            return (
                <img
                    src={rewardAsset.url}
                    alt={rewardLabel}
                    className="adv-qh-reward-media"
                    loading="lazy"
                />
            );
        }
        return <OrbsBalanceIcon className="orbIconSVG_tXqZZW" />;
    };

    const ctaWrapperRef = React.useRef<HTMLDivElement | null>(null);
    const exactVideoLabel = React.useMemo(
        () => getVideoQuestButtonLabel(quest),
        [quest?.userStatus?.enrolledAt, quest?.userStatus?.completedAt, quest?.userStatus?.claimedAt, pct]
    );

    // Replace native "Watch 30s+" / "Resume Xm" text with exact time ("Watch 1m 1s", "Resume 1m 12s")
    // while keeping Discord's real native CTA buttons & handlers intact.
    React.useEffect(() => {
        const container = ctaWrapperRef.current;
        if (!container || !exactVideoLabel) return;

        const applyLabel = () => {
            const spans = container.querySelectorAll("button span");
            for (const el of spans) {
                const text = el.textContent?.trim() ?? "";
                if (/^(Watch|Resume)\s/i.test(text) && text !== exactVideoLabel) {
                    el.textContent = exactVideoLabel;
                }
            }
        };

        applyLabel();
        const observer = new MutationObserver(applyLabel);
        observer.observe(container, { childList: true, subtree: true, characterData: true });
        return () => observer.disconnect();
    }, [exactVideoLabel]);

    return (
        <article id={`quest-tile-${quest.id}`} aria-labelledby={titleId} className="container_bvFqCe questTile_e8rJ7m">
            <div className="container_CXA5dw">
                <div className="heroAssetWrapper_CXA5dw">
                    <div className="heroAssetCont_dBeChg heroAssetContBanner_dBeChg">
                        {heroUrl && (
                            <img
                                alt={`${questName} quest banner`}
                                className="heroAsset_dBeChg"
                                src={heroUrl}
                                loading="lazy"
                            />
                        )}
                    </div>
                </div>
                <div className="overlay_CXA5dw" />

                <div className="positionContentOverBackground_CXA5dw">
                    <div className="contents_CXA5dw">
                        <div className="topRow_CXA5dw">
                            {showPlayBtn && (
                                <>
                                    <span>
                                        <div
                                            className="utilButtonWrapper_CXA5dw"
                                            aria-label="Play"
                                            role="button"
                                            tabIndex={0}
                                            onClick={() =>
                                                openVideoQuestModal(quest, {
                                                    questContent: QUEST_HOME_DESKTOP_CONTENT,
                                                    sourceQuestContent: QUEST_HOME_DESKTOP_CONTENT,
                                                    sourceQuestContentCTA: "QUEST_HOME_TILE_HEADER_WATCH_VIDEO",
                                                })
                                            }
                                            onKeyDown={e => {
                                                if (e.key === "Enter" || e.key === " ") {
                                                    e.preventDefault();
                                                    openVideoQuestModal(quest, {
                                                        questContent: QUEST_HOME_DESKTOP_CONTENT,
                                                        sourceQuestContent: QUEST_HOME_DESKTOP_CONTENT,
                                                    });
                                                }
                                            }}
                                        >
                                            <PlayIcon className="utilButtonIcon_CXA5dw" />
                                        </div>
                                    </span>
                                    <span className="hiddenVisually_FX8kaC">Start Video Quest</span>
                                </>
                            )}

                            <div>
                                {NativeActionsMenu ? (
                                    <NativeActionsMenu
                                        quest={quest}
                                        questContent={QUEST_HOME_DESKTOP_CONTENT}
                                        questContentPosition={position}
                                        sourceQuestContent={QUEST_HOME_DESKTOP_CONTENT}
                                        hideLearnMore={true}
                                        shouldShowDisclosure={true}
                                        showShareLink={true}
                                    >
                                        {(popoutProps: any) => (
                                            <div
                                                {...popoutProps}
                                                className="utilButtonWrapper_CXA5dw"
                                                aria-label="Actions"
                                                role="button"
                                                tabIndex={0}
                                            >
                                                <MoreActionsIcon className="utilButtonIcon_CXA5dw" />
                                            </div>
                                        )}
                                    </NativeActionsMenu>
                                ) : (
                                    <FallbackQuestActionsButton quest={quest} />
                                )}
                            </div>
                        </div>

                        <div className="partnerBranding_ZlGN8U partnerBranding_CXA5dw">
                            {logoAsset?.url && (
                                <img
                                    className="partnerBrandingLogotype_ZlGN8U partnerLogotypes_CXA5dw"
                                    alt={gameTitle || publisher || questName}
                                    src={logoAsset.url}
                                    loading="lazy"
                                />
                            )}
                        </div>

                        <div className="bottomRow_CXA5dw">
                            <div className="promotedByRow_CXA5dw">
                                <span
                                    className="body-sm/medium_RAOoio promotedByCopy_CXA5dw"
                                    data-text-variant="body-sm/medium"
                                    style={{ color: "var(--text-muted)" }}
                                >
                                    Promoted by
                                </span>
                                <VerifiedBadgeIcon />
                                <span
                                    className="body-sm/medium_RAOoio promoterName_CXA5dw"
                                    data-text-variant="body-sm/medium"
                                    style={{ color: "var(--text-overlay-light)" }}
                                >
                                    {publisher}
                                </span>
                            </div>
                            {endDateStr && (
                                <div
                                    className="body-sm/medium_RAOoio expirationCopy_CXA5dw"
                                    data-text-variant="body-sm/medium"
                                    style={{ color: "var(--text-muted)" }}
                                >
                                    Ends {endDateStr}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="hintsWrapper_CXA5dw" style={{ height: 0, opacity: 0 }}>
                        <div className="hints_CXA5dw">
                            <div className="hintsContainer_CXA5dw" />
                        </div>
                    </div>
                </div>
            </div>

            <div className="container_clpvxq">
                <div className="rewardDescriptionContainer_clpvxq">
                    <div className="assetWrapper_clpvxq">
                        {enrolled ? (
                            <div className="progressWrapper_clpvxq adv-qh-progress-ring">
                                <svg className="adv-qh-progress-ring-svg" viewBox="0 0 80 80" aria-hidden="true">
                                    <circle
                                        cx="40"
                                        cy="40"
                                        r={ringRadius}
                                        fill="none"
                                        stroke="rgba(255,255,255,0.16)"
                                        strokeWidth="3.5"
                                    />
                                    <circle
                                        cx="40"
                                        cy="40"
                                        r={ringRadius}
                                        fill="none"
                                        stroke="var(--green-360, #23a559)"
                                        strokeWidth="3.5"
                                        strokeLinecap="round"
                                        strokeDasharray={ringCircumference}
                                        strokeDashoffset={ringOffset}
                                    />
                                </svg>
                                <div className="adv-qh-reward-box-ring">
                                    {renderRewardMedia()}
                                    {!completed && (
                                        <div className="adv-qh-progress-overlay" aria-hidden="true">
                                            {Math.floor(pct * 100)}%
                                        </div>
                                    )}
                                </div>
                            </div>
                        ) : (
                            <div className="adv-qh-reward-box">
                                {renderRewardMedia()}
                            </div>
                        )}
                    </div>

                    <div className="textContainer_clpvxq justifyCenter_clpvxq">
                        <div id={titleId} className="questName_clpvxq adv-qh-eyebrow">
                            {questName.toUpperCase()} QUEST
                        </div>
                        <div className="subtitleRow_clpvxq">
                            <div
                                className="header_clpvxq body-md/semibold_RAOoio adv-qh-subtitle-inline"
                                style={{ color: "var(--text-strong)" }}
                            >
                                {orbQty != null ? (
                                    <>
                                        <span>Claim</span>
                                        <OrbsBalanceIcon className="orbsBalanceIcon_clpvxq adv-qh-inline-orb" />
                                        <span>{orbQty} Orbs</span>
                                        {multiplierText && (
                                            <span className="nitroMultiplierPill_hSuDqh adv-qh-multiplier-pill">
                                                <NitroWheelIcon />
                                                <span>Unlock {multiplierText}</span>
                                            </span>
                                        )}
                                    </>
                                ) : (
                                    <span>{rewardClaimHeading}</span>
                                )}
                            </div>
                        </div>
                        <div
                            className="description_clpvxq body-xs/normal_RAOoio adv-qh-description-clamp"
                            style={{ color: "var(--text-muted)" }}
                        >
                            {descriptionText}
                        </div>
                    </div>
                </div>
            </div>

            <div className="container_DLRZY4" ref={ctaWrapperRef}>
                {NativeCTA ? (
                    <NativeCTA
                        quest={quest}
                        surface={QuestSurface.QUEST_HOME_TILE_FOOTER}
                        analyticsCtxQuestContent={QUEST_HOME_DESKTOP_CONTENT}
                        analyticsCtxSourceQuestContent={QUEST_HOME_DESKTOP_CONTENT}
                        analyticsCtxQuestContentPosition={position}
                        analyticsCtxQuestContentRowIndex={rowIndex}
                    />
                ) : (
                    <FallbackQuestCTA quest={quest} />
                )}
            </div>
        </article>
    );
}

export function CustomQuestHome({ topLevelRoute = true }: CustomQuestHomeProps) {
    const initialUrl = React.useMemo(() => readQuestHomeUrlState(window.location.search), []);
    const [sortMethod, setSortMethod] = React.useState<QuestSortMethod>(initialUrl.sort);
    const [selectedFilters, setSelectedFilters] = React.useState<QuestFilterEntry[]>(initialUrl.filters);
    const [sortOpen, setSortOpen] = React.useState(false);
    const [filterOpen, setFilterOpen] = React.useState(false);
    const [sortAbove, setSortAbove] = React.useState(false);
    const [filterAbove, setFilterAbove] = React.useState(false);

    const sortRef = React.useRef<HTMLDivElement | null>(null);
    const filterRef = React.useRef<HTMLDivElement | null>(null);
    useOutsideClick(sortRef, sortOpen, () => setSortOpen(false));
    useOutsideClick(filterRef, filterOpen, () => setFilterOpen(false));

    const shouldFlipAbove = (el: HTMLElement | null, estimatedHeight: number): boolean => {
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom - 12;
        const spaceAbove = rect.top - 12;
        return spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    };

    React.useEffect(() => {
        if (!sortOpen && !filterOpen) return;
        const updatePlacement = () => {
            if (sortOpen) setSortAbove(shouldFlipAbove(sortRef.current, 230));
            if (filterOpen) setFilterAbove(shouldFlipAbove(filterRef.current, 460));
        };
        updatePlacement();
        window.addEventListener("resize", updatePlacement);
        window.addEventListener("scroll", updatePlacement, true);
        return () => {
            window.removeEventListener("resize", updatePlacement);
            window.removeEventListener("scroll", updatePlacement, true);
        };
    }, [sortOpen, filterOpen]);

    const { quests, balance, isFetchingCurrentQuests } = useQuestStoreSnapshot();

    // Fetch quests on mount matching native QuestHome behavior
    React.useEffect(() => {
        fetchCurrentQuests();
    }, []);

    // Sync URL search params (?sort=, ?filter=, ?hide=)
    React.useEffect(() => {
        writeQuestHomeUrlState(QuestHomeTab.ALL, sortMethod, selectedFilters);
    }, [sortMethod, selectedFilters]);

    const visibleAllQuests = React.useMemo(
        () => getVisibleAllQuests(quests, sortMethod, selectedFilters, new Set(), true),
        [quests, sortMethod, selectedFilters]
    );

    const toggleFilter = (entry: QuestFilterEntry) => {
        setSelectedFilters(prev => {
            const exists = prev.some(f => f.group === entry.group && f.filter === entry.filter);
            if (exists) return prev.filter(f => !(f.group === entry.group && f.filter === entry.filter));
            return [...prev, entry];
        });
    };

    const activeFilterDiffCount = React.useMemo(
        () => countActiveFilterDifferences(selectedFilters),
        [selectedFilters]
    );

    const isFilterSelected = (entry: QuestFilterEntry) =>
        selectedFilters.some(f => f.group === entry.group && f.filter === entry.filter);

    return (
        <div className={`container_ZTJWQo${!topLevelRoute ? " withoutTopBorder_ZTJWQo" : ""}`}>
            <section className="headerBar_tSk_LE container_ybUK7Z themed_ybUK7Z">
                <div className="upperContainer_ybUK7Z">
                    <div className="children_ybUK7Z">
                        <QuestsHeaderIcon />
                        <div className="titleWrapper_ybUK7Z" style={{ marginLeft: "var(--space-8)" }}>
                            <h1
                                className="defaultColor_MMUIw6 body-md/medium_RAOoio defaultColor_HtJY5C title_ybUK7Z"
                                data-text-variant="body-md/medium"
                            >
                                Welcome Adventurer!
                            </h1>
                        </div>
                        <div className="headerBarContent_tSk_LE" />
                    </div>

                    <div className="toolbar_ybUK7Z">
                        <div
                            data-align="center"
                            data-justify="end"
                            data-direction="horizontal"
                            data-wrap="false"
                            data-full-width="true"
                            className="stack_TWWX0S"
                            style={{ gap: "var(--space-8)", padding: "var(--space-0)" }}
                        >
                            <OrbsHeaderWidget balance={balance} />
                        </div>
                    </div>
                </div>
            </section>

            <div
                className="scroller_jkJlMe scrollbarGutterStable_tqapBM thin_tqapBM scrollerBase_tqapBM"
                dir="ltr"
                style={{ overflow: "hidden scroll" }}
            >
                <div className="contentSection_YXXVAo contentSection_ZTJWQo">
                    <div className="content_YXXVAo contentWrapper_ZTJWQo">
                        <div className="headingWrapper_4L5sf6">
                                    <h2
                                        className="defaultColor_MMUIw6 heading-lg/medium_RAOoio defaultColor_HtJY5C"
                                        data-text-variant="heading-lg/medium"
                                    >
                                        Available Quests
                                    </h2>

                                    <div className="headingControls_4L5sf6">
                                        <div ref={sortRef} className="adv-qh-popout-anchor">
                                            <button
                                                data-mana-component="button"
                                                role="button"
                                                className="button_F7qvhY sm_F7qvhY secondary_F7qvhY hasText_F7qvhY"
                                                type="button"
                                                aria-expanded={sortOpen}
                                                aria-label={`Sort by: ${QUEST_SORT_LABELS[sortMethod]}`}
                                                onClick={() => {
                                                    setFilterOpen(false);
                                                    setSortOpen(v => {
                                                        const next = !v;
                                                        if (next) setSortAbove(shouldFlipAbove(sortRef.current, 230));
                                                        return next;
                                                    });
                                                }}
                                            >
                                                <div className="buttonChildrenWrapper_F7qvhY">
                                                    <div className="buttonChildren_F7qvhY">
                                                        <span className="lineClamp1_MMUIw6 body-sm/medium_RAOoio" data-text-variant="body-sm/medium">
                                                            {QUEST_SORT_LABELS[sortMethod]}
                                                        </span>
                                                        <ChevronDownIcon className="icon_F7qvhY" />
                                                    </div>
                                                </div>
                                            </button>
                                            {sortOpen && (
                                                <div
                                                    className={`popout__S_k8m adv-qh-popout-surface adv-qh-popout-positioned${sortAbove ? " adv-qh-popout-above" : ""}`}
                                                    role="dialog"
                                                    aria-label="Sort by"
                                                >
                                                    <div
                                                        className="body-sm/semibold_RAOoio popoutHeading__S_k8m adv-qh-popout-heading"
                                                        data-text-variant="body-sm/semibold"
                                                        style={{ color: "var(--text-subtle)" }}
                                                    >
                                                        Sort by
                                                    </div>
                                                    <div className="adv-qh-checkbox-group" role="radiogroup" aria-label="Sort quests">
                                                        {QUEST_SORT_OPTIONS.map(opt => {
                                                            const selected = opt.value === sortMethod;
                                                            return (
                                                                <button
                                                                    key={opt.value}
                                                                    type="button"
                                                                    role="radio"
                                                                    aria-checked={selected}
                                                                    aria-selected={selected}
                                                                    className="adv-qh-checkbox-row body-md/normal_RAOoio"
                                                                    onClick={() => {
                                                                        setSortMethod(opt.value);
                                                                        setSortOpen(false);
                                                                    }}
                                                                >
                                                                    <span className="adv-qh-radio-circle" aria-hidden="true">
                                                                        {selected && <span className="adv-qh-radio-dot" />}
                                                                    </span>
                                                                    <span
                                                                        className="body-md/normal_RAOoio"
                                                                        data-text-variant="body-md/normal"
                                                                        style={{ color: "var(--text-strong)" }}
                                                                    >
                                                                        {opt.label}
                                                                    </span>
                                                                </button>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        <div ref={filterRef} className="adv-qh-popout-anchor">
                                            <button
                                                data-mana-component="button"
                                                role="button"
                                                className="button_F7qvhY sm_F7qvhY secondary_F7qvhY hasText_F7qvhY"
                                                type="button"
                                                aria-expanded={filterOpen}
                                                onClick={() => {
                                                    setSortOpen(false);
                                                    setFilterOpen(v => {
                                                        const next = !v;
                                                        if (next) setFilterAbove(shouldFlipAbove(filterRef.current, 460));
                                                        return next;
                                                    });
                                                }}
                                            >
                                                <div className="buttonChildrenWrapper_F7qvhY">
                                                    <div className="buttonChildren_F7qvhY">
                                                        <span className="lineClamp1_MMUIw6 body-sm/medium_RAOoio" data-text-variant="body-sm/medium">
                                                            Filters
                                                        </span>
                                                        {activeFilterDiffCount > 0 && (
                                                            <span className="adv-qh-filter-badge">{activeFilterDiffCount}</span>
                                                        )}
                                                        <FiltersIcon className="icon_F7qvhY" />
                                                    </div>
                                                </div>
                                            </button>
                                            {filterOpen && (
                                                <div
                                                    className={`popout__S_k8m adv-qh-popout-surface adv-qh-popout-positioned${filterAbove ? " adv-qh-popout-above" : ""}`}
                                                    role="dialog"
                                                    aria-label="Filter quests"
                                                >
                                                    <div>
                                                        {QUEST_FILTER_GROUPS.map((group, idx) => (
                                                            <React.Fragment key={group.group}>
                                                                {idx > 0 && <hr className="groupDivider_m3psIG adv-qh-popout-divider" />}
                                                                <div
                                                                    className="body-sm/semibold_RAOoio popoutHeading__S_k8m adv-qh-popout-heading"
                                                                    data-text-variant="body-sm/semibold"
                                                                    style={{ color: "var(--text-subtle)" }}
                                                                >
                                                                    {group.heading}
                                                                </div>
                                                                <div className="container_VhFsFg" data-layout="vertical">
                                                                    <div className="control_VhFsFg">
                                                                        <div
                                                                            data-mana-component="checkbox-group"
                                                                            className="group_Si_H15 adv-qh-checkbox-group"
                                                                            role="group"
                                                                            aria-label={group.heading}
                                                                        >
                                                                            {group.options.map(opt => {
                                                                                const checked = isFilterSelected(opt);
                                                                                return (
                                                                                    <button
                                                                                        key={opt.filter}
                                                                                        type="button"
                                                                                        role="checkbox"
                                                                                        aria-checked={checked}
                                                                                        className="adv-qh-checkbox-row body-md/normal_RAOoio"
                                                                                        onClick={() => toggleFilter({ group: opt.group, filter: opt.filter })}
                                                                                    >
                                                                                        <span className="adv-qh-checkbox-box" aria-hidden="true">
                                                                                            {checked && (
                                                                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                                                                                                    <path
                                                                                                        fill="currentColor"
                                                                                                        fillRule="evenodd"
                                                                                                        d="M19.06 6.94a1.5 1.5 0 0 1 0 2.12l-8 8a1.5 1.5 0 0 1-2.12 0l-4-4a1.5 1.5 0 0 1 2.12-2.12L10 13.88l6.94-6.94a1.5 1.5 0 0 1 2.12 0Z"
                                                                                                        clipRule="evenodd"
                                                                                                    />
                                                                                                </svg>
                                                                                            )}
                                                                                        </span>
                                                                                        <span
                                                                                            className="body-md/normal_RAOoio"
                                                                                            data-text-variant="body-md/normal"
                                                                                            style={{ color: "var(--text-strong)" }}
                                                                                        >
                                                                                            {opt.label}
                                                                                        </span>
                                                                                    </button>
                                                                                );
                                                                            })}
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            </React.Fragment>
                                                        ))}
                                                        <hr className="groupDivider_m3psIG adv-qh-popout-divider" />
                                                        <div className="submitWrapper_m3psIG adv-qh-submit-wrapper">
                                                            <button
                                                                data-mana-component="button"
                                                                role="button"
                                                                className="button_F7qvhY sm_F7qvhY secondary_F7qvhY hasText_F7qvhY fullWidth_F7qvhY"
                                                                type="button"
                                                                onClick={() => {
                                                                    setSelectedFilters(DEFAULT_QUEST_FILTERS);
                                                                    setFilterOpen(false);
                                                                }}
                                                            >
                                                                <div className="buttonChildrenWrapper_F7qvhY">
                                                                    <div className="buttonChildren_F7qvhY">
                                                                        <span className="lineClamp1_MMUIw6 body-sm/medium_RAOoio" data-text-variant="body-sm/medium">
                                                                            Clear
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div
                                    className="container_e8rJ7m"
                                    style={
                                        {
                                            "--custom-min-quest-tile-width": "336px",
                                            "--custom-quest-grid-gap": "24px",
                                        } as React.CSSProperties
                                    }
                                >
                                    {visibleAllQuests.length > 0 ? (
                                        visibleAllQuests.map((quest, index) => (
                                            <CustomQuestTile
                                                key={quest.id}
                                                quest={quest}
                                                position={index}
                                                rowIndex={Math.floor(index / 3)}
                                            />
                                        ))
                                    ) : (
                                        <div className="emptyStateContainer_e8rJ7m adv-qh-empty">
                                            <div className="heading-lg/medium_RAOoio">
                                                {isFetchingCurrentQuests
                                                    ? "Loading quests..."
                                                    : activeFilterDiffCount > 0
                                                        ? "No quests match your filters."
                                                        : "No quests available right now."}
                                            </div>
                                            {activeFilterDiffCount > 0 && (
                                                <button
                                                    type="button"
                                                    className="button_F7qvhY sm_F7qvhY secondary_F7qvhY hasText_F7qvhY"
                                                    onClick={() => setSelectedFilters(DEFAULT_QUEST_FILTERS)}
                                                >
                                                    <div className="buttonChildrenWrapper_F7qvhY">
                                                        <div className="buttonChildren_F7qvhY">
                                                            <span className="lineClamp1_MMUIw6 body-sm/medium_RAOoio">
                                                                Clear Filters
                                                            </span>
                                                        </div>
                                                    </div>
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
