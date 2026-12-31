import {
  cloneElement,
  isValidElement,
  useCallback,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import { cn } from "@/components/lib/utils.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip.js";
import { isAppleKeyboardPlatform } from "@/lib/keyboardShortcuts.js";
import { isTextFullyVisible } from "@/lib/visibleText.js";

interface ControlHintTooltipProps {
  children: ReactNode;
  /** 触发器自己说不完整时的提示。悬停时若 `label` 已经完整显示在触发器上，就不再重复它。 */
  title: ReactNode;
  /** 触发器上的可见文字；默认与字符串 `title` 相同。 */
  label?: string;
  /** `label` 已完整可见时改用的提示（通常是动作名）；不传则只留快捷键，什么都没有就不弹出。 */
  visibleTitle?: string;
  description?: string;
  shortcut?: string;
  standalone?: boolean;
  /** 强制显示/隐藏；undefined 时跟随悬停与焦点。 */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: ComponentProps<typeof TooltipContent>["side"];
  align?: ComponentProps<typeof TooltipContent>["align"];
  sideOffset?: ComponentProps<typeof TooltipContent>["sideOffset"];
  className?: string;
  triggerClassName?: string;
  triggerRef?: Ref<HTMLElement>;
}

type TriggerChildProps = {
  className?: string;
  ref?: Ref<HTMLElement>;
};

const shortcutKbdBaseClassName =
  "rounded-md h-4 inline-flex items-center bg-tooltip-tag px-1.5 text-ui-xs font-medium text-tooltip-tag-foreground";

function setRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (!ref) {
    return;
  }
  if (typeof ref === "function") {
    ref(value);
    return;
  }
  ref.current = value;
}

export function ControlHintTooltip({
  children,
  title,
  label = typeof title === "string" ? title : undefined,
  visibleTitle,
  description,
  shortcut,
  standalone = false,
  open,
  onOpenChange,
  side = "top",
  align = "center",
  sideOffset = 2,
  className,
  triggerClassName,
  triggerRef,
}: ControlHintTooltipProps) {
  // Radix Root 始终受控：调用方的 open 只是覆盖值。若把 open 在 undefined 与布尔之间切换
  // 直接透传，Radix 会在受控/非受控间来回切换并告警，悬停状态也会丢失。
  const [hoverOpen, setHoverOpen] = useState(false);
  const [labelVisible, setLabelVisible] = useState(false);
  const triggerElementRef = useRef<HTMLElement | null>(null);
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        const element = triggerElementRef.current;
        const visible = Boolean(element && label && isTextFullyVisible(element, label));
        setLabelVisible(visible);
        // 没有任何触发器上看不到的内容：不打开，也不登记悬停，免得之后凭空弹出。
        if (visible && !visibleTitle && !shortcut && !description) return;
      }
      setHoverOpen(next);
      onOpenChange?.(next);
    },
    [description, label, onOpenChange, shortcut, visibleTitle],
  );
  // 调用方接管显隐（引导、错误提示）时，内容也由它决定。
  const shownTitle = labelVisible && open === undefined ? visibleTitle : title;
  const useAppleShortcutFont = isAppleKeyboardPlatform();
  const shortcutFontClassName = useAppleShortcutFont ? "tracking-normal" : "font-mono";
  const shortcutFontStyle = useAppleShortcutFont
    ? {
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Helvetica Neue", sans-serif',
      }
    : undefined;
  const isTriggerElement = isValidElement<TriggerChildProps>(children);
  const childRef = isTriggerElement ? children.props.ref : undefined;
  // Radix Tooltip/Dropdown/Popper 的 asChild trigger 会在 ref 变化时同步 setState。
  // 这里必须稳定 callback ref 身份，否则每次 render 都会触发 ref detach/attach 并形成更新循环。
  const composedTriggerRef = useCallback(
    (value: HTMLElement | null) => {
      triggerElementRef.current = value;
      setRef(childRef, value);
      setRef(triggerRef, value);
    },
    [childRef, triggerRef],
  );
  const trigger = isTriggerElement ? (
    cloneElement(children, {
      // 以前额外包一层 span，Radix Tooltip/Select/Popover 多层 asChild 组合时，
      // 事件和 ref 会落到不同 DOM 上，触发 SlotClone 渲染栈错误。这里直接合到真实触发器。
      className: cn("shrink-0", children.props.className, triggerClassName),
      ref: composedTriggerRef,
    })
  ) : (
    <span ref={composedTriggerRef} className={cn("inline-flex shrink-0", triggerClassName)}>
      {children}
    </span>
  );

  const shortcutKbd = shortcut ? (
    <kbd
      data-slot="kbd"
      className={cn(shortcutKbdBaseClassName, shortcutFontClassName, "shrink-0")}
      style={shortcutFontStyle}
    >
      {shortcut}
    </kbd>
  ) : null;

  // 大会话会为每条消息动作渲染大量 ControlHintTooltip，逐个创建 Provider
  // 会把 Radix 上下文树放大到消息数量级；共享 Provider 统一放在 Root。
  const tooltip = (
    <Tooltip open={open ?? hoverOpen} onOpenChange={handleOpenChange}>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent
        align={align}
        side={side}
        sideOffset={sideOffset}
        className={cn(
          description
            ? "max-w-72 flex-col items-start gap-1.5 px-3 py-2 text-left"
            : "max-w-[min(28rem,calc(100vw-1rem))] items-center gap-2 px-2.5 py-1 text-left has-data-[slot=kbd]:pr-1",
          !description && !shownTitle && "px-1",
          className,
        )}
      >
        {description ? (
          <>
            {shownTitle || shortcutKbd ? (
              <div className="flex w-full items-start justify-between gap-3">
                <span className="text-ui-sm font-medium leading-4 text-tooltip-foreground">
                  {shownTitle}
                </span>
                {shortcutKbd}
              </div>
            ) : null}
            <span className="max-w-64 text-ui-sm/relaxed text-tooltip-foreground/80">
              {description}
            </span>
          </>
        ) : (
          <>
            {shownTitle ? (
              // 无描述的提示过去同时受 max-w-xs 和 nowrap 约束，长中英文文案会越界裁剪。
              // 短提示继续按内容宽度展示，超过视口安全宽度时允许自然换行；显式换行用于结构化提示。
              <span className="text-ui-sm font-medium whitespace-pre-line break-words text-tooltip-foreground">
                {shownTitle}
              </span>
            ) : null}
            {shortcutKbd}
          </>
        )}
      </TooltipContent>
    </Tooltip>
  );

  // 少数组件需要支持脱离 Root 的 SSR/单测渲染；由封装按需补 Provider，
  // 避免业务层重新组合 Tooltip primitives，同时不让列表中的常规提示重复创建上下文。
  return standalone ? <TooltipProvider>{tooltip}</TooltipProvider> : tooltip;
}
