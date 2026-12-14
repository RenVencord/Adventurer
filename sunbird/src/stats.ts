import type { CompanionClient } from "./server.ts";

const ADVENTURER_BOT_ID = "1562027008119148604";
const ADVENTURER_BOT_INSTALL_URL = `https://discord.com/oauth2/authorize?client_id=${ADVENTURER_BOT_ID}`;

interface BotCommandEntry {
  id: string;
  application_id: string;
  name: string;
  version: string;
  [key: string]: unknown;
}

export class StatsCommandController {
  private readonly server: CompanionClient;
  private readonly getUserId: () => string;
  private readonly log: (msg: string) => void;
  private sessionId: string | null = null;
  private readyRemover: (() => void) | null = null;
  private commandRemover: (() => void) | null = null;

  constructor(server: CompanionClient, getUserId: () => string, log: (msg: string) => void) {
    this.server = server;
    this.getUserId = getUserId;
    this.log = log;
  }

  public register(): void {
    if (phoenix.gateway?.ready && typeof phoenix.on === "function") {
      try {
        phoenix.on(phoenix.gateway.ready, (payload) => {
          if (payload?.session_id) {
            this.sessionId = payload.session_id;
          }
        });
      } catch {
        // Ignore if gateway listener cannot be attached
      }
    }

    if (phoenix.commands && typeof phoenix.commands.register === "function") {
      try {
        this.commandRemover = phoenix.commands.register({
          name: "stats",
          description: "Share your Adventurer quest statistics in this chat via Adventurer Bot. Args: [private] [all|account]",
          execute: async (args, ctx) => {
            await this.executeStats(args, ctx);
          },
        });
      } catch (err) {
        this.log(`Failed to register /stats command: ${String(err)}`);
      }
    }
  }

  public dispose(): void {
    try {
      this.commandRemover?.();
    } catch {
      // Ignore
    }
    try {
      this.readyRemover?.();
    } catch {
      // Ignore
    }
    this.commandRemover = null;
    this.readyRemover = null;
  }

  private async fetchBotCommand(): Promise<BotCommandEntry | null> {
    try {
      const res = await phoenix.discord.get("/users/@me/application-command-index");
      if (!res.ok) return null;
      const body = res.json<{ application_commands?: BotCommandEntry[] }>();
      const cmds = body?.application_commands || [];
      return (
        cmds.find(
          (c) => String(c?.application_id) === ADVENTURER_BOT_ID && c?.name === "adventurer-stats"
        ) || null
      );
    } catch {
      return null;
    }
  }

  private makeSnowflakeNonce(): string {
    const discordEpoch = 1420070400000n;
    const ms = BigInt(Date.now()) - discordEpoch;
    return String(ms << 22n);
  }

  private replyLocal(ctx: Phoenix.UiContext, text: string): void {
    try {
      ctx.reply(text);
    } catch {
      phoenix.ui.toast(text);
    }
  }

  public async executeStats(argsRaw: string, ctx: Phoenix.UiContext): Promise<void> {
    const tokens = String(argsRaw || "")
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const isPrivate = tokens.includes("private") || tokens.includes("true") || tokens.includes("-p");
    const scope = tokens.includes("all") ? "all" : "account";
    const userId = ctx.currentUserId || this.getUserId();

    if (!userId || userId === "unknown") {
      this.replyLocal(ctx, "Could not determine your Discord user ID.");
      return;
    }

    if (!ctx.channelId) {
      this.replyLocal(ctx, "Open a channel before running /stats.");
      return;
    }

    let statsToken = "";
    try {
      const res = await this.server.getStatsToken(userId, scope);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = res.json<{ token?: string }>();
      if (!data?.token) throw new Error("Missing token");
      statsToken = String(data.token);
    } catch {
      this.replyLocal(ctx, "Adventurer companion app is not running. Start Adventurer and try /stats again.");
      return;
    }

    let botCmd = await this.fetchBotCommand();
    if (!botCmd) {
      let authorized = false;
      if (typeof phoenix.discord.authorize === "function") {
        try {
          await phoenix.discord.authorize({
            clientId: ADVENTURER_BOT_ID,
            redirectUri: "https://discord.com/oauth2/authorized",
            scopes: ["applications.commands"],
          });
          authorized = true;
        } catch {
          authorized = false;
        }
      } else if (typeof phoenix.ui.openUrl === "function") {
        phoenix.ui.openUrl(ADVENTURER_BOT_INSTALL_URL);
      }

      if (!authorized) {
        this.replyLocal(ctx, `Authorize Adventurer Bot first to share stats: ${ADVENTURER_BOT_INSTALL_URL}`);
        return;
      }

      botCmd = await this.fetchBotCommand();
      if (!botCmd) {
        this.replyLocal(ctx, "Adventurer Bot was authorized, please run /stats again in a moment.");
        return;
      }
    }

    let guildId: string | null = null;
    try {
      const rows = await phoenix.stores.sql<{ guild_id?: string | null }>(
        "SELECT guild_id FROM channels WHERE id = ? LIMIT 1",
        ctx.channelId
      );
      if (rows?.[0]?.guild_id) {
        guildId = String(rows[0].guild_id);
      }
    } catch {
      guildId = null;
    }

    const options: Record<string, unknown>[] = [{ type: 3, name: "token", value: statsToken }];
    if (isPrivate) {
      options.push({ type: 5, name: "private", value: true });
    }

    const sessionId =
      this.sessionId ||
      `${Date.now().toString(16)}${Math.floor(Math.random() * 1e9).toString(16)}`;

    try {
      const postRes = await phoenix.discord.post("/interactions", {
        type: 2,
        application_id: ADVENTURER_BOT_ID,
        guild_id: guildId,
        channel_id: ctx.channelId,
        session_id: sessionId,
        data: {
          version: botCmd.version,
          id: botCmd.id,
          name: botCmd.name,
          type: 1,
          options,
          application_command: botCmd,
          attachments: [],
        },
        nonce: this.makeSnowflakeNonce(),
      });
      if (!postRes.ok) {
        this.replyLocal(ctx, `Failed to trigger Adventurer Bot /stats (HTTP ${postRes.status}).`);
      }
    } catch (err) {
      this.log(`/stats interaction failed: ${String(err)}`);
      this.replyLocal(ctx, `Failed to trigger Adventurer Bot stats command (${String(err)}).`);
    }
  }
}
