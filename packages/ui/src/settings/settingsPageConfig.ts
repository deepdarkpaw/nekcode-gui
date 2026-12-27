import { Settings, Settings2, FileSearch } from "lucide-react";
import { isSettingsSectionEnabled, type SettingsSectionId } from "@/lib/settingsNavigation.js";
import {
  NEK_SETTINGS_GROUPS,
  NEK_SETTINGS_SECTIONS,
  type NekSettingsGroupId,
} from "./nek/sections.js";

type SettingsSectionGroupId = NekSettingsGroupId;

interface SettingsSectionDefinition {
  id: SettingsSectionId;
  icon: typeof Settings;
  titleId: string;
  contentTitleId?: string;
  titleBadgeId?: string;
  groupId: SettingsSectionGroupId;
  visibleInNavigation?: boolean;
}

const BASE_SETTINGS_SECTION_GROUPS: Array<{
  id: SettingsSectionGroupId;
  titleId: string;
}> = [...NEK_SETTINGS_GROUPS];

const BASE_SETTINGS_SECTIONS: SettingsSectionDefinition[] = [
  ...NEK_SETTINGS_SECTIONS,
  {
    id: "general",
    icon: Settings2,
    titleId: "settings.systemTitle",
    groupId: "workbench",
  },
  // 工作区搜索范围（.nekignore）：面向所有用户的工作台行为配置，保持隐藏但保留旧路由。
  {
    id: "workspaceFileSearch",
    icon: FileSearch,
    titleId: "settings.workspaceFileSearch.title",
    groupId: "workbench",
  },
];

const SETTINGS_SECTIONS = BASE_SETTINGS_SECTIONS.filter((section) =>
  isSettingsSectionEnabled(section.id),
);

export function createSettingsPageConfig() {
  const settingsSections = SETTINGS_SECTIONS;
  const settingsSectionGroups = BASE_SETTINGS_SECTION_GROUPS.map((group) => ({
    ...group,
    sections: settingsSections.filter(
      (section) => section.groupId === group.id && section.visibleInNavigation !== false,
    ),
  })).filter((group) => group.sections.length > 0);

  return { settingsSectionGroups, settingsSections };
}

export function resolveSettingsSectionForPlatform(
  section: SettingsSectionId,
  visibleSections: ReadonlyArray<Pick<SettingsSectionDefinition, "id">>,
  fallbackSection: SettingsSectionId = "general",
): SettingsSectionId {
  if (visibleSections.some((candidate) => candidate.id === section)) return section;
  if (visibleSections.some((candidate) => candidate.id === fallbackSection)) {
    return fallbackSection;
  }
  return visibleSections[0]?.id ?? "general";
}

export type { SettingsSectionId };
