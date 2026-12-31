import { App, PluginSettingTab, Setting } from "obsidian";
import type ExcaliNotePlugin from "./main";
import type { ExcaliNoteThemeId } from "./core/themes";

export type PenTipStyle = "ballpoint" | "fineliner" | "fountain" | "brush";

export interface PenPreset {
  id: string;
  label: string;
  color: string;
  width: number;
  opacity: number;
  tipStyle: PenTipStyle;
}

export type CanvasMode = "infinite" | "page";

export type PageSizePreset =
  | "a4-portrait"
  | "a4-landscape"
  | "letter"
  | "slide-16-9"
  | "custom";

export type PaperTheme =
  | "dark"
  | "amoled"
  | "light"
  | "ruled"
  | "dot"
  | "grid"
  | "cornell";

export interface ExcaliNoteSettings {
  theme: ExcaliNoteThemeId;
  penPresets: PenPreset[];
  activePenIndex: number;
  highlighterColor: string;
  highlighterWidth: number;
  highlighterOpacity: number;
  eraserRadius: number;
  eraserMode: "by-size" | "whole-stroke";
  fillColor: string;
  fillOpacity: number;
  pxPerCm: number;
  toolbarDock: "top" | "bottom";
  stylusOnly: boolean;
  touchPansInStylusOnly: boolean;
  allowTwoFingerPanInStylusOnly: boolean;
  pressureSensitivity: boolean;
  strokeSmoothing: boolean;
  smoothingStrength: number;
  holdStillShapeSnap: boolean;
  magneticSnap: boolean;
  cadBetaEnabled: boolean;
  settingsSchemaVersion?: number;
  defaultMode: CanvasMode;
  defaultPageSize: PageSizePreset;
  defaultPaperTheme: PaperTheme;
  defaultInfiniteGrid: boolean;
  pinnedFolder: string;
  attachmentsFolder: string;
  defaultFolder: string;
}

export const DEFAULT_PEN_PRESETS: PenPreset[] = [
  {
    id: "pen-1",
    label: "Pen 1",
    color: "#e2e8f0",
    width: 1.8,
    opacity: 100,
    tipStyle: "fineliner",
  },
  {
    id: "pen-2",
    label: "Pen 2",
    color: "#38bdf8",
    width: 2.5,
    opacity: 100,
    tipStyle: "ballpoint",
  },
  {
    id: "pen-3",
    label: "Pen 3",
    color: "#f43f5e",
    width: 3.5,
    opacity: 100,
    tipStyle: "fountain",
  },
];

export const DEFAULT_SETTINGS: ExcaliNoteSettings = {
  theme: "follow-obsidian",
  penPresets: DEFAULT_PEN_PRESETS,
  activePenIndex: 0,
  highlighterColor: "#facc15",
  highlighterWidth: 16,
  highlighterOpacity: 38,
  eraserRadius: 20,
  eraserMode: "by-size",
  fillColor: "#38bdf8",
  fillOpacity: 45,
  pxPerCm: 37.795,
  toolbarDock: "top",
  stylusOnly: false,
  touchPansInStylusOnly: true,
  allowTwoFingerPanInStylusOnly: true,
  pressureSensitivity: true,
  strokeSmoothing: false,
  smoothingStrength: 0.35,
  holdStillShapeSnap: false,
  magneticSnap: true,
  cadBetaEnabled: true,
  settingsSchemaVersion: 2,
  defaultMode: "infinite",
  defaultPageSize: "a4-portrait",
  defaultPaperTheme: "dark",
  defaultInfiniteGrid: true,
  pinnedFolder: "",
  attachmentsFolder: "",
  defaultFolder: "ExcaliNotes",
};

export const PAGE_DIMENSIONS_PX: Record<
  Exclude<PageSizePreset, "custom">,
  { width: number; height: number; label: string }
> = {
  "a4-portrait": { width: 794, height: 1123, label: "A4 Portrait" },
  "a4-landscape": { width: 1123, height: 794, label: "A4 Landscape" },
  letter: { width: 816, height: 1056, label: "Letter" },
  "slide-16-9": { width: 1280, height: 720, label: "16:9 Slide" },
};

export class ExcaliNoteSettingTab extends PluginSettingTab {
  plugin: ExcaliNotePlugin;

  constructor(app: App, plugin: ExcaliNotePlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "ExcaliNote Settings" });

    new Setting(containerEl)
      .setName("Appearance theme")
      .setDesc("Default canvas & UI theme for new or opened notes.")
      .addDropdown((dd) =>
        dd
          .addOption("follow-obsidian", "Follow Obsidian")
          .addOption("midnight-dark", "Midnight Dark")
          .addOption("obsidian-amoled", "Obsidian AMOLED")
          .addOption("nordic-slate", "Nordic Slate")
          .addOption("warm-charcoal", "Warm Charcoal")
          .addOption("clean-light", "Clean Light")
          .setValue(this.plugin.settings.theme)
          .onChange(async (val) => {
            this.plugin.settings.theme = val as ExcaliNoteThemeId;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Toolbar dock position")
      .setDesc("Dock primary & geometry toolbars at top or bottom (great for tablets/phones).")
      .addDropdown((dd) =>
        dd
          .addOption("top", "Top")
          .addOption("bottom", "Bottom")
          .setValue(this.plugin.settings.toolbarDock)
          .onChange(async (val) => {
            this.plugin.settings.toolbarDock = val as "top" | "bottom";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default notes folder")
      .setDesc("Folder where new ExcaliNote files are created by default.")
      .addText((t) =>
        t
          .setPlaceholder("ExcaliNotes")
          .setValue(this.plugin.settings.defaultFolder)
          .onChange(async (val) => {
            this.plugin.settings.defaultFolder = val.trim() || "ExcaliNotes";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Attachments folder override")
      .setDesc("Leave blank to use Obsidian's default attachment location.")
      .addText((t) =>
        t
          .setPlaceholder("Vault default")
          .setValue(this.plugin.settings.attachmentsFolder)
          .onChange(async (val) => {
            this.plugin.settings.attachmentsFolder = val.trim();
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "Stylus, Input & Handwriting" });

    new Setting(containerEl)
      .setName("Pressure sensitivity")
      .setDesc("Vary ink width using stylus pressure data.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.pressureSensitivity).onChange(async (val) => {
          this.plugin.settings.pressureSensitivity = val;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Stylus Only mode (palm rejection)")
      .setDesc("Ignore single-finger touch ink when enabled.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.stylusOnly).onChange(async (val) => {
          this.plugin.settings.stylusOnly = val;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Touch pans & scrolls in Stylus Only mode")
      .setDesc("Allow single-finger drag to smoothly pan and scroll the canvas while Apple Pencil/Stylus draws.")
      .addToggle((t) =>
        t
          .setValue(this.plugin.settings.touchPansInStylusOnly)
          .onChange(async (val) => {
            this.plugin.settings.touchPansInStylusOnly = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Allow 2-finger pan/zoom in Stylus Only mode")
      .setDesc("Keep two-finger gestures active while single-finger touch is rejected.")
      .addToggle((t) =>
        t
          .setValue(this.plugin.settings.allowTwoFingerPanInStylusOnly)
          .onChange(async (val) => {
            this.plugin.settings.allowTwoFingerPanInStylusOnly = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Handwriting stroke smoothing")
      .setDesc("Apply lightweight stabilizer to reduce stylus jitter.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.strokeSmoothing).onChange(async (val) => {
          this.plugin.settings.strokeSmoothing = val;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Smoothing strength")
      .setDesc("0.1 (minimal) to 0.8 (strong).")
      .addSlider((s) =>
        s
          .setLimits(0.1, 0.8, 0.05)
          .setValue(this.plugin.settings.smoothingStrength)
          .setDynamicTooltip()
          .onChange(async (val) => {
            this.plugin.settings.smoothingStrength = val;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Hold-still rough-to-clean shape snap")
      .setDesc("Automatically convert a rough drawn circle/rectangle/line when pausing at stroke end.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.holdStillShapeSnap).onChange(async (val) => {
          this.plugin.settings.holdStillShapeSnap = val;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("Show Geometry & CAD Drafting Bar")
      .setDesc("Show the Drafting Compass button for virtual ruler, compass, snapped shapes, node editing, trim, and dynamic dimensions.")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.cadBetaEnabled).onChange(async (val) => {
          this.plugin.settings.cadBetaEnabled = val;
          await this.plugin.saveSettings();
        })
      );

    containerEl.createEl("h3", { text: "Quick Pen Presets (3–5)" });

    new Setting(containerEl)
      .setName("Number of quick pen pills")
      .setDesc("Choose between 3, 4, or 5 quick pen slots on the primary toolbar.")
      .addDropdown((dd) =>
        dd
          .addOption("3", "3 Pens")
          .addOption("4", "4 Pens")
          .addOption("5", "5 Pens")
          .setValue(String(this.plugin.settings.penPresets.length))
          .onChange(async (val) => {
            const count = Number(val);
            const presets = [...this.plugin.settings.penPresets];
            const extraDefaults: PenPreset[] = [
              { id: "pen-4", label: "Pen 4", color: "#22c55e", width: 2.0, opacity: 100, tipStyle: "fineliner" },
              { id: "pen-5", label: "Pen 5", color: "#a855f7", width: 4.5, opacity: 100, tipStyle: "brush" },
            ];
            while (presets.length < count) {
              presets.push(extraDefaults[presets.length - 3] ?? {
                id: `pen-${presets.length + 1}`,
                label: `Pen ${presets.length + 1}`,
                color: "#f97316",
                width: 2.5,
                opacity: 100,
                tipStyle: "ballpoint",
              });
            }
            if (presets.length > count) {
              presets.length = count;
            }
            this.plugin.settings.penPresets = presets;
            if (this.plugin.settings.activePenIndex >= count) {
              this.plugin.settings.activePenIndex = 0;
            }
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "Ruler & CAD Physical Scale Calibration" });

    const calWrap = containerEl.createDiv({ cls: "excalinote-calibration-box" });
    const barLabel = calWrap.createDiv({
      text: `Calibration reference bar (5.0 cm = ${Math.round(this.plugin.settings.pxPerCm * 5)} px at 100% zoom). Measure on screen with a physical ruler:`,
    });
    barLabel.style.marginBottom = "8px";
    barLabel.style.fontSize = "12px";

    const bar = calWrap.createDiv();
    bar.style.height = "14px";
    bar.style.width = `${Math.round(this.plugin.settings.pxPerCm * 5)}px`;
    bar.style.background = "var(--interactive-accent)";
    bar.style.borderRadius = "4px";
    bar.style.marginBottom = "10px";

    new Setting(containerEl)
      .setName("Pixels per cm (pxPerCm)")
      .setDesc("Adjust until the bar above measures exactly 5.0 cm on your display.")
      .addSlider((s) =>
        s
          .setLimits(20, 80, 0.5)
          .setValue(this.plugin.settings.pxPerCm)
          .setDynamicTooltip()
          .onChange(async (val) => {
            this.plugin.settings.pxPerCm = val;
            bar.style.width = `${Math.round(val * 5)}px`;
            barLabel.setText(
              `Calibration reference bar (5.0 cm = ${Math.round(val * 5)} px at 100% zoom). Measure on screen with a physical ruler:`
            );
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "Default Page Mode" });

    new Setting(containerEl)
      .setName("Default canvas mode")
      .addDropdown((dd) =>
        dd
          .addOption("infinite", "Infinite Canvas")
          .addOption("page", "Page Mode")
          .setValue(this.plugin.settings.defaultMode)
          .onChange(async (val) => {
            this.plugin.settings.defaultMode = val as CanvasMode;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default page size")
      .addDropdown((dd) =>
        dd
          .addOption("a4-portrait", "A4 Portrait")
          .addOption("a4-landscape", "A4 Landscape")
          .addOption("letter", "Letter")
          .addOption("slide-16-9", "16:9 Slide")
          .setValue(this.plugin.settings.defaultPageSize)
          .onChange(async (val) => {
            this.plugin.settings.defaultPageSize = val as PageSizePreset;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Default paper theme")
      .addDropdown((dd) =>
        dd
          .addOption("dark", "Dark Paper")
          .addOption("amoled", "AMOLED Blank")
          .addOption("light", "Light Paper")
          .addOption("ruled", "Ruled / Lined")
          .addOption("dot", "Dot Grid")
          .addOption("grid", "Square Grid")
          .addOption("cornell", "Cornell Notes")
          .setValue(this.plugin.settings.defaultPaperTheme)
          .onChange(async (val) => {
            this.plugin.settings.defaultPaperTheme = val as PaperTheme;
            await this.plugin.saveSettings();
          })
      );
  }
}
