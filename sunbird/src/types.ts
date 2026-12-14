export type GameTrackingMode = "server" | "debug";
export type MinimapPosition = "tl" | "tr" | "bl" | "br";

export interface AdventurerSettings {
  autoClaimRewards: boolean;
  enableVideoTabOut: boolean;
  enableFocusSpoof: boolean;
  videoRiskyAutoComplete: boolean;
  videoMarathonMode: boolean;
  idlePoke: boolean;
  enableGameTracking: boolean;
  gameTrackingMode: GameTrackingMode;
  questStartDelayMin: number;
  questStartDelayMax: number;
  serverPort: number;
  experiencesHack: boolean;
  experiencesPrimaryColor: string;
  experiencesSecondaryColor: string;
  experiencesHoverColor: string;
  experiencesMinimap: boolean;
  experiencesMinimapSize: number;
  experiencesMinimapPosition: MinimapPosition;
  experiencesVolumeControl: boolean;
  experiencesVolume: number;
  experiencesMuted: boolean;
  experiencesAutoComplete: boolean;
  experiencesCdpPort: number;
  notifyNewQuests: boolean;
  notifyOrbsOnly: boolean;
  notifyMinOrbs: number;
  notifyVideoQuests: boolean;
}

export interface PhoenixTaskApp {
  id: string;
  name?: string;
}

export interface PhoenixTask {
  type?: string;
  target: number;
  applications?: PhoenixTaskApp[];
  event_name?: string;
}

export interface PhoenixTaskProgress {
  value?: number;
  event_name?: string;
  updated_at?: string | null;
  completed_at?: string | null;
}

export interface PhoenixReward {
  orb_quantity?: number | null;
  premium_orb_quantity?: number | null;
  type?: number;
  messages?: {
    name?: string;
    name_with_article?: string;
  };
}

export interface PhoenixQuest {
  id: string;
  config?: {
    id?: string;
    starts_at?: string;
    expires_at?: string;
    application?: { id?: string; name?: string };
    messages?: {
      quest_name?: string;
      game_title?: string;
      game_publisher?: string;
    };
    rewards_config?: {
      rewards?: PhoenixReward[];
    };
    task_config?: {
      tasks?: Record<string, PhoenixTask>;
    };
    task_config_v2?: {
      tasks?: Record<string, PhoenixTask>;
    };
  };
  user_status?: {
    user_id?: string;
    quest_id?: string;
    enrolled_at?: string | null;
    completed_at?: string | null;
    claimed_at?: string | null;
    stream_progress_seconds?: number;
    last_stream_heartbeat_at?: string | null;
    progress?: Record<string, PhoenixTaskProgress>;
    orb_quantity_claimed?: number | null;
  } | null;
}

export interface CamelQuest {
  id: string;
  config?: Record<string, any>;
  userStatus?: Record<string, any> | null;
  [key: string]: any;
}

export interface BarState {
  activeQuestId: string | null;
  activeQuestName: string | null;
  subtitle: string | null;
  progress: number;
  target: number;
  syncState: "idle" | "waiting" | "counting";
  heartbeatValue: number;
  heartbeatAt: number;
  error: string | null;
  standDown: boolean;
}

export interface LogEntry {
  ts: string;
  text: string;
}
