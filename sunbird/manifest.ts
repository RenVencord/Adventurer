export interface SunbirdManifest {
  description: string;
  version: string;
  author: string;
  enabled?: false;
  warning?: string;
  unlisted?: true;
  minSunbird?: string;
  permissions: ("gateway" | "discord" | "http" | "messages" | "hooks")[];
}

const manifest: SunbirdManifest = {
  description: "Automatically completes Discord game, video, and experience quests via the Adventurer companion app.",
  version: "1.2.3",
  author: "ren",
  permissions: ["gateway", "discord", "http"],
};

export default manifest;
