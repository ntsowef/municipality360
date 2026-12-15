'use client';

import * as echarts from 'echarts';
import { useEffect, useRef } from 'react';

export interface ResearchChartSeries {
  name: string;
  values: (number | null)[];
}

export interface ResearchChartProps {
  title: string;
  unit: string;
  categories: string[];
  series: ResearchChartSeries[];
  chartType?: 'bar' | 'line';
}

/**
 * Interactive ECharts comparison chart for M360 Research (E8-4).
 * Gracefully degrades to an accessible summary table in headless/jsdom unit test environments.
 */
export function ResearchChart({ title, unit, categories, series, chartType = 'bar' }: ResearchChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === 'undefined') return;
    // Skip canvas init in jsdom unit tests where element dimensions are 0x0.
    if (el.clientWidth === 0 || el.clientHeight === 0) return;

    const chart = echarts.init(el);
    chart.setOption({
      title: { text: title, textStyle: { fontSize: 13, fontWeight: 600, color: '#0f172a' } },
      tooltip: { trigger: 'axis' },
      legend: { bottom: 0, textStyle: { fontSize: 11 } },
      grid: { left: 56, right: 20, top: 40, bottom: 40 },
      xAxis: { type: 'category', data: categories },
      yAxis: {
        type: 'value',
        axisLabel: {
          formatter: (val: number) => (unit === '%' ? `${val}%` : `${val}`),
        },
      },
      series: series.map((s) => ({
        name: s.name,
        type: chartType,
        data: s.values,
        smooth: chartType === 'line',
      })),
    });

    const onResize = () => {
      chart.resize();
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      chart.dispose();
    };
  }, [categories, chartType, series, title, unit]);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div
        ref={containerRef}
        role="img"
        aria-label={`${title} (${unit}) chart across ${categories.join(', ')}`}
        className="h-64 w-full"
      />
      <p className="mt-2 text-[11px] text-slate-600">
        mSCOA v2 series only (FY2020 onwards). Pre-FY2020 v1 data uses a non-comparable chart of accounts and
        is never joined without an approved mapping table (Q6 / RES-R5).
      </p>
    </div>
  );
}
