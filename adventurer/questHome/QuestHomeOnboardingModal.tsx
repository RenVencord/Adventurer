import { openModal, React } from "@webpack/common";

const LOGO_URL = "https://raw.githubusercontent.com/RenVencord/Adventurer/refs/heads/main/assets/logo.png";

export interface QuestHomeOnboardingModalProps {
    transitionState?: number;
    onClose: () => void;
    onAccept: () => void;
    onKeepNative: () => void;
}

export function QuestHomeOnboardingModal({
    onClose,
    onAccept,
    onKeepNative,
}: QuestHomeOnboardingModalProps) {
    const handleAccept = () => {
        onAccept();
        onClose();
    };

    const handleKeepNative = () => {
        onKeepNative();
        onClose();
    };

    return (
        <div
            aria-label="Quest Home Has Been Redesigned"
            data-dialog="modal"
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
        >
            <div className="outerContainer_dvN-MP fullScreenOnMobile_dvN-MP">
                <div
                    data-mana-component="modal"
                    className="container_dvN-MP size-md_dvN-MP padding-size-lg_dvN-MP adv-qh-onboarding-modal"
                    style={{ opacity: 1, transform: "scale(1)" }}
                >
                    <div className="scroller_dvN-MP auto_tqapBM scrollerBase_tqapBM">
                        <div
                            className="container_pmhtZL blue_pmhtZL headerGradient_dvN-MP"
                            style={{ "--custom-gradient-offset-bottom": "0%" } as React.CSSProperties}
                        >
                            <header className="section_dvN-MP header_dvN-MP headerCentered_dvN-MP">
                                <div
                                    data-align="stretch"
                                    data-justify="start"
                                    data-direction="vertical"
                                    data-wrap="false"
                                    data-full-width="true"
                                    className="stack_TWWX0S"
                                    style={{ gap: "var(--space-8)", padding: "var(--space-0)" }}
                                >
                                    <div className="headerLayout_dvN-MP">
                                        <div className="headerLeading_dvN-MP headerLeadingAbsolute_dvN-MP" />
                                        <div className="headerLeadingSpacer_dvN-MP" style={{ height: 0, width: 11 }} />
                                        <div className="headerMain_dvN-MP">
                                            <div className="headerGraphic_dvN-MP">
                                                <div className="headerGraphicContainer_dvN-MP adv-qh-onboarding-graphic">
                                                    <img
                                                        src={LOGO_URL}
                                                        alt="Adventurer"
                                                        draggable={false}
                                                        className="adv-qh-onboarding-logo"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                        <div className="headerTrailingSpacer_dvN-MP" style={{ height: 0, width: 11 }} />
                                        <div className="headerTrailing_dvN-MP headerTrailingAbsolute_dvN-MP" />
                                    </div>

                                    <h1
                                        className="heading-xl/semibold_RAOoio defaultColor_HtJY5C headerTitle_dvN-MP"
                                        data-text-variant="heading-xl/semibold"
                                        style={{ color: "var(--text-strong)" }}
                                    >
                                        Quest Home Has Been Redesigned
                                    </h1>

                                    <div className="headerSubtitleWrapper_dvN-MP">
                                        <div
                                            className="body-md/normal_RAOoio headerSubtitle_dvN-MP"
                                            data-text-variant="body-md/normal"
                                            style={{ color: "var(--text-subtle)" }}
                                        >
                                            Adventurer now includes a custom Quest Home that preserves the classic layout with a few quality-of-life upgrades.
                                        </div>
                                    </div>
                                </div>
                            </header>
                        </div>

                        <div className="bodySpacerTop_dvN-MP" />

                        <div className="body_dvN-MP scrollbarGutterStable_tqapBM auto_tqapBM scrollerBase_tqapBM" dir="ltr">
                            <main className="bodyInner_dvN-MP">
                                <div
                                    data-align="stretch"
                                    data-justify="start"
                                    data-direction="vertical"
                                    data-wrap="false"
                                    data-full-width="true"
                                    className="stack_TWWX0S"
                                    style={{ gap: "var(--space-16)", padding: "var(--space-0)" }}
                                >
                                    <ul className="adv-qh-onboarding-list body-md/normal_RAOoio">
                                        <li><strong>Expiring Soon</strong> is now the default sort order.</li>
                                        <li><strong>Game</strong> and <strong>Experience</strong> quests are split into separate filters.</li>
                                        <li>New <strong>Status</strong> filters let you toggle Completed and Claimed quests.</li>
                                        <li>Video quest buttons show exact watch and resume times.</li>
                                    </ul>

                                    <div
                                        className="body-sm/normal_RAOoio"
                                        data-text-variant="body-sm/normal"
                                        style={{ color: "var(--text-subtle)", textAlign: "center" }}
                                    >
                                        You can switch back to Discord&apos;s native Quest Home at any time in Adventurer&apos;s plugin settings.
                                    </div>
                                </div>
                            </main>
                        </div>
                    </div>

                    <footer className="actionBar_dvN-MP section_dvN-MP">
                        <div className="actionBarTrailing_dvN-MP actionBarTrailingFullWidth_dvN-MP">
                            <div
                                data-align="stretch"
                                data-justify="start"
                                data-direction="horizontal"
                                data-wrap="false"
                                data-full-width="true"
                                className="stack_TWWX0S"
                                style={{ gap: "var(--space-8)", padding: "var(--space-0)" }}
                            >
                                <button
                                    data-mana-component="button"
                                    role="button"
                                    className="button_F7qvhY md_F7qvhY secondary_F7qvhY hasText_F7qvhY fullWidth_F7qvhY"
                                    type="button"
                                    onClick={handleKeepNative}
                                >
                                    <div className="buttonChildrenWrapper_F7qvhY">
                                        <div className="buttonChildren_F7qvhY">
                                            <span className="lineClamp1_MMUIw6 body-md/medium_RAOoio" data-text-variant="body-md/medium">
                                                Switch back to native
                                            </span>
                                        </div>
                                    </div>
                                </button>

                                <button
                                    data-mana-component="button"
                                    role="button"
                                    className="button_F7qvhY md_F7qvhY primary_F7qvhY hasText_F7qvhY fullWidth_F7qvhY"
                                    type="button"
                                    onClick={handleAccept}
                                >
                                    <div className="buttonChildrenWrapper_F7qvhY">
                                        <div className="buttonChildren_F7qvhY">
                                            <span className="lineClamp1_MMUIw6 body-md/medium_RAOoio" data-text-variant="body-md/medium">
                                                Okay
                                            </span>
                                        </div>
                                    </div>
                                </button>
                            </div>
                        </div>
                    </footer>
                </div>
            </div>
        </div>
    );
}

let _onboardingModalOpen = false;

export function openQuestHomeOnboardingModal(options: {
    onAccept: () => void;
    onKeepNative: () => void;
}): void {
    if (_onboardingModalOpen) return;
    _onboardingModalOpen = true;
    openModal(
        (props: any) => (
            <QuestHomeOnboardingModal
                {...props}
                onClose={() => {
                    _onboardingModalOpen = false;
                    props.onClose();
                }}
                onAccept={options.onAccept}
                onKeepNative={options.onKeepNative}
            />
        ),
        {
            onCloseCallback: () => {
                _onboardingModalOpen = false;
            },
        }
    );
}
