/*
 * Derived from vercel/ai-elements (packages/elements/src/reasoning.tsx).
 * Copyright 2023 Vercel, Inc. Licensed under Apache-2.0.
 * Modified by ZCode: local integration, formatting and adaptations.
 * See THIRD-PARTY-NOTICES.md in the repository root for license and provenance.
 */
"use client";

import { cn } from "../lib/utils.js";
import {
  Fold,
  FoldContent,
  FoldTrigger,
  useFoldState,
  useFoldStore,
  type FoldGroup,
} from "../ui/fold.js";
import { TID_CHAT_REASONING_CONTENT, TID_CHAT_REASONING_TRIGGER } from "@zcode/shared";
import { BrainIcon, ChevronRightIcon } from "lucide-react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { QueuedSummaryContent } from "@/ToolCallBlocks/QueuedSummaryContent.js";
import { SubagentReferenceText } from "./subagent-link.js";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import {
  EMPTY_SCROLL_MASK_STATE,
  getVerticalScrollMaskStyle,
  resolveVerticalScrollMaskState,
  type ScrollMetrics,
  type ScrollMaskState,
} from "@/mentions/components/scrollMask.js";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

interface ReasoningContextValue {
  isStreaming: boolean;
  isOpen: boolean;
  shouldRenderContent: boolean;
  setIsOpen: (open: boolean) => void;
  duration: number | undefined;
  durationMs: number | undefined;
}

const ReasoningContext = createContext<ReasoningContextValue | null>(null);

export const useReasoning = () => {
  const context = useContext(ReasoningContext);
  if (!context) {
    throw new Error("Reasoning components must be used within Reasoning");
  }
  return context;
};

export type ReasoningProps = ComponentProps<typeof Fold> & {
  isStreaming?: boolean;
  autoCollapseKey?: string | number | null;
  /** Stable row identity for the shared thinking fold store. */
  foldId?: string;
  foldGroup?: FoldGroup | null;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  duration?: number;
  durationMs?: number;
  /** Elapsed time from the observed reasoning events, independent of this view's lifetime. */
  getLiveDurationMs?: (now: number) => number | undefined;
};

const MS_IN_S = 1000;
const REASONING_CONTENT_COLLAPSE_UNMOUNT_DELAY_MS = 300;
const REASONING_BOTTOM_LOCK_DISTANCE_PX = 2;

export function shouldAutoCollapseReasoning({
  autoCollapseKey,
  previousAutoCollapseKey,
  userInteracted,
}: {
  autoCollapseKey: string | number | null | undefined;
  previousAutoCollapseKey: string | number | null | undefined;
  userInteracted: boolean;
}) {
  return autoCollapseKey != null && autoCollapseKey !== previousAutoCollapseKey && !userInteracted;
}

export function getReasoningBottomDistance({
  clientHeight,
  scrollHeight,
  scrollTop,
}: ScrollMetrics) {
  return Math.max(0, scrollHeight - clientHeight - scrollTop);
}

export function isReasoningScrollAtBottom(metrics: ScrollMetrics) {
  return getReasoningBottomDistance(metrics) <= REASONING_BOTTOM_LOCK_DISTANCE_PX;
}

export const Reasoning = memo(
  ({
    className,
    isStreaming = false,
    autoCollapseKey = null,
    foldId,
    foldGroup = "thinking",
    open,
    defaultOpen = false,
    onOpenChange,
    duration: durationProp,
    durationMs: durationMsProp,
    getLiveDurationMs,
    children,
    ...props
  }: ReasoningProps) => {
    const [storedOpen, setStoredOpen] = useFoldState(
      foldId ?? `reasoning:anonymous:${String(autoCollapseKey ?? "default")}`,
      foldId ? foldGroup : null,
      defaultOpen,
    );
    const [localOpen, setLocalOpen] = useState(defaultOpen);
    const [, refreshClock] = useState(0);
    const isOpenControlled = open !== undefined;
    const isOpen = open ?? (foldId ? storedOpen : localOpen);
    const groupMode = useFoldStore((state) =>
      foldId && foldGroup ? state.groupModes[foldGroup] : null,
    );
    const liveMs = isStreaming ? getLiveDurationMs?.(Date.now()) : undefined;
    const ticking = liveMs !== undefined;
    const duration = liveMs === undefined ? durationProp : Math.max(1, Math.ceil(liveMs / MS_IN_S));
    const durationMs =
      liveMs ?? durationMsProp ?? (durationProp === undefined ? undefined : durationProp * MS_IN_S);

    const contentUnmountDelayRef = useRef<number | null>(null);
    const userInteractedRef = useRef(false);
    const previousAutoCollapseKeyRef = useRef<string | number | null>(autoCollapseKey);
    const hasStreamingPhaseRef = useRef(autoCollapseKey === null);
    const [shouldRenderContent, setShouldRenderContent] = useState(() => isOpen);
    const setIsOpen = useCallback(
      (nextOpen: boolean) => {
        if (foldId) setStoredOpen(nextOpen);
        else setLocalOpen(nextOpen);
        onOpenChange?.(nextOpen);
      },
      [foldId, onOpenChange, setStoredOpen],
    );
    const handleOpenChange = useCallback(
      (nextOpen: boolean) => {
        userInteractedRef.current = true;
        if (nextOpen) setShouldRenderContent(true);
        setIsOpen(nextOpen);
      },
      [setIsOpen],
    );

    useEffect(() => {
      // The interval only repaints a visible clock; opening or remounting never starts the clock.
      if (!ticking) return;
      const timer = window.setInterval(() => {
        // The live duration is derived from the observed row timestamps on render.
        // This state update only belongs to the reasoning leaf, not the timeline tree.
        refreshClock((current) => current + 1);
      }, MS_IN_S);
      return () => window.clearInterval(timer);
    }, [ticking]);

    useEffect(() => {
      const previousAutoCollapseKey = previousAutoCollapseKeyRef.current;
      previousAutoCollapseKeyRef.current = autoCollapseKey;
      if (autoCollapseKey === null) hasStreamingPhaseRef.current = true;

      if (isOpenControlled) return;

      // 输出边界是结束收起的补充信号；用户手动操作后，自动规则不能覆盖选择。
      const canCollapseAfterStreaming =
        previousAutoCollapseKey !== null || hasStreamingPhaseRef.current;
      if (
        canCollapseAfterStreaming &&
        groupMode !== true &&
        shouldAutoCollapseReasoning({
          autoCollapseKey,
          previousAutoCollapseKey,
          userInteracted: userInteractedRef.current,
        })
      ) {
        setIsOpen(false);
      }
    }, [autoCollapseKey, groupMode, isOpenControlled, setIsOpen]);

    useEffect(() => {
      if (isOpen) {
        if (contentUnmountDelayRef.current !== null) {
          window.clearTimeout(contentUnmountDelayRef.current);
          contentUnmountDelayRef.current = null;
        }
        setShouldRenderContent(true);
        return;
      }

      if (!shouldRenderContent) return;
      // FoldContent 仍需在关闭动画期间保留真实内容高度；动画完成后再卸载重 DOM。
      contentUnmountDelayRef.current = window.setTimeout(() => {
        setShouldRenderContent(false);
        contentUnmountDelayRef.current = null;
      }, REASONING_CONTENT_COLLAPSE_UNMOUNT_DELAY_MS);

      return () => {
        if (contentUnmountDelayRef.current !== null) {
          window.clearTimeout(contentUnmountDelayRef.current);
          contentUnmountDelayRef.current = null;
        }
      };
    }, [isOpen, shouldRenderContent]);

    useEffect(() => {
      return () => {
        if (contentUnmountDelayRef.current !== null) {
          window.clearTimeout(contentUnmountDelayRef.current);
        }
      };
    }, []);

    const contextValue = useMemo(
      () => ({
        duration,
        durationMs,
        isOpen,
        isStreaming,
        setIsOpen,
        shouldRenderContent,
      }),
      [duration, durationMs, isOpen, isStreaming, setIsOpen, shouldRenderContent],
    );

    return (
      <ReasoningContext.Provider value={contextValue}>
        <Fold
          className={cn("not-prose flex flex-col", className)}
          onOpenChange={handleOpenChange}
          open={isOpen}
          {...props}
        >
          {children}
        </Fold>
      </ReasoningContext.Provider>
    );
  },
);

export type ReasoningTriggerProps = ComponentProps<typeof FoldTrigger> & {
  getThinkingMessage?: (isStreaming: boolean, duration?: number) => ReactNode;
  streamingText?: string;
};

export function scrollReasoningSummaryToEnd(
  viewport: Pick<HTMLElement, "scrollLeft" | "scrollWidth">,
) {
  viewport.scrollLeft = viewport.scrollWidth;
}

export function isReasoningSummaryOverflowing({
  clientWidth,
  scrollWidth,
}: Pick<HTMLElement, "clientWidth" | "scrollWidth">) {
  return scrollWidth > clientWidth + 1;
}

export function resolveReasoningStreamingSummary(
  streamingText: string,
): { key: string; text: string } | null {
  const lines = streamingText.replace(/\r\n?/gu, "\n").split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const text = lines[index]?.trim() ?? "";
    if (text.length > 0) {
      return { key: String(index), text };
    }
  }
  return null;
}

const REASONING_SUMMARY_MASK =
  "linear-gradient(to right, transparent 0, black 16px, black calc(100% - 16px), transparent 100%)";

export function getReasoningSummaryMaskStyle(isOverflowing: boolean): CSSProperties | undefined {
  if (!isOverflowing) {
    return undefined;
  }
  return {
    WebkitMaskImage: REASONING_SUMMARY_MASK,
    maskImage: REASONING_SUMMARY_MASK,
    WebkitMaskRepeat: "no-repeat",
    maskRepeat: "no-repeat",
    WebkitMaskSize: "100% 100%",
    maskSize: "100% 100%",
  };
}

export const ReasoningTrigger = memo(
  ({
    className,
    children,
    getThinkingMessage,
    streamingText = "",
    ...props
  }: ReasoningTriggerProps) => {
    const { isStreaming, isOpen, duration, durationMs } = useReasoning();
    const { intl } = useZCodeIntl();
    const streamingSummary =
      isStreaming && !isOpen ? resolveReasoningStreamingSummary(streamingText) : null;
    const hasStreamingSummary = streamingSummary !== null;
    const streamingSummaryRef = useRef<HTMLSpanElement | null>(null);
    const streamingSummaryTextRef = useRef<HTMLSpanElement | null>(null);
    const [isStreamingSummaryOverflowing, setIsStreamingSummaryOverflowing] = useState(false);

    const syncSummaryViewport = useCallback(() => {
      const viewport = streamingSummaryRef.current;
      if (!viewport) return;
      setIsStreamingSummaryOverflowing((current) => {
        const next = isReasoningSummaryOverflowing(viewport);
        return current === next ? current : next;
      });
      // 流式摘要超过可用宽度后，普通 overflow-hidden 会固定显示旧前缀，
      // 最新 token 被裁在右侧。每次内容增长后把单行视口推到末尾，让旧内容向左移。
      scrollReasoningSummaryToEnd(viewport);
    }, []);

    // 观察器只按摘要是否出现建立一次；文本 token 更新只触发同步，不重建
    // ResizeObserver，避免流式长思考每个 token 都重新订阅布局。
    useEffect(() => {
      if (!hasStreamingSummary || typeof ResizeObserver === "undefined") return;
      const resizeObserver = new ResizeObserver(syncSummaryViewport);
      if (streamingSummaryRef.current) resizeObserver.observe(streamingSummaryRef.current);
      if (streamingSummaryTextRef.current) resizeObserver.observe(streamingSummaryTextRef.current);
      return () => resizeObserver.disconnect();
    }, [hasStreamingSummary, syncSummaryViewport]);

    useLayoutEffect(() => {
      if (streamingSummary) syncSummaryViewport();
    }, [streamingSummary?.text, syncSummaryViewport]);

    const readableDuration =
      durationMs !== undefined && durationMs < MS_IN_S
        ? "<1s"
        : duration === undefined
          ? undefined
          : `${duration}s`;
    const thinkingMessage =
      getThinkingMessage?.(isStreaming, duration) ??
      (isStreaming && !isOpen ? (
        <span className="animated-gradient-text font-medium">
          {readableDuration
            ? intl.formatMessage(
                { id: "chat.reasoning.thinkingDuration" },
                { seconds: readableDuration },
              )
            : intl.formatMessage({ id: "chat.reasoning.thinking" })}
        </span>
      ) : duration === undefined ? (
        <span className="font-medium text-foreground-subtlest">
          {intl.formatMessage({ id: "chat.reasoning.thought" })}
        </span>
      ) : (
        <span className="inline-flex items-center gap-2">
          <span className="font-medium text-foreground-subtlest">
            {intl.formatMessage({ id: "chat.reasoning.thought" })}
          </span>
          <span className="font-normal text-foreground-subtlest">·</span>
          <span className="font-normal text-foreground-subtlest">
            {durationMs !== undefined && durationMs < MS_IN_S
              ? "<1s"
              : intl.formatMessage(
                  { id: "chat.reasoning.durationSeconds" },
                  { seconds: String(duration) },
                )}
          </span>
        </span>
      ));

    return (
      <FoldTrigger
        chevron={false}
        data-testid={TID_CHAT_REASONING_TRIGGER}
        className={cn(
          "group/reasoning inline-flex max-w-full min-w-0 items-center gap-2 self-start text-ui-base transition-colors",
          className,
        )}
        {...props}
      >
        {children ?? (
          <>
            {/* thinking 会在长流式回复里持续存在，旋转 loader 会长期占用渲染资源；
            运行态保留文案扫光，图标固定为静态思考语义。 */}
            <BrainIcon className="size-4 shrink-0 text-foreground-subtlest" />
            {/* 右侧流式摘要是可伸缩内容；如果左侧标签也参与 flex shrink，
                长摘要会把思考状态标签挤成多行。固定语义标签宽度，只让摘要占剩余空间。 */}
            <span className="shrink-0 whitespace-nowrap" data-reasoning-label="true">
              {thinkingMessage}
            </span>
            {streamingSummary ? <span className="shrink-0 text-foreground-subtlest">·</span> : null}
            {streamingSummary ? (
              <span
                ref={streamingSummaryRef}
                className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-foreground-subtle"
                data-reasoning-streaming-mask={isStreamingSummaryOverflowing ? "both" : "none"}
                data-reasoning-streaming-line="true"
                data-reasoning-streaming-roll="true"
                style={getReasoningSummaryMaskStyle(isStreamingSummaryOverflowing)}
              >
                <QueuedSummaryContent
                  contentKey={`reasoning-line:${streamingSummary.key}`}
                  contentRefreshVersion={streamingSummary.text}
                  primaryText={
                    <span
                      ref={streamingSummaryTextRef}
                      className="inline-block min-w-max"
                      data-reasoning-streaming-text="true"
                    >
                      {streamingSummary.text}
                    </span>
                  }
                  // 思考摘要是实时 token，不应进入 300ms+500ms 的摘要滚动队列。
                  enabled={false}
                />
              </span>
            ) : null}
            <ChevronRightIcon
              className={cn(
                "size-4 shrink-0 text-foreground-subtlest transition-opacity transition-transform",
                isOpen
                  ? "rotate-90 opacity-100"
                  : "rotate-0 opacity-0 group-hover/reasoning:opacity-100",
              )}
            />
          </>
        )}
      </FoldTrigger>
    );
  },
);

export type ReasoningContentProps = Omit<ComponentProps<typeof FoldContent>, "children"> & {
  children: string;
  forceMount?: boolean;
  variant?: "default" | "nested";
};

export const ReasoningContent = memo(
  ({ className, children, forceMount, variant = "default", ...props }: ReasoningContentProps) => {
    const { isOpen, shouldRenderContent } = useReasoning();
    const shouldRenderChildren = isOpen || shouldRenderContent || Boolean(forceMount);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const autoFollowBottomRef = useRef(true);
    const [scrollMaskState, setScrollMaskState] =
      useState<ScrollMaskState>(EMPTY_SCROLL_MASK_STATE);
    const updateScrollMaskState = useCallback(() => {
      const scrollNode = scrollRef.current;
      if (!scrollNode) {
        setScrollMaskState(EMPTY_SCROLL_MASK_STATE);
        return;
      }

      setScrollMaskState(
        resolveVerticalScrollMaskState({
          clientHeight: scrollNode.clientHeight,
          scrollHeight: scrollNode.scrollHeight,
          scrollTop: scrollNode.scrollTop,
        }),
      );
    }, []);
    const scrollToReasoningBottom = useCallback(() => {
      const scrollNode = scrollRef.current;
      if (!scrollNode) {
        return;
      }

      scrollNode.scrollTop = scrollNode.scrollHeight;
      updateScrollMaskState();
    }, [updateScrollMaskState]);
    const handleScroll = useCallback(() => {
      const scrollNode = scrollRef.current;
      if (!scrollNode) {
        return;
      }

      autoFollowBottomRef.current = isReasoningScrollAtBottom({
        clientHeight: scrollNode.clientHeight,
        scrollHeight: scrollNode.scrollHeight,
        scrollTop: scrollNode.scrollTop,
      });
      updateScrollMaskState();
    }, [updateScrollMaskState]);

    useEffect(() => {
      if (!shouldRenderChildren) {
        autoFollowBottomRef.current = true;
        setScrollMaskState(EMPTY_SCROLL_MASK_STATE);
        return;
      }

      const scrollNode = scrollRef.current;
      if (!scrollNode || typeof ResizeObserver === "undefined") {
        if (autoFollowBottomRef.current) {
          scrollToReasoningBottom();
        } else {
          updateScrollMaskState();
        }
        return;
      }

      // thought 内容流式追加时 scrollHeight 会变化；同时监听容器和内容尺寸。
      // 默认吸底跟随最新思考；用户主动离底后暂停，直到用户自己滚回底部再恢复。
      const syncScrollPosition = () => {
        if (autoFollowBottomRef.current) {
          scrollToReasoningBottom();
          return;
        }
        updateScrollMaskState();
      };
      syncScrollPosition();
      const resizeObserver = new ResizeObserver(syncScrollPosition);
      resizeObserver.observe(scrollNode);
      if (contentRef.current) {
        resizeObserver.observe(contentRef.current);
      }

      return () => {
        resizeObserver.disconnect();
      };
    }, [scrollToReasoningBottom, shouldRenderChildren, updateScrollMaskState]);

    useEffect(() => {
      if (!shouldRenderChildren) {
        return;
      }
      if (autoFollowBottomRef.current) {
        scrollToReasoningBottom();
        return;
      }
      updateScrollMaskState();
    }, [children, scrollToReasoningBottom, shouldRenderChildren, updateScrollMaskState]);

    const scrollMaskStyle = getVerticalScrollMaskStyle(scrollMaskState);
    const scrollMaskData =
      scrollMaskState.showTop && scrollMaskState.showBottom
        ? "both"
        : scrollMaskState.showTop
          ? "top"
          : scrollMaskState.showBottom
            ? "bottom"
            : "none";

    return (
      <FoldContent keepMounted className={className}>
        <div
          data-reasoning-content="true"
          data-reasoning-content-variant={variant}
          data-testid={TID_CHAT_REASONING_CONTENT}
          {...props}
        >
          {shouldRenderChildren ? (
            <div className="pt-3">
              <div
                ref={scrollRef}
                className={cn(
                  "max-h-60 space-y-2 overflow-auto text-ui-base text-foreground-subtlest",
                  // CUA Group 已提供清晰的父级边界；子思考继续显示左导线与缩进会形成重复层级。
                  variant === "default" && "ml-2 border-border border-l pl-3.5",
                )}
                data-reasoning-scroll-mask={scrollMaskData}
                onScroll={handleScroll}
                style={scrollMaskStyle}
              >
                {/* 思考块之前打开时把 Radix content 一起按需挂载并强制 forceMount，
                  content 首帧已经是 open 状态，高度动画来不及从 closed 状态过渡，看起来像突然展开。
                  这里和工具详情保持一致：CollapsibleContent 只负责 Presence/高度动画，重内容单独延迟卸载；
                  间距放在动画内容内部，避免 closed 动画结束时父级 gap/padding 被移除造成末帧跳动。
                  性能修复：thought 内容可能非常长且会流式追加，展开后如果继续走 MessageResponse/Streamdown，
                  每次 chunk 都会重跑 Markdown 解析和插件渲染，字数越多越卡；这里按纯文本展示并保留换行。 */}
                <div
                  ref={contentRef}
                  className="min-w-0 whitespace-pre-wrap break-words text-foreground-subtlest"
                >
                  <SubagentReferenceText text={children} />
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </FoldContent>
    );
  },
);

Reasoning.displayName = "Reasoning";
ReasoningTrigger.displayName = "ReasoningTrigger";
ReasoningContent.displayName = "ReasoningContent";
