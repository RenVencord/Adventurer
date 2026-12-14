import {
  buildCompletionMessage,
  buildCompletionScript,
  type CompletionQuestStatus,
} from "../../adventurer/experiences/completion.ts";
import { buildGraphScript } from "../../adventurer/experiences/graph.ts";
import { buildMenuMessage, buildMenuScript } from "../../adventurer/experiences/menu.ts";
import { buildMinimapMessage, buildMinimapScript } from "../../adventurer/experiences/minimap.ts";
import { buildRecorderScript } from "../../adventurer/experiences/recorder.ts";
import bundledRecipes from "../../adventurer/experiences/recipes.json";
import { getQuestAppId, isQuestCompleted, isQuestEnrolled, isQuestExpired } from "./convert.ts";
import type { CompanionClient } from "./server.ts";
import type { AdventurerSettings, PhoenixQuest } from "./types.ts";

const OVERLAY_MSG_TAG = "__adventurerOverlay";

function hexToFloatRgb(hex: string): [number, number, number] {
  const clean = String(hex || "").replace("#", "");
  if (clean.length !== 6) return [0, 1, 0];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return [0, 1, 0];
  return [r, g, b];
}

function clampPercent(v: number): number {
  return Math.min(100, Math.max(0, Math.round(Number.isFinite(v) ? v : 100)));
}

function buildVolumeScript(volumePercent: number, muted: boolean): string {
  const volume = clampPercent(volumePercent) / 100;
  return `(function () {
    var TAG = ${JSON.stringify(OVERLAY_MSG_TAG)};
    var initial = { volume: ${volume}, muted: ${Boolean(muted)} };

    if (window.__adventurerVolume) {
        window.__adventurerVolume.set(initial.volume, initial.muted);
        return;
    }

    var state = { volume: initial.volume, muted: initial.muted };
    var factor = function () { return state.muted ? 0 : state.volume; };

    var mediaDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "volume");
    var wanted = new WeakMap();
    function applyMedia(el) {
        if (!mediaDesc || !mediaDesc.get || !mediaDesc.set) return;
        if (!wanted.has(el)) wanted.set(el, mediaDesc.get.call(el));
        mediaDesc.set.call(el, Math.min(1, Math.max(0, wanted.get(el) * factor())));
    }
    if (mediaDesc && mediaDesc.get && mediaDesc.set) {
        Object.defineProperty(HTMLMediaElement.prototype, "volume", {
            configurable: true,
            enumerable: mediaDesc.enumerable,
            get: function () { return wanted.has(this) ? wanted.get(this) : mediaDesc.get.call(this); },
            set: function (v) {
                wanted.set(this, Math.min(1, Math.max(0, Number(v))));
                mediaDesc.set.call(this, Math.min(1, Math.max(0, Number(v) * factor())));
            }
        });
    }

    var sm = null, smDesc = null, smWanted = 1;
    function hookSoundManager() {
        var app = (window.pc && window.pc.app) || window.app;
        var manager = app && app.soundManager;
        if (!manager || sm === manager) return !!sm;
        var protoDesc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(manager), "volume");
        if (!protoDesc || !protoDesc.get || !protoDesc.set) return false;
        sm = manager;
        smDesc = protoDesc;
        smWanted = protoDesc.get.call(manager);
        if (typeof smWanted !== "number" || smWanted <= 0) smWanted = 1;
        Object.defineProperty(manager, "volume", {
            configurable: true,
            enumerable: true,
            get: function () { return smWanted * factor(); },
            set: function (v) {
                var num = Number(v);
                if (Number.isFinite(num) && num > 0) smWanted = Math.min(1, Math.max(0, num));
                smDesc.set.call(manager, smWanted * factor());
            }
        });
        smDesc.set.call(manager, smWanted * factor());
        return true;
    }

    function applyAll() {
        document.querySelectorAll("video,audio").forEach(applyMedia);
        if (sm && smDesc) smDesc.set.call(sm, smWanted * factor());
    }

    var tries = 0;
    var timer = setInterval(function () {
        tries++;
        hookSoundManager();
        applyAll();
        if (tries > 240) clearInterval(timer);
    }, 250);
    hookSoundManager();
    applyAll();

    window.addEventListener("message", function (e) {
        var d = e && e.data;
        if (!d || !d[TAG] || d.type !== "volume") return;
        state.volume = Math.min(1, Math.max(0, Number(d.volume)));
        state.muted = !!d.muted;
        applyAll();
    });

    window.__adventurerVolume = {
        set: function (v, m) {
            state.volume = Math.min(1, Math.max(0, Number(v)));
            state.muted = !!m;
            applyAll();
        },
        state: function () {
            return { volume: state.volume, muted: state.muted, soundManager: !!sm };
        }
    };
})();`;
}

function buildOverlayScript(settings: AdventurerSettings): string {
  const enabled = Boolean(settings.experiencesHack);
  const primary = hexToFloatRgb(settings.experiencesPrimaryColor);
  const secondary = hexToFloatRgb(settings.experiencesSecondaryColor);
  const hover = hexToFloatRgb(settings.experiencesHoverColor);

  return `(function () {
    if (window.${OVERLAY_MSG_TAG}Booting) return;
    window.${OVERLAY_MSG_TAG}Booting = true;
    var bootAttempts = 0;

    function boot() {
        var app = (window.pc && window.pc.app) || window.app;
        var canvasReady = document.querySelector("canvas");
        if (!app || !canvasReady) {
            bootAttempts++;
            if (bootAttempts > 200) return;
            setTimeout(boot, 250);
            return;
        }
        if (window.${OVERLAY_MSG_TAG}Installed) return;
        window.${OVERLAY_MSG_TAG}Installed = true;

        var SEE_THROUGH_WALLS = true;
        var state = {
            enabled: ${JSON.stringify(enabled)},
            autoComplete: ${JSON.stringify(Boolean(settings.experiencesAutoComplete))},
            colorDefault: new pc.Color(${primary[0]}, ${primary[1]}, ${primary[2]}),
            colorDim: new pc.Color(${secondary[0]}, ${secondary[1]}, ${secondary[2]}),
            colorHover: new pc.Color(${hover[0]}, ${hover[1]}, ${hover[2]})
        };

        window.addEventListener("message", function (e) {
            var data = e.data;
            if (!data || !data["${OVERLAY_MSG_TAG}"]) return;
            if (data.type === "state") {
                state.enabled = !!data.enabled;
                if (data.primary) state.colorDefault.set(data.primary[0], data.primary[1], data.primary[2]);
                if (data.secondary) state.colorDim.set(data.secondary[0], data.secondary[1], data.secondary[2]);
            }
            if (data.type === "completion") state.autoComplete = !!data.enabled;
            if (data.type === "menu_state") {
                if (typeof data.esp === "boolean") state.enabled = data.esp;
                if (typeof data.autoComplete === "boolean") state.autoComplete = data.autoComplete;
            }
        });

        var SIGNS = [[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]];
        var EDGES = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];

        function getBoundingBox(entity) {
            if (!entity) return null;
            var aabb = null;
            var stack = [entity];
            while (stack.length) {
                var cur = stack.pop();
                var comp = cur.render || cur.model;
                if (comp && comp.meshInstances) {
                    for (var j = 0; j < comp.meshInstances.length; j++) {
                        var mi = comp.meshInstances[j];
                        if (mi && mi.aabb) {
                            if (!aabb) aabb = mi.aabb.clone();
                            else aabb.add(mi.aabb);
                        }
                    }
                }
                var ch = cur.children || [];
                for (var i = 0; i < ch.length; i++) stack.push(ch[i]);
            }
            var isSticker = /sticker/i.test(entity.name || "") || (entity.parent && /sticker/i.test(entity.parent.name || ""));
            if (aabb) {
                var he = aabb.halfExtents;
                var hx = isSticker ? Math.max(he.x * 1.08, 0.04) : Math.max(he.x * 1.04, 0.01);
                var hy = isSticker ? Math.max(he.y * 1.08, 0.025) : Math.max(he.y * 1.04, 0.01);
                var hz = isSticker ? Math.max(he.z * 1.08, 0.04) : Math.max(he.z * 1.04, 0.01);
                var c = aabb.center;
                return SIGNS.map(function (s) { return new pc.Vec3(c.x + s[0] * hx, c.y + s[1] * hy, c.z + s[2] * hz); });
            }
            var pos = entity.getPosition();
            return SIGNS.map(function (s) { return new pc.Vec3(pos.x + s[0] * 0.05, pos.y + s[1] * 0.05, pos.z + s[2] * 0.05); });
        }

        function drawBox(entity, color) {
            if (!entity || entity.enabled === false) return;
            var corners = getBoundingBox(entity);
            if (!corners) return;
            EDGES.forEach(function (pair) { app.drawLine(corners[pair[0]], corners[pair[1]], color, !SEE_THROUGH_WALLS); });
        }

        var PUZZLE_SCRIPTS = [
            "collectable", "collectible", "inspectionObject", "sendEventOnClickCollider",
            "changeCursorOnEvent", "useItem", "focusItem", "focusItemTakeable", "focusItemUsable",
            "focusItemNestable", "pushButton", "keypad", "slider", "snappingSlider",
            "snappingDial", "toggleSwitch", "door", "itemManipulator"
        ];

        function isPuzzleRelevant(entity) {
            if (!entity || entity.enabled === false) return false;
            if (entity.tags && typeof entity.tags.has === "function" && entity.tags.has("blocker")) return false;
            if (entity.script && entity.script.hotspot) return false;
            var name = (entity.name || "").toLowerCase();
            if (/^hotspot/i.test(name) || (entity.parent && /^hotspot/i.test(entity.parent.name || ""))) return false;
            if (/collect|sticker|crystal|pickup|inspect/i.test(name)) return true;
            if (!entity.script) return false;
            return PUZZLE_SCRIPTS.some(function (n) { return !!entity.script[n]; });
        }

        function getInteractables() {
            var byTag = (app.root.findByTag && app.root.findByTag("interactable")) || [];
            var withCol = (app.root.findComponents && app.root.findComponents("collision") || []).map(function (c) { return c.entity; });
            var set = new Set(byTag);
            withCol.forEach(function (e) { set.add(e); });
            var candidates = Array.from(set).filter(isPuzzleRelevant);
            var graph = window.__adventurerGraph;
            var graphState = null;
            try { graphState = graph && graph.state(); } catch (e) {}
            if (graphState && graphState.ok && graphState.hasQuestManager && graphState.objectiveGuids.length) {
                candidates.forEach(function (entity) {
                    var obj = false;
                    try { obj = !!graph.isObjective(entity); } catch (e) {}
                    entity.isHighSignal = obj;
                });
                return candidates;
            }
            candidates.forEach(function (entity) { entity.isHighSignal = true; });
            return candidates;
        }

        var hovered = null, mouseX = 0, mouseY = 0;
        var canvas = document.querySelector("canvas");
        canvas.addEventListener("mousemove", function (e) {
            var rect = canvas.getBoundingClientRect();
            mouseX = e.clientX - rect.left;
            mouseY = e.clientY - rect.top;
        });

        app.on("update", function () {
            if (!state.enabled) return;
            var cam = app.root.findOne(function (e) { return e.camera && e.enabled; });
            var list = getInteractables();
            if (cam && cam.camera && typeof cam.camera.worldToScreen === "function") {
                var closest = null, minDist = Infinity;
                for (var i = 0; i < list.length; i++) {
                    var ent = list[i];
                    if (!ent || ent.enabled === false) continue;
                    try {
                        var sp = cam.camera.worldToScreen(ent.getPosition());
                        if (sp && sp.z > 0) {
                            var dx = sp.x - mouseX, dy = sp.y - mouseY;
                            var dist = Math.sqrt(dx * dx + dy * dy);
                            if (dist < 45 && dist < minDist) { minDist = dist; closest = ent; }
                        }
                    } catch (err) {}
                }
                hovered = closest;
            }
            list.forEach(function (entity) {
                var boxColor = entity.isHighSignal ? state.colorDefault : state.colorDim;
                if (entity === hovered) boxColor = state.colorHover;
                drawBox(entity, boxColor);
            });
        });

        window.addEventListener("keydown", function (e) {
            if (e.key === "b" || e.key === "B") state.enabled = !state.enabled;
        });
    }
    boot();
})();`;
}

export class ExperiencesBridge {
  private readonly getSettings: () => AdventurerSettings;
  private readonly server: CompanionClient;
  private readonly log: (msg: string) => void;
  private readonly onSettingToggle?: (feature: string, enabled: boolean) => void;
  private eventCursor = 0;
  private lastScriptHash = "";
  private lastQuestsSig = "";

  constructor(
    getSettings: () => AdventurerSettings,
    server: CompanionClient,
    log: (msg: string) => void,
    onSettingToggle?: (feature: string, enabled: boolean) => void
  ) {
    this.getSettings = getSettings;
    this.server = server;
    this.log = log;
    this.onSettingToggle = onSettingToggle;
  }

  private questAppIdsOf(q: PhoenixQuest): string[] {
    const ids = new Set<string>();
    const add = (id: unknown) => {
      if (id !== null && id !== undefined && /^\d+$/.test(String(id))) ids.add(String(id));
    };
    add(q.config?.application?.id);
    add(getQuestAppId(q));
    const tasks = q.config?.task_config_v2?.tasks || q.config?.task_config?.tasks || {};
    for (const t of Object.values(tasks)) {
      for (const a of t?.applications || []) add(a?.id);
    }
    return Array.from(ids);
  }

  private allQuestAppIds(quests: PhoenixQuest[]): string[] {
    const ids = new Set<string>();
    for (const q of quests) {
      if (!q?.id) continue;
      for (const id of this.questAppIdsOf(q)) ids.add(id);
    }
    for (const r of bundledRecipes as any[]) {
      if (r?.application_id) ids.add(String(r.application_id));
    }
    return Array.from(ids);
  }

  private computeCompletionQuests(quests: PhoenixQuest[]): Record<string, CompletionQuestStatus> {
    const rank = (s: CompletionQuestStatus) => (s.enrolled && !s.completed ? 2 : s.completed ? 1 : 0);
    const out: Record<string, CompletionQuestStatus> = {};
    for (const q of quests) {
      if (!q?.id || isQuestExpired(q)) continue;
      const status: CompletionQuestStatus = {
        questId: String(q.id),
        name: String(q.config?.messages?.quest_name || q.id),
        enrolled: isQuestEnrolled(q),
        completed: isQuestCompleted(q),
      };
      for (const appId of this.questAppIdsOf(q)) {
        const cur = out[appId];
        if (!cur || rank(status) > rank(cur)) out[appId] = status;
      }
    }
    return out;
  }

  public buildInjectedScript(quests: PhoenixQuest[]): string {
    const s = this.getSettings();
    const parts: string[] = [];
    if (s.experiencesVolumeControl) {
      parts.push(buildVolumeScript(s.experiencesVolume, s.experiencesMuted));
    }
    if (s.experiencesHack || s.experiencesAutoComplete) {
      parts.push(buildGraphScript());
    }
    if (s.experiencesHack) {
      parts.push(buildOverlayScript(s));
    }
    if (s.experiencesMinimap) {
      parts.push(
        buildMinimapScript({
          enabled: Boolean(s.experiencesMinimap),
          size: Number(s.experiencesMinimapSize) || 220,
          position: s.experiencesMinimapPosition || "tr",
        })
      );
    }
    parts.push(
      buildCompletionScript({
        recipes: bundledRecipes as any[],
        quests: this.computeCompletionQuests(quests),
        enabled: Boolean(s.experiencesAutoComplete),
      })
    );
    parts.push(buildRecorderScript());
    parts.push(
      buildMenuScript({
        esp: Boolean(s.experiencesHack),
        minimap: Boolean(s.experiencesMinimap),
        autoComplete: Boolean(s.experiencesAutoComplete),
        questAppIds: this.allQuestAppIds(quests),
        isPip: false,
      })
    );
    return parts.join("\n;\n");
  }

  public async syncScript(quests: PhoenixQuest[], force = false): Promise<void> {
    if (!this.server.online) return;
    const s = this.getSettings();
    const completionQuests = this.computeCompletionQuests(quests);
    const qSig = JSON.stringify(Object.entries(completionQuests).sort(([a], [b]) => a.localeCompare(b)));
    const settingsSig = JSON.stringify([
      s.experiencesHack,
      s.experiencesPrimaryColor,
      s.experiencesSecondaryColor,
      s.experiencesHoverColor,
      s.experiencesMinimap,
      s.experiencesMinimapSize,
      s.experiencesMinimapPosition,
      s.experiencesVolumeControl,
      s.experiencesVolume,
      s.experiencesMuted,
      s.experiencesAutoComplete,
      s.experiencesCdpPort,
    ]);
    const fullSig = `${settingsSig}|${qSig}`;
    if (!force && fullSig === this.lastScriptHash) return;
    this.lastScriptHash = fullSig;
    this.lastQuestsSig = qSig;

    const script = this.buildInjectedScript(quests);
    await this.server.setExperiencesScript(script, Number(s.experiencesCdpPort) || 9226);
  }

  public async pushLiveState(quests: PhoenixQuest[]): Promise<void> {
    if (!this.server.online) return;
    const s = this.getSettings();
    await this.server.postExperienceMessage({
      [OVERLAY_MSG_TAG]: true,
      type: "state",
      enabled: Boolean(s.experiencesHack),
      primary: hexToFloatRgb(s.experiencesPrimaryColor),
      secondary: hexToFloatRgb(s.experiencesSecondaryColor),
    });
    await this.server.postExperienceMessage(buildCompletionMessage(Boolean(s.experiencesAutoComplete)));
    await this.server.postExperienceMessage(
      buildMinimapMessage({
        enabled: Boolean(s.experiencesMinimap),
        size: Number(s.experiencesMinimapSize) || 220,
        position: s.experiencesMinimapPosition || "tr",
      })
    );
    await this.server.postExperienceMessage({
      [OVERLAY_MSG_TAG]: true,
      type: "volume",
      volume: clampPercent(s.experiencesVolume) / 100,
      muted: Boolean(s.experiencesMuted),
    });
    await this.server.postExperienceMessage(
      buildMenuMessage({
        esp: Boolean(s.experiencesHack),
        minimap: Boolean(s.experiencesMinimap),
        autoComplete: Boolean(s.experiencesAutoComplete),
        questAppIds: this.allQuestAppIds(quests),
        isPip: false,
      })
    );
    await this.syncScript(quests, true);
  }

  public async runRecipe(recipe: unknown): Promise<boolean> {
    if (!this.server.online) {
      phoenix.ui.toast("Companion server is offline");
      return false;
    }
    const res = await this.server.postExperienceMessage({
      [OVERLAY_MSG_TAG]: true,
      type: "execute_recipe",
      recipe,
    });
    return res.ok;
  }

  public async pollEvents(): Promise<void> {
    if (!this.server.online) return;
    const res = await this.server.getExperienceEvents(this.eventCursor);
    if (!res.ok) return;
    const data = res.json<{ events?: { idx: number; payload: any }[]; cursor?: number }>();
    if (typeof data?.cursor === "number") {
      this.eventCursor = data.cursor;
    }
    const events = data?.events || [];
    for (const evt of events) {
      const p = evt?.payload;
      if (!p || typeof p !== "object") continue;
      if (p.type === "recorder_recipe" && p.recipe) {
        const saveRes = await this.server.saveRecipe(p.recipe);
        if (saveRes.ok) {
          this.log(`Saved recorded recipe for app ${p.recipe.application_id || "unknown"}`);
          phoenix.ui.toast("Recipe saved to ~/.adventurer/recipes");
        }
      } else if (p.__adventurerExperienceToggle && p.feature && this.onSettingToggle) {
        this.onSettingToggle(String(p.feature), Boolean(p.enabled));
      }
    }
  }

  public async getStatusSummary(): Promise<string> {
    const res = await this.server.getExperienceStatus();
    if (!res.ok) return "Companion server is offline.";
    const st = res.json<{
      cdp_port?: number;
      reachable?: boolean;
      target_count?: number;
      targets?: { url?: string }[];
      env_hint?: string;
      last_error?: string;
    }>();
    if (!st) return "Could not read Experiences status.";
    const lines = [
      `CDP Port: ${st.cdp_port ?? 9226}`,
      `WebView2 CDP Reachable: ${st.reachable ? "Yes" : "No"}`,
      `Active Quest Frames: ${st.target_count ?? 0}`,
    ];
    if (st.targets && st.targets.length > 0) {
      for (const t of st.targets) {
        lines.push(`  - ${t.url || "unknown"}`);
      }
    }
    if (!st.reachable && st.env_hint) {
      lines.push("", "To enable WebView2 injection in Discord Phoenix, start Discord with:", st.env_hint);
    }
    if (st.last_error) {
      lines.push("", `Last note: ${st.last_error}`);
    }
    return lines.join("\n");
  }
}
