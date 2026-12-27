/**
 * 设置中心分区定义（计划 §6 的 13 页）。`usesTarget`：页面涉及 nek 配置，显示"配置目标"切换。
 */
import {
  BotIcon,
  BookOpenIcon,
  BoxesIcon,
  CableIcon,
  CircleUserRoundIcon,
  FileTextIcon,
  FolderGit2Icon,
  InfoIcon,
  KeyboardIcon,
  type LucideIcon,
  PaletteIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  ShrinkIcon,
  WrenchIcon,
} from "lucide-react";

import type { NekSettingsSectionId } from "./sectionIds.js";

export {
  isNekSettingsSectionId,
  NEK_SETTINGS_SECTION_IDS,
  type NekSettingsSectionId,
} from "./sectionIds.js";

export type NekSettingsGroupId = "hostRuntime" | "modelServices" | "agentContext" | "workbench";

export interface NekSettingsSectionDefinition {
  id: NekSettingsSectionId;
  icon: LucideIcon;
  titleId: string;
  groupId: NekSettingsGroupId;
  usesTarget: boolean;
  /** Keep a legacy/deep-link section routable without adding a duplicate sidebar entry. */
  visibleInNavigation?: boolean;
}

export const NEK_SETTINGS_GROUPS: ReadonlyArray<{ id: NekSettingsGroupId; titleId: string }> = [
  { id: "hostRuntime", titleId: "settings.nek.group.hostRuntime" },
  { id: "modelServices", titleId: "settings.nek.group.modelServices" },
  { id: "agentContext", titleId: "settings.nek.group.agentContext" },
  { id: "workbench", titleId: "settings.nek.group.workbench" },
];

export const NEK_SETTINGS_SECTIONS: readonly NekSettingsSectionDefinition[] = [
  {
    id: "nekAccounts",
    icon: CircleUserRoundIcon,
    titleId: "settings.nek.section.accounts",
    groupId: "modelServices",
    usesTarget: true,
  },
  {
    id: "nekProviders",
    icon: BoxesIcon,
    titleId: "settings.nek.section.providers",
    groupId: "modelServices",
    usesTarget: true,
  },
  {
    id: "nekDefaultModel",
    icon: SparklesIcon,
    titleId: "settings.nek.section.defaultModel",
    groupId: "modelServices",
    usesTarget: true,
  },
  {
    id: "nekTools",
    icon: WrenchIcon,
    titleId: "settings.nek.section.tools",
    groupId: "modelServices",
    usesTarget: true,
  },
  {
    id: "nekMcp",
    icon: CableIcon,
    titleId: "settings.nek.section.mcp",
    groupId: "modelServices",
    usesTarget: true,
  },
  {
    id: "nekCompaction",
    icon: ShrinkIcon,
    titleId: "settings.nek.section.compaction",
    groupId: "agentContext",
    usesTarget: true,
  },
  {
    id: "nekAgent",
    icon: BotIcon,
    titleId: "settings.nek.section.agent",
    groupId: "agentContext",
    usesTarget: true,
  },
  {
    id: "nekProject",
    icon: FolderGit2Icon,
    titleId: "settings.nek.section.project",
    groupId: "agentContext",
    usesTarget: true,
  },
  {
    id: "nekSkills",
    icon: BookOpenIcon,
    titleId: "settings.nek.section.skills",
    groupId: "agentContext",
    usesTarget: true,
  },
  {
    id: "nekPrompts",
    icon: FileTextIcon,
    titleId: "settings.nek.section.prompts",
    groupId: "agentContext",
    usesTarget: true,
  },
  {
    id: "nekRemoteHosts",
    icon: ServerIcon,
    titleId: "settings.nek.section.remoteHosts",
    groupId: "hostRuntime",
    usesTarget: false,
  },
  {
    id: "nekAdvanced",
    icon: SlidersHorizontalIcon,
    titleId: "settings.nek.section.advanced",
    groupId: "hostRuntime",
    usesTarget: true,
  },
  {
    id: "nekAppearance",
    icon: PaletteIcon,
    titleId: "settings.nek.section.appearance",
    groupId: "workbench",
    usesTarget: false,
    visibleInNavigation: false,
  },
  {
    id: "nekShortcuts",
    icon: KeyboardIcon,
    titleId: "settings.nek.section.shortcuts",
    groupId: "workbench",
    usesTarget: false,
  },
  {
    id: "nekAbout",
    icon: InfoIcon,
    titleId: "settings.nek.section.about",
    groupId: "workbench",
    usesTarget: true,
  },
];

export function getNekSettingsSection(id: NekSettingsSectionId): NekSettingsSectionDefinition {
  const section = NEK_SETTINGS_SECTIONS.find((item) => item.id === id);
  if (!section) {
    throw new Error(`Unknown nek settings section ${id}`);
  }
  return section;
}
