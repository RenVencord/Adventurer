import { openModal, React } from "@webpack/common";

const WARNING_DUCK_URL =
    "https://cdn.discordapp.com/assets/content/40db7db5eefbabf36afe02e04e420d2306c57a91a34bebb7da82ca6bee9a8b2a.svg";

export interface NitroPriceWarningModalProps {
    transitionState?: number;
    onClose: () => void;
    price1Day: number;
    price3Day: number;
    onTakeMeThere: () => void;
    onProceedAndDontAsk: () => void;
}

export function NitroPriceWarningModal({
    onClose,
    price1Day,
    price3Day,
    onTakeMeThere,
    onProceedAndDontAsk,
}: NitroPriceWarningModalProps) {
    const threeSingleDays = price1Day * 3;
    const savings = Math.max(0, price3Day - threeSingleDays);

    const handleTakeMeThere = () => {
        onClose();
        onTakeMeThere();
    };

    const handleProceed = () => {
        onClose();
        onProceedAndDontAsk();
    };

    return (
        <div
            aria-label="Wait, hold up!"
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
                                                <div className="headerGraphicContainer_dvN-MP">
                                                    <div className="container_sYj23M aspect-ratio-16/9_sYj23M">
                                                        <img
                                                            src={WARNING_DUCK_URL}
                                                            alt=""
                                                            draggable={false}
                                                            className="image_sYj23M"
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                        <div className="headerTrailingSpacer_dvN-MP" style={{ height: 0, width: 11 }} />
                                        <div className="headerTrailing_dvN-MP headerTrailingAbsolute_dvN-MP">
                                            <button
                                                data-mana-component="button"
                                                role="button"
                                                className="button_F7qvhY md_F7qvhY color-mix_F7qvhY"
                                                type="button"
                                                aria-label="Close"
                                                onClick={onClose}
                                            >
                                                <div className="buttonChildrenWrapper_F7qvhY">
                                                    <div className="buttonChildren_F7qvhY">
                                                        <svg
                                                            className="icon_F7qvhY"
                                                            aria-hidden="true"
                                                            role="img"
                                                            xmlns="http://www.w3.org/2000/svg"
                                                            width="20"
                                                            height="20"
                                                            fill="none"
                                                            viewBox="0 0 24 24"
                                                        >
                                                            <path
                                                                fill="currentColor"
                                                                d="M19.3 20.7a1 1 0 0 0 1.4-1.4L13.42 12l7.3-7.3a1 1 0 0 0-1.42-1.4L12 10.58l-7.3-7.3a1 1 0 0 0-1.4 1.42L10.58 12l-7.3 7.3a1 1 0 1 0 1.42 1.4L12 13.42l7.3 7.3Z"
                                                            />
                                                        </svg>
                                                    </div>
                                                </div>
                                            </button>
                                        </div>
                                    </div>

                                    <h1
                                        className="heading-xl/semibold_RAOoio defaultColor_HtJY5C headerTitle_dvN-MP"
                                        data-text-variant="heading-xl/semibold"
                                        style={{ color: "var(--text-strong)" }}
                                    >
                                        Wait, hold up!
                                    </h1>

                                    <div className="headerSubtitleWrapper_dvN-MP">
                                        <div
                                            className="body-md/normal_RAOoio headerSubtitle_dvN-MP"
                                            data-text-variant="body-md/normal"
                                            style={{ color: "var(--text-subtle)" }}
                                        >
                                            You can get the same thing for roughly half the price.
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
                                    style={{ gap: "var(--space-12)", padding: "var(--space-0)", textAlign: "center" }}
                                >
                                    <div className="body-md/normal_RAOoio" style={{ color: "var(--text-default)" }}>
                                        The <strong>1-Day Nitro Credit</strong> is{" "}
                                        <strong>{price1Day.toLocaleString()} Orbs</strong> each (
                                        <strong>{threeSingleDays.toLocaleString()} Orbs</strong> for 3 days).
                                    </div>
                                    <div className="body-md/normal_RAOoio" style={{ color: "var(--text-muted)" }}>
                                        The <strong>3-Day Nitro Credit</strong> costs{" "}
                                        <strong>{price3Day.toLocaleString()} Orbs</strong>
                                        {savings > 0 ? ` (${savings.toLocaleString()} Orbs more for the same Nitro time).` : "."}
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
                                    className="button_F7qvhY md_F7qvhY primary_F7qvhY hasText_F7qvhY fullWidth_F7qvhY"
                                    type="button"
                                    onClick={handleTakeMeThere}
                                >
                                    <div className="buttonChildrenWrapper_F7qvhY">
                                        <div className="buttonChildren_F7qvhY">
                                            <span className="lineClamp1_MMUIw6 body-md/medium_RAOoio" data-text-variant="body-md/medium">
                                                Take me there
                                            </span>
                                        </div>
                                    </div>
                                </button>

                                <button
                                    data-mana-component="button"
                                    role="button"
                                    className="button_F7qvhY md_F7qvhY secondary_F7qvhY hasText_F7qvhY fullWidth_F7qvhY"
                                    type="button"
                                    onClick={handleProceed}
                                >
                                    <div className="buttonChildrenWrapper_F7qvhY">
                                        <div className="buttonChildren_F7qvhY">
                                            <span className="lineClamp1_MMUIw6 body-md/medium_RAOoio" data-text-variant="body-md/medium">
                                                Proceed &amp; don&apos;t ask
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

let _warningOpen = false;

export function openNitroPriceWarningModal(options: {
    price1Day: number;
    price3Day: number;
    onTakeMeThere: () => void;
    onProceedAndDontAsk: () => void;
}): void {
    if (_warningOpen) return;
    _warningOpen = true;
    openModal(
        (props: any) => (
            <NitroPriceWarningModal
                {...props}
                onClose={() => {
                    _warningOpen = false;
                    props.onClose();
                }}
                price1Day={options.price1Day}
                price3Day={options.price3Day}
                onTakeMeThere={options.onTakeMeThere}
                onProceedAndDontAsk={options.onProceedAndDontAsk}
            />
        ),
        {
            onCloseCallback: () => {
                _warningOpen = false;
            },
        }
    );
}
