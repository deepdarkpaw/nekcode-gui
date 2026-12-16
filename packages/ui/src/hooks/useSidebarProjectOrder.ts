import { useLayoutEffect, useMemo, useRef, type RefObject } from "react";
import { readComposerRecent, useAcceptedComposerSubmissions } from "@/lib/composerRecent.js";
import { buildTaskWorkspaceKey } from "@/lib/taskQueryCache.js";
import type { WorkspaceTabState } from "@/store/tabStore.js";
import type { WorkspaceTaskListGroup } from "./workspaceTaskListDisplayGroups.js";

/** 只重排侧栏的项目视图。订阅顺序、标签页、折叠和手动顺序都不跟着变。 */
export function useSidebarProjectOrder({
  tabs,
  groups,
  recent,
  visible,
  activeKey,
  scrollRef,
}: {
  tabs: WorkspaceTabState[];
  groups: ReadonlyMap<string, Pick<WorkspaceTaskListGroup, "latestTaskActivityAt">>;
  recent: boolean;
  visible: boolean;
  activeKey: string;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const { byWorkspace, latest } = useAcceptedComposerSubmissions();
  const listRef = useRef<HTMLUListElement>(null);
  const projects = useMemo(
    () =>
      tabs.map((tab) => ({
        tab,
        key: buildTaskWorkspaceKey(tab.workspacePath, tab.workspaceIdentity),
        savedAt: readComposerRecent(tab.workspacePath, tab.workspaceIdentity)?.submittedAt,
      })),
    [tabs],
  );
  const ordered = useMemo(() => {
    if (!recent) return tabs;
    // 当前窗口按发送顺序，而非网络返回顺序。未记录过发送时间的旧项目用分页前的历史活动。
    // 相同时间（包括空项目）稳定沿用原来的拖拽顺序。
    return projects
      .map(({ tab, key, savedAt }) => ({
        tab,
        sequence: byWorkspace.get(key) ?? 0,
        time: savedAt ?? groups.get(key)?.latestTaskActivityAt ?? 0,
      }))
      .sort((a, b) => b.sequence - a.sequence || b.time - a.time)
      .map(({ tab }) => tab);
  }, [byWorkspace, groups, projects, recent, tabs]);

  // 深滚动时只跟随本次发送的当前项目。恢复历史、后台 ACK 和切换视图不抢阅读位置。
  const previous = useRef(latest);
  useLayoutEffect(() => {
    if (previous.current === latest) return;
    previous.current = latest;
    if (!recent || !visible || latest?.workspaceKey !== activeKey) return;
    const first = ordered[0];
    if (!first || buildTaskWorkspaceKey(first.workspacePath, first.workspaceIdentity) !== activeKey)
      return;
    const scroll = scrollRef.current;
    const list = listRef.current;
    if (!scroll || !list) return;
    const offset = list.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    // 让项目头避开滚动区上沿的 32px 渐隐；只移动侧栏，不影响主会话和键盘焦点。
    if (offset < 32 || offset + 64 > scroll.clientHeight) scroll.scrollTop += offset - 32;
  }, [activeKey, latest, ordered, recent, scrollRef, visible]);
  return { ordered, listRef };
}
