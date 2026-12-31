import { useId } from "react";
import { cn } from "@/components/lib/utils.js";
import type { ThoughtLevelGauge } from "@/chat-input-toolbar/thoughtLevelOptions.js";

/** 轮廓与沟回沿用 lucide `brain` 的线稿，和工具条其他图标同一套线宽与圆角。 */
const HEMISPHERES =
  "M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z" +
  "M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z";
const INNER_FOLD = "M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4";
const OUTER_FOLDS =
  "M6.003 5.125A3 3 0 0 0 6.402 6.5M17.997 5.125A3 3 0 0 1 17.598 6.5" +
  "M3.477 10.896a4 4 0 0 1 1.7-.95M20.523 10.896a4 4 0 0 0-1.7-.95" +
  "M4.033 17.483A4 4 0 0 0 6 18M19.967 17.483A4 4 0 0 1 18 18";
/** 两个半球合成的外轮廓，最高档沿它外扩一圈。 */
const SHELL =
  "M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18" +
  "a4 4 0 1 0 7.967-.517 4 4 0 0 0 .556-6.588 4 4 0 0 0-2.526-5.77A3 3 0 1 0 12 5Z";
/** 光环与大脑之间留 1px 左右的缝；整圈比图标外框只多出 1px 多，不会碰到旁边的文字。 */
const HALO_GAP = 5.4;
const HALO_WIDTH = 1.4;

/** 含描边的大脑上下沿（viewBox 单位）。 */
const BRAIN_TOP = 1;
const BRAIN_BOTTOM = 23;
/** 遮罩画布比 viewBox 大一圈，描边不会被切掉。 */
const CANVAS = { x: -4, y: -4, width: 32, height: 32 };

/** 实心部分的上沿；空档与满档都退到画布边缘，轮廓上不会残留一条线。 */
function waterline(fill: number): number {
  if (fill <= 0) return CANVAS.y + CANVAS.height;
  if (fill >= 1) return CANVAS.y;
  return BRAIN_BOTTOM - (BRAIN_BOTTOM - BRAIN_TOP) * fill;
}

/**
 * 思考等级图标：大脑从下往上变成实心，档位越高实心越多；最高档全部填满，外面再套一圈光环。
 * 水位线以上是半透明线稿，以下是挖出沟回的实心，任何一档都还认得出是大脑。
 */
export function ThoughtLevelIcon({
  gauge,
  animated = false,
  className,
}: {
  gauge: ThoughtLevelGauge;
  /** 切换档位时水位移动、光环扩出一次；菜单里的静态图例不需要。 */
  animated?: boolean;
  className?: string;
}) {
  const id = useId();
  const solidMask = `${id}-solid`;
  const outlineMask = `${id}-outline`;
  const haloMask = `${id}-halo`;
  const water = {
    ...CANVAS,
    y: 0,
    className: animated
      ? "transition-transform duration-200 ease-out motion-reduce:transition-none"
      : undefined,
    style: { transform: `translateY(${waterline(gauge.fill)}px)` },
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-thought-fill={gauge.fill}
      data-thought-peak={gauge.peak || undefined}
      className={cn(
        "pointer-events-none size-4 shrink-0 overflow-visible",
        gauge.peak ? "text-brand" : "text-current",
        className,
      )}
    >
      <mask id={solidMask} maskUnits="userSpaceOnUse" {...CANVAS}>
        <rect {...water} fill="white" />
        <path
          d={`M12 2V22${INNER_FOLD}${OUTER_FOLDS}`}
          stroke="black"
          strokeWidth="1.5"
          fill="none"
        />
      </mask>
      <mask id={outlineMask} maskUnits="userSpaceOnUse" {...CANVAS}>
        <rect {...CANVAS} fill="white" />
        <rect {...water} fill="black" />
      </mask>
      <g mask={`url(#${outlineMask})`} stroke="currentColor" strokeWidth="2" opacity="0.55">
        <path d={HEMISPHERES} />
        <path d={INNER_FOLD} />
      </g>
      <path
        d={HEMISPHERES}
        mask={`url(#${solidMask})`}
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="2"
      />
      {gauge.peak ? (
        <g className={animated ? "thought-level-peak" : undefined}>
          <mask id={haloMask} maskUnits="userSpaceOnUse" {...CANVAS}>
            <rect {...CANVAS} fill="white" />
            <path d={SHELL} fill="black" stroke="black" strokeWidth={HALO_GAP} />
          </mask>
          <path
            d={SHELL}
            mask={`url(#${haloMask})`}
            stroke="currentColor"
            strokeWidth={HALO_GAP + HALO_WIDTH * 2}
            opacity="0.7"
          />
        </g>
      ) : null}
    </svg>
  );
}
