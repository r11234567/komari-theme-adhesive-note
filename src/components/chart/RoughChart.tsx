import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import UplotReact from "uplot-react";
import type uPlot from "uplot";
import "uplot/dist/uPlot.min.css";

/**
 * 手绘风格的时序图表。
 *
 * 选 uPlot 而不是 recharts：Canvas 渲染，几千个点也不掉帧，且暴露 draw hook，
 * 可以直接接管描线过程画出手绘抖动。
 *
 * 抖动按数据点索引确定性生成，不是每帧随机——否则曲线会像在发抖。
 */

export interface ChartSeries {
  label: string;
  /** 与 timestamps 等长；null 表示该点缺数据 */
  values: (number | null)[];
  color: string;
}

interface Props {
  /** Unix 秒 */
  timestamps: number[];
  series: ChartSeries[];
  height?: number;
  /** y 轴数值格式化 */
  formatValue?: (value: number) => string;
  /** 固定 y 轴范围，如百分比图传 [0, 100] */
  range?: [number, number];
  /** 按实际绘图宽度抽稀；每个时间桶保留各序列峰、谷与断点 */
  adaptiveDensity?: boolean;
}

/** 确定性伪随机：同一索引永远得到同一偏移 */
function jitter(index: number, seed: number): number {
  const value = Math.sin((index + 1) * 12.9898 + seed * 78.233) * 43758.5453;
  return (value - Math.floor(value)) * 2 - 1;
}

/**
 * 把 `var(--x)` 解析成真实色值。
 *
 * uPlot 画在 Canvas 上，而 Canvas 的 strokeStyle 不认 CSS 变量——直接把
 * "var(--c-cpu)" 传进去会被当成无效值，所有线条一律退化成黑色。
 * 这里在渲染前从根元素上把变量读出来。
 */
function resolveColor(value: string, fallback = "#666"): string {
  const match = value.match(/^var\((--[^,)]+)\)$/);
  if (!match) return value;
  if (typeof window === "undefined") return fallback;
  const resolved = getComputedStyle(document.documentElement)
    .getPropertyValue(match[1])
    .trim();
  return resolved || fallback;
}

/**
 * 让长时间窗不把几千个采样硬挤进几百个像素，同时确保多任务场景下分桶数不随任务数坍塌。
 *
 * 按时间等宽分桶（桶数固定由渲染宽度决定，与 series.length 无关）：
 * - 桶内无任何有效采样时输出 null（保留真实断网/全丢包断点）；
 * - 桶内存在有效采样时默认取均值（保持基线平稳），若某侧极值偏离均值超过 30%
 *   则输出该极值以保留真实延迟尖峰，不让零星丢包或边缘采样把连续线切碎。
 */
// eslint-disable-next-line react-refresh/only-export-components
export function downsampleAligned(
  timestamps: number[],
  series: ChartSeries[],
  limit: number,
): { timestamps: number[]; series: ChartSeries[] } {
  const count = timestamps.length;
  const bucketCount = Math.max(2, Math.floor(limit));
  if (count <= bucketCount || count <= 2 || series.length === 0) {
    return { timestamps, series };
  }

  const first = timestamps[0];
  const last = timestamps[count - 1];
  const span = last - first;
  if (!(span > 0)) {
    return { timestamps, series };
  }

  const bucketDuration = span / bucketCount;
  const timeSum = new Float64Array(bucketCount);
  const timeCount = new Int32Array(bucketCount);
  const seriesCount = series.length;
  const valueSum = series.map(() => new Float64Array(bucketCount));
  const valueCount = series.map(() => new Int32Array(bucketCount));
  const valueMin = series.map(() => new Float64Array(bucketCount).fill(Number.POSITIVE_INFINITY));
  const valueMax = series.map(() => new Float64Array(bucketCount).fill(Number.NEGATIVE_INFINITY));

  for (let i = 0; i < count; i++) {
    const rawBucket = Math.floor((timestamps[i] - first) / bucketDuration);
    const bucket = Math.min(bucketCount - 1, Math.max(0, rawBucket));
    timeSum[bucket] += timestamps[i];
    timeCount[bucket] += 1;

    for (let s = 0; s < seriesCount; s++) {
      const value = series[s].values[i];
      if (value != null && Number.isFinite(value)) {
        valueSum[s][bucket] += value;
        valueCount[s][bucket] += 1;
        if (value < valueMin[s][bucket]) valueMin[s][bucket] = value;
        if (value > valueMax[s][bucket]) valueMax[s][bucket] = value;
      }
    }
  }

  const outTimestamps: number[] = [];
  const outValues: (number | null)[][] = series.map(() => []);

  for (let bucket = 0; bucket < bucketCount; bucket++) {
    const tCount = timeCount[bucket];
    if (tCount === 0) continue;
    outTimestamps.push(Math.round(timeSum[bucket] / tCount));

    for (let s = 0; s < seriesCount; s++) {
      const vCount = valueCount[s][bucket];
      if (vCount === 0) {
        outValues[s].push(null);
        continue;
      }
      const mean = valueSum[s][bucket] / vCount;
      const upDev = valueMax[s][bucket] - mean;
      const downDev = mean - valueMin[s][bucket];
      const extDev = Math.max(upDev, downDev);
      const isSpike = mean > 0 && extDev > mean * 0.3;
      outValues[s].push(isSpike ? (upDev >= downDev ? valueMax[s][bucket] : valueMin[s][bucket]) : mean);
    }
  }

  return {
    timestamps: outTimestamps,
    series: series.map((item, s) => ({
      ...item,
      values: outValues[s],
    })),
  };
}

export function RoughChart({
  timestamps,
  series,
  height = 220,
  formatValue,
  range,
  adaptiveDensity = false,
}: Props) {
  const { i18n } = useTranslation();
  const currentLocale = i18n.language || "en";
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [fontsReady, setFontsReady] = useState(
    () => typeof document === "undefined" || !document.fonts,
  );
  // uPlot 需要显式像素宽度，跟随容器变化
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const updateWidth = () => {
      const next = element.getBoundingClientRect().width;
      if (next > 0) setWidth(Math.floor(next));
    };
    updateWidth();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateWidth, { passive: true });
      return () => window.removeEventListener("resize", updateWidth);
    }
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (next && next > 0) setWidth(Math.floor(next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Canvas 在字体下载完成前绘制会永久留下 fallback 字形；字体就绪后重建一次
  // options，确保坐标轴和页面其余文字使用同一套手写字体。
  useEffect(() => {
    if (!document.fonts) return;
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) setFontsReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const sampled = useMemo(
    () =>
      adaptiveDensity
        ? downsampleAligned(
            timestamps,
            series,
            Math.max(120, Math.min(240, Math.floor(width / 2))),
          )
        : { timestamps, series },
    [adaptiveDensity, series, timestamps, width],
  );

  const data = useMemo(
    () =>
      [
        sampled.timestamps,
        ...sampled.series.map((s) => s.values),
      ] as unknown as uPlot.AlignedData,
    [sampled],
  );

  const options = useMemo<uPlot.Options>(() => {
    const axisColor = resolveColor("var(--ink-muted)", "#4a4a45");
    const gridColor = resolveColor("var(--rule-color)", "rgba(0,0,0,.18)");
    const firstTime = sampled.timestamps[0] ?? 0;
    const lastTime = sampled.timestamps.at(-1) ?? firstTime;
    const duration = Math.max(0, lastTime - firstTime);
    const showSeconds = duration <= 10 * 60;
    const showDate = duration > 12 * 60 * 60;
    const isNarrow = width < 420;
    const timeFormatter = new Intl.DateTimeFormat(currentLocale, {
      hour: "2-digit",
      minute: "2-digit",
      second: showSeconds ? "2-digit" : undefined,
      hourCycle: "h23",
    });
    const dateFormatter = new Intl.DateTimeFormat(currentLocale, {
      month: "numeric",
      day: "numeric",
    });
    const axisFont = isNarrow
      ? '14px "Architects Daughter", "LXGW WenKai Subset", ui-sans-serif, system-ui, sans-serif'
      : '17px "Architects Daughter", "LXGW WenKai Subset", ui-sans-serif, system-ui, sans-serif';

    // 跨点连线阈值：短窗口/非压缩模式下至少 10 分钟（600秒），在抽稀时同时覆盖桶宽，
    // 确保正常探测间隔平滑连线，遇到大跨度掉线则保持断开。
    const bucketSeconds =
      adaptiveDensity && sampled.timestamps.length > 1
        ? duration / Math.max(1, sampled.timestamps.length - 1)
        : 0;
    const maxGapSeconds = Math.max(600, duration / 25, bucketSeconds * 3);

    return {
      width,
      height,
      // 图表是数据的可视化补充，键盘用户可通过下方的数值读到同样的信息
      cursor: { show: true, y: false },
      legend: { show: false },
      scales: {
        x: { time: true },
        y: range ? { range: () => range } : {},
      },
      axes: [
        {
          stroke: axisColor,
          grid: { stroke: gridColor, width: 0.8, dash: [2, 8] },
          ticks: { stroke: gridColor, width: 1, size: 4 },
          font: axisFont,
          size: isNarrow ? 38 : 46,
          gap: 10,
          // uPlot 的默认日期轴会把日期拆成第二行，多个小图并排时显得零碎。
          // 这里统一成稀疏单行：实时带秒，日内只显示时分，长窗口补月/日。
          space: isNarrow
            ? showDate
              ? 112
              : showSeconds
                ? 88
                : 74
            : showDate
              ? 148
              : showSeconds
                ? 116
                : 104,
          values: (_self, splits) =>
            splits.map((value) => {
              const date = new Date(value * 1_000);
              const time = timeFormatter.format(date);
              return showDate ? `${dateFormatter.format(date)}  ${time}` : time;
            }),
        },
        {
          stroke: axisColor,
          grid: { stroke: gridColor, width: 1, dash: [3, 5] },
          ticks: { stroke: gridColor, width: 1 },
          font: axisFont,
          // 够宽才不会把「16Mbps」这类标签从左边裁掉半个字符
          size: isNarrow ? 64 : 86,
          values: formatValue
            ? (_self, splits) => splits.map((v) => formatValue(v))
            : undefined,
        },
      ],
      series: [
        {},
        ...series.map((s, index) => ({
          label: s.label,
          stroke: resolveColor(s.color),
          width: 1.8,
          points: { show: false },
          /**
           * 接管描线：沿折线逐点加一点垂直抖动，画出手绘感。
           * 在时间跨度合理的正常采样间隔内保持平滑连线，遇到较长的大片掉线区间则
           * 严格断开，单点则绘制点标记。
           */
          paths: (
            self: uPlot,
            seriesIndex: number,
            idx0: number,
            idx1: number,
          ) => {
            const path = new Path2D();
            const xs = self.data[0];
            const ys = self.data[seriesIndex] as (number | null)[];
            let lastValidIdx = -1;
            let lastValidX = 0;
            let lastValidY = 0;
            let segmentPoints = 0;

            for (let i = idx0; i <= idx1; i++) {
              const y = ys[i];
              if (y == null) {
                continue;
              }
              const cx = self.valToPos(xs[i] as number, "x", true);
              const cy = self.valToPos(y, "y", true) + jitter(i, index + 1) * 1.1;

              if (lastValidIdx !== -1) {
                const timeDiff = (xs[i] as number) - (xs[lastValidIdx] as number);
                if (timeDiff <= maxGapSeconds) {
                  path.lineTo(cx, cy);
                  segmentPoints++;
                } else {
                  // 大跨度掉线/离线断开：如果前一段只有一个孤立点，画一个实心小圆点
                  if (segmentPoints === 1) {
                    path.arc(lastValidX, lastValidY, 1.8, 0, Math.PI * 2);
                  }
                  path.moveTo(cx, cy);
                  segmentPoints = 1;
                }
              } else {
                path.moveTo(cx, cy);
                segmentPoints = 1;
              }

              lastValidIdx = i;
              lastValidX = cx;
              lastValidY = cy;
            }

            if (segmentPoints === 1) {
              path.arc(lastValidX, lastValidY, 1.8, 0, Math.PI * 2);
            }

            return { stroke: path };
          },
        })),
      ],
    };
    // fontsReady 不出现在上面的表达式里，但必须留在依赖里：它变化时要重建一份
    // 新的 options 对象，uPlot 才会用已下载好的手写体重画坐标轴。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    width,
    height,
    series,
    sampled.timestamps,
    range,
    formatValue,
    fontsReady,
    currentLocale,
    adaptiveDensity,
  ]);

  return (
    <div ref={containerRef} className="km-load-chart">
      {width > 0 ? <UplotReact options={options} data={data} /> : null}
    </div>
  );
}
