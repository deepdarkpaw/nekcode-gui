export type StatusDrawerKind = "todo" | "subagent" | "queue" | "usage" | "retry" | "compaction";

/** 抽屉由状态托盘统一持有、同时只开一个；各触发器只登记自己并请求切换。 */
export interface StatusDrawerControl {
  id: string;
  active: StatusDrawerKind | null;
  toggle: (kind: StatusDrawerKind) => void;
  /** 登记触发器，收起时焦点回到它。 */
  register: (kind: StatusDrawerKind, element: HTMLButtonElement | null) => void;
}
