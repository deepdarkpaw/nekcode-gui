import { describe, expect, it } from "vitest";
import {
  createSettingsPageConfig,
  resolveSettingsSectionForPlatform,
} from "./settingsPageConfig.js";
import { NEK_SETTINGS_GROUPS, NEK_SETTINGS_SECTIONS } from "./nek/sections.js";

const GROUP_IDS = ["hostRuntime", "modelServices", "agentContext", "workbench"] as const;

const TARGET_SCOPED_SECTIONS = [
  "nekAccounts",
  "nekProviders",
  "nekDefaultModel",
  "nekCompaction",
  "nekTools",
  "nekMcp",
  "nekAgent",
  "nekProject",
  "nekSkills",
  "nekPrompts",
  "nekAdvanced",
  "nekAbout",
] as const;

describe("settings page navigation", () => {
  it("organizes every visible settings entry into the four product groups", () => {
    const { settingsSectionGroups, settingsSections } = createSettingsPageConfig();

    expect(NEK_SETTINGS_GROUPS.map((group) => group.id)).toEqual(GROUP_IDS);
    expect(NEK_SETTINGS_GROUPS.map((group) => group.titleId)).toEqual([
      "settings.nek.group.hostRuntime",
      "settings.nek.group.modelServices",
      "settings.nek.group.agentContext",
      "settings.nek.group.workbench",
    ]);
    expect(settingsSectionGroups.map((group) => group.id)).toEqual(GROUP_IDS);
    expect(
      settingsSectionGroups
        .flatMap((group) => group.sections)
        .map((section) => section.id)
        .toSorted(),
    ).toEqual(
      settingsSections
        .filter((section) => section.id !== "nekAppearance")
        .map((section) => section.id)
        .toSorted(),
    );
    expect(settingsSectionGroups.flatMap((group) => group.sections)).toHaveLength(15);
  });

  it("keeps the appearance deep link resolvable while removing its duplicate sidebar entry", () => {
    const { settingsSections, settingsSectionGroups } = createSettingsPageConfig();
    const visibleSectionIds = settingsSectionGroups.flatMap((group) =>
      group.sections.map((section) => section.id),
    );

    expect(settingsSections.some((section) => section.id === "nekAppearance")).toBe(true);
    expect(visibleSectionIds).not.toContain("nekAppearance");
    expect(resolveSettingsSectionForPlatform("nekAppearance", settingsSections)).toBe(
      "nekAppearance",
    );
  });

  it("preserves the target scope of nek configuration pages", () => {
    const byId = new Map(NEK_SETTINGS_SECTIONS.map((section) => [section.id, section]));

    for (const id of TARGET_SCOPED_SECTIONS) {
      expect(byId.get(id)?.usesTarget, id).toBe(true);
    }
    expect(byId.get("nekRemoteHosts")?.usesTarget).toBe(false);
    expect(byId.get("nekAppearance")?.usesTarget).toBe(false);
    expect(byId.get("nekShortcuts")?.usesTarget).toBe(false);
  });
});
