import { useEffect, useRef } from "react";
import { echarts, type EChartsOption, type EChartsType } from "./echarts";

type Props = {
  option: EChartsOption;
  onPick?: (name: string) => void;
  className?: string;
};

export function EChart({ option, className, onPick }: Props) {
  const handler = useRef(onPick);
  handler.current = onPick;
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<EChartsType | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: "canvas" });
    chartRef.current = chart;
    chart.on("click", (p) => handler.current?.(p.name));
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption(option, true);
  }, [option]);

  return <div ref={ref} className={className} />;
}
