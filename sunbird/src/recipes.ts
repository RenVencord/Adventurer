import {
  canShareRecipe,
  validateRecipe,
  type AdvRecipeFile,
} from "../../adventurer/experiences/recipe.ts";
import type { ExperiencesBridge } from "./experiences.ts";
import type { CompanionClient } from "./server.ts";

export const COMMUNITY_GUILD_ID = "1561961025446617128";
export const COMMUNITY_CHANNEL_ID = "1572126163701080167";
export const COMMUNITY_INVITE_CODE = "2XhF3r4Avg";
const RECIPE_EXT = ".advrecipe";
const MAX_RECIPE_BYTES = 10 * 1024 * 1024;

function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function slug(text: string): string {
  const cleaned = String(text || "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/^[._]+|[._]+$/g, "");
  return cleaned || "unknown";
}

function findRecipeAttachments(msg?: Phoenix.Message): Phoenix.Attachment[] {
  const atts = msg?.attachments || [];
  return atts.filter((a) => String(a?.filename || "").toLowerCase().endsWith(RECIPE_EXT));
}

export class RecipeController {
  private readonly server: CompanionClient;
  private readonly experiences: ExperiencesBridge;
  private readonly log: (msg: string) => void;
  private removers: (() => void)[] = [];

  constructor(server: CompanionClient, experiences: ExperiencesBridge, log: (msg: string) => void) {
    this.server = server;
    this.experiences = experiences;
    this.log = log;
  }

  public register(): void {
    if (phoenix.ui?.addMessageAccessory) {
      try {
        this.removers.push(
          phoenix.ui.addMessageAccessory({
            placement: "content",
            render: (ctx) => {
              const recipes = findRecipeAttachments(ctx.message);
              if (recipes.length === 0) return null;
              const names = recipes.map((a) => a.filename).join(", ");
              return {
                text: `[Adventurer Recipe] ${names} (use message menu to Import / Run / Share)`,
                color: 0xff57f287,
              };
            },
          })
        );
      } catch {
        // Ignore if unavailable
      }
    }

    if (phoenix.ui?.addMessageAction) {
      try {
        this.removers.push(
          phoenix.ui.addMessageAction({
            label: "Adventurer Recipe",
            icon: "res://ic_mana_puzzle_piece_plus",
            visible: (ctx) => findRecipeAttachments(ctx.message).length > 0,
            onPress: (ctx) => {
              void this.handleMessageActionMenu(ctx);
            },
            children: [
              {
                label: "Import Recipe",
                icon: "res://ic_mana_download",
                onPress: (ctx) => {
                  void this.importFromMessage(ctx);
                },
              },
              {
                label: "Run Recipe in Activity",
                icon: "res://ic_mana_play",
                onPress: (ctx) => {
                  void this.runFromMessage(ctx);
                },
              },
              {
                label: "Share with Community",
                icon: "res://ic_mana_share",
                onPress: (ctx) => {
                  void this.shareFromMessage(ctx);
                },
              },
            ],
          })
        );
      } catch {
        // Ignore if unavailable
      }
    }
  }

  public dispose(): void {
    for (const r of this.removers) {
      try {
        r();
      } catch {
        // Ignore
      }
    }
    this.removers = [];
  }

  private async handleMessageActionMenu(ctx: Phoenix.MessageContext): Promise<void> {
    const choice = await phoenix.ui.choose({
      title: "Adventurer Recipe",
      options: ["Import Recipe", "Run Recipe in Activity", "Share with Community", "Cancel"],
    });
    if (choice === 0) await this.importFromMessage(ctx);
    else if (choice === 1) await this.runFromMessage(ctx);
    else if (choice === 2) await this.shareFromMessage(ctx);
  }

  private async fetchAndParseAttachment(att: Phoenix.Attachment): Promise<AdvRecipeFile | null> {
    if (!this.server.online) {
      phoenix.ui.toast("Companion server is offline (needed to fetch/save recipes)");
      return null;
    }
    const url = att.url || att.proxy_url;
    if (!url) {
      phoenix.ui.toast("Attachment URL missing");
      return null;
    }
    const res = await this.server.fetchAttachmentText(url);
    const data = res.json<{ ok?: boolean; text?: string; error?: string }>();
    if (!res.ok || !data?.ok || !data.text) {
      phoenix.ui.toast(`Failed to download recipe: ${data?.error || res.status}`);
      return null;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data.text);
    } catch {
      phoenix.ui.toast("Invalid JSON in .advrecipe attachment");
      return null;
    }
    const val = validateRecipe(parsed);
    if (!val.valid) {
      phoenix.ui.toast(`Invalid recipe: ${val.errors[0] || "validation failed"}`);
      return null;
    }
    return parsed as AdvRecipeFile;
  }

  public async importFromMessage(ctx: Phoenix.MessageContext): Promise<void> {
    const atts = findRecipeAttachments(ctx.message);
    if (atts.length === 0) return;
    const recipe = await this.fetchAndParseAttachment(atts[0]);
    if (!recipe) return;

    const saveRes = await this.server.saveRecipe(recipe);
    if (saveRes.ok) {
      phoenix.ui.toast(`Imported recipe: ${recipe.name || recipe.application_id}`);
      this.log(`Imported recipe ${recipe.application_id}__${recipe.scene}`);
    } else {
      const err = saveRes.json<{ error?: string }>()?.error || saveRes.status;
      phoenix.ui.toast(`Save failed: ${err}`);
    }
  }

  public async runFromMessage(ctx: Phoenix.MessageContext): Promise<void> {
    const atts = findRecipeAttachments(ctx.message);
    if (atts.length === 0) return;
    const recipe = await this.fetchAndParseAttachment(atts[0]);
    if (!recipe) return;

    await this.server.saveRecipe(recipe);
    const ok = await this.experiences.runRecipe(recipe);
    phoenix.ui.toast(ok ? "Sent recipe to active experience" : "No active experience CDP target found");
  }

  public async shareFromMessage(ctx: Phoenix.MessageContext): Promise<void> {
    const atts = findRecipeAttachments(ctx.message);
    if (atts.length === 0) return;
    const recipe = await this.fetchAndParseAttachment(atts[0]);
    if (!recipe) return;
    await this.shareRecipeToCommunity(recipe);
  }

  private async isMemberOfCommunity(): Promise<boolean> {
    try {
      const rows = await phoenix.stores.sql<{ id: string }>(
        "SELECT id FROM guilds WHERE id = ? LIMIT 1",
        COMMUNITY_GUILD_ID
      );
      if (Array.isArray(rows) && rows.length > 0) return true;
    } catch {
      // Fall back to REST check
    }
    try {
      const res = await phoenix.discord.get("/users/@me/guilds");
      if (res.ok) {
        const guilds = res.json<{ id: string }[]>();
        if (Array.isArray(guilds)) {
          return guilds.some((g) => String(g.id) === COMMUNITY_GUILD_ID);
        }
      }
    } catch {
      // Ignore
    }
    return false;
  }

  public async shareRecipeToCommunity(recipe: AdvRecipeFile): Promise<boolean> {
    if (!canShareRecipe(recipe)) {
      phoenix.ui.toast("Only verified-completion recipes can be shared with the community");
      return false;
    }

    const fileName = `${slug(recipe.application_id)}__${slug(recipe.scene)}${RECIPE_EXT}`;
    const confirm = await phoenix.ui.choose({
      title: "Share with Adventurer Community",
      message: `Upload "${fileName}" (${recipe.name || recipe.application_id}) to the Adventurer community recipes channel?`,
      options: ["Share Recipe", "Cancel"],
    });
    if (confirm !== 0) return false;

    const isMember = await this.isMemberOfCommunity();
    if (!isMember) {
      const joinChoice = await phoenix.ui.choose({
        title: "Join Adventurer Community",
        message: "You are not in the Adventurer Community server yet. Join via invite 2XhF3r4Avg and share?",
        options: ["Join and Share", "Cancel"],
      });
      if (joinChoice !== 0) return false;
      try {
        const invRes = await phoenix.discord.post(`/invites/${COMMUNITY_INVITE_CODE}`, {});
        if (!invRes.ok) {
          phoenix.ui.toast(`Failed to join community server (HTTP ${invRes.status})`);
          return false;
        }
      } catch (err) {
        phoenix.ui.toast(`Invite join failed: ${String(err)}`);
        return false;
      }
    }

    const normalized: AdvRecipeFile = {
      ...recipe,
      scene: recipe.scene && recipe.scene.trim() ? recipe.scene : "*",
      name: recipe.name && recipe.name.trim() ? recipe.name : `Experience ${recipe.application_id}`,
    };

    const jsonContent = JSON.stringify(normalized, null, 2);
    const fileSize = utf8ByteLength(jsonContent);
    if (fileSize > MAX_RECIPE_BYTES) {
      phoenix.ui.toast("Recipe exceeds 10 MB upload limit");
      return false;
    }

    try {
      const allocRes = await phoenix.discord.post(`/channels/${COMMUNITY_CHANNEL_ID}/attachments`, {
        files: [
          {
            name: fileName,
            filename: fileName,
            file_size: fileSize,
            id: "0",
            is_clip: false,
          },
        ],
      });
      if (!allocRes.ok) {
        phoenix.ui.toast(`Attachment slot allocation failed (HTTP ${allocRes.status})`);
        return false;
      }
      const allocBody = allocRes.json<{ attachments?: { id: string; upload_url: string; upload_filename: string }[] }>();
      const uploadInfo = allocBody?.attachments?.[0];
      if (!uploadInfo?.upload_url) {
        phoenix.ui.toast("Missing pre-signed upload URL from Discord");
        return false;
      }

      const putRes = await phoenix.fetch(uploadInfo.upload_url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: jsonContent,
      });
      if (!putRes.ok) {
        phoenix.ui.toast(`Attachment upload failed (HTTP ${putRes.status})`);
        return false;
      }

      let isForum = false;
      try {
        const chRows = await phoenix.stores.sql<{ type?: number }>(
          "SELECT type FROM channels WHERE id = ? LIMIT 1",
          COMMUNITY_CHANNEL_ID
        );
        const t = chRows?.[0]?.type;
        if (t === 15 || t === 16) isForum = true;
      } catch {
        isForum = false;
      }

      const attachmentPayload = {
        id: uploadInfo.id || "0",
        filename: fileName,
        uploaded_filename: uploadInfo.upload_filename,
      };
      const messageContent = `Shared recipe: **${fileName}**`;
      const msgRes = isForum
        ? await phoenix.discord.post(`/channels/${COMMUNITY_CHANNEL_ID}/threads`, {
            name: fileName.slice(0, 100),
            message: { content: messageContent, attachments: [attachmentPayload] },
          })
        : await phoenix.discord.post(`/channels/${COMMUNITY_CHANNEL_ID}/messages`, {
            content: messageContent,
            attachments: [attachmentPayload],
          });

      if (!msgRes.ok) {
        phoenix.ui.toast(`Failed to post recipe message (HTTP ${msgRes.status})`);
        return false;
      }

      phoenix.ui.toast(`Shared ${fileName} to Adventurer Community!`);
      this.log(`Shared recipe ${fileName} to channel ${COMMUNITY_CHANNEL_ID}`);
      return true;
    } catch (err) {
      phoenix.ui.toast(`Share failed: ${String(err)}`);
      return false;
    }
  }

  public async openRecipesManager(): Promise<void> {
    if (!this.server.online) {
      phoenix.ui.toast("Companion server is offline");
      return;
    }
    const listData = await this.server.listRecipes();
    const recipes = (listData?.recipes || []) as AdvRecipeFile[];
    if (recipes.length === 0) {
      phoenix.ui.toast("No saved recipes in ~/.adventurer/recipes");
      return;
    }

    const opts = recipes.slice(0, 20).map((r) => {
      const badge = r.verifiedCompletion ? "[Verified]" : "[Local]";
      return `${badge} ${r.name || r.application_id} (${r.scene || "*"})`;
    });
    opts.push("Close");

    const idx = await phoenix.ui.choose({
      title: `Saved Recipes (${recipes.length})`,
      options: opts,
    });
    if (idx < 0 || idx >= opts.length - 1) return;

    const picked = recipes[idx];
    const idKey = `${slug(picked.application_id)}__${slug(picked.scene || "")}`;
    const action = await phoenix.ui.choose({
      title: picked.name || idKey,
      options: ["Run in Active Experience", "Share with Community", "Delete Recipe", "Back"],
    });
    if (action === 0) {
      const ok = await this.experiences.runRecipe(picked);
      phoenix.ui.toast(ok ? "Sent recipe to active experience" : "No active experience target");
    } else if (action === 1) {
      await this.shareRecipeToCommunity(picked);
    } else if (action === 2) {
      const delRes = await this.server.deleteRecipe(idKey);
      phoenix.ui.toast(delRes.ok ? `Deleted ${idKey}` : "Could not delete (only ~/.adventurer/recipes files can be deleted)");
    }
  }
}
