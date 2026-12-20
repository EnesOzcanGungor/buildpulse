import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import type { SceneTimeseriesResponse } from '../lib/api';

interface MemoryChartProps {
  data: SceneTimeseriesResponse;
  dark: boolean;
}

export function MemorySlopeChart({ data, dark }: MemoryChartProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    // UI-3.1.4: Yüksek yoğunluklu zaman serisi için SVG yerine Canvas çizim motoru
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' });

    const textColor = dark ? '#cbd5e1' : '#334155';
    const gridColor = dark ? '#1e293b' : '#e2e8f0';
    const ramSeries = data.points.map((p) => [p.elapsed_scene_sec, p.managed_ram_mb]);
    const hitchSeries = data.points
      .filter((p) => p.user_hitch_flag === 1)
      .map((p) => [p.elapsed_scene_sec, p.managed_ram_mb]);
    const olsSeries = data.ols_line.map((p) => [p.elapsed_scene_sec, p.predicted_ram_mb]);

    const maxX = data.points.length > 0 ? data.points[data.points.length - 1]!.elapsed_scene_sec : 120;
    const crashPoint =
      data.crashes.length > 0
        ? [
            {
              name: `Sentry: ${data.crashes[0]!.exception_type}`,
              coord: [Math.min(maxX, Math.max(data.warmup_seconds + 10, Math.round(maxX * 0.92))), data.crashes[0]!.pre_crash_peak_ram_mb || (ramSeries[ramSeries.length - 1]?.[1] ?? 1200)],
              value: data.crashes[0]!.exception_type,
              itemStyle: { color: '#dc2626' },
            },
          ]
        : [];

    const option: echarts.EChartsOption = {
      animation: false,
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: dark ? '#0f172a' : '#ffffff',
        borderColor: dark ? '#334155' : '#cbd5e1',
        textStyle: { color: dark ? '#f8fafc' : '#0f172a', fontSize: 12 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [];
          if (list.length === 0) return '';
          const first = list[0] as { value?: [number, number] };
          const sec = first.value?.[0] ?? 0;
          const phase = sec <= data.warmup_seconds ? 'Isınma (Warm-Up · Hariç)' : 'Kararlı Durum (Steady-State)';
          const lines = [`<strong>t = ${sec} sn</strong> <span style="opacity:.7">(${phase})</span>`];
          for (const item of list as Array<{ seriesName?: string; color?: string; value?: [number, number] }>) {
            if (!item.value) continue;
            const formatted = item.value[1].toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
            lines.push(`<span style="display:inline-block;width:8px;height:8px;border-radius:99px;background:${item.color};margin-right:6px;"></span>${item.seriesName}: <strong>${formatted} MB</strong>`);
          }
          return lines.join('<br/>');
        },
      },
      legend: {
        top: 0,
        textStyle: { color: textColor, fontSize: 11 },
      },
      grid: { left: 60, right: 28, top: 52, bottom: 72 },
      xAxis: {
        type: 'value',
        name: 'Süre (sn)',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: textColor, fontSize: 11 },
        axisLabel: { color: textColor, fontSize: 11 },
        splitLine: { lineStyle: { color: gridColor } },
      },
      yAxis: {
        type: 'value',
        name: 'RAM (MB)',
        scale: true,
        nameTextStyle: { color: textColor, fontSize: 11 },
        axisLabel: {
          color: textColor,
          fontSize: 11,
          formatter: (v: number) => v.toLocaleString('tr-TR'),
        },
        splitLine: { lineStyle: { color: gridColor } },
      },
      dataZoom: [
        { type: 'inside', xAxisIndex: 0 },
        { type: 'slider', xAxisIndex: 0, height: 18, bottom: 8 },
      ],
      series: [
        {
          name: 'Managed RAM (MB)',
          type: 'line',
          showSymbol: false,
          lineStyle: { width: 2, color: '#0284c7' },
          areaStyle: { color: 'rgba(2, 132, 199, 0.12)' },
          data: ramSeries,
          markArea: {
            silent: true,
            itemStyle: { color: dark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.22)' },
            data: [
              [
                {
                  name: '60 sn Warm-Up\n(Hariç)',
                  xAxis: 0,
                  label: { color: textColor, fontSize: 10, position: 'insideTop' },
                },
                { xAxis: data.warmup_seconds },
              ],
            ],
          },
          markPoint:
            crashPoint.length > 0
              ? {
                  symbol: 'pin',
                  symbolSize: 42,
                  label: { color: '#fff', fontSize: 9, formatter: 'OOM' },
                  data: crashPoint,
                }
              : undefined,
        },
        ...(olsSeries.length > 0
          ? [
              {
                name: 'OLS Eğilim Doğrusu',
                type: 'line' as const,
                showSymbol: false,
                lineStyle: {
                  width: 2.5,
                  type: 'dashed' as const,
                  color: (data.ols_summary?.growth_10m_pct ?? 0) >= 15 ? '#dc2626' : '#059669',
                },
                data: olsSeries,
              },
            ]
          : []),
        ...(hitchSeries.length > 0
          ? [
              {
                name: 'F8 Takılma İşareti',
                type: 'scatter' as const,
                symbolSize: 9,
                itemStyle: { color: '#d97706', borderColor: '#fff', borderWidth: 1 },
                data: hitchSeries,
              },
            ]
          : []),
      ],
    };

    chart.setOption(option);
    const onResize = () => chart.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      chart.dispose();
    };
  }, [data, dark]);

  return <div ref={ref} className="w-full h-[300px]" />;
}

interface SegmentChartProps {
  data: SceneTimeseriesResponse;
  dark: boolean;
}

export function SegmentComparisonChart({ data, dark }: SegmentChartProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' });

    const textColor = dark ? '#cbd5e1' : '#334155';
    const gridColor = dark ? '#1e293b' : '#e2e8f0';
    const tierOrder = ['HP-LOW', 'HP-MID', 'HP-HIGH'];
    const ordered = tierOrder.map((t) => data.segment_comparison.find((s) => s.profile_tier === t));

    const labels = ['HP-LOW\n(Düşük)', 'HP-MID\n(Orta)', 'HP-HIGH\n(Yüksek)'];
    const p95Values = ordered.map((o) => o?.p95_frame_time_ms ?? 0);
    const drawValues = ordered.map((o) => o?.avg_draw_calls ?? 0);

    const option: echarts.EChartsOption = {
      animation: true,
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: dark ? '#0f172a' : '#ffffff',
        borderColor: dark ? '#334155' : '#cbd5e1',
        textStyle: { color: dark ? '#f8fafc' : '#0f172a', fontSize: 12 },
      },
      legend: {
        top: 0,
        textStyle: { color: textColor, fontSize: 11 },
      },
      grid: { left: 52, right: 58, top: 54, bottom: 46 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLabel: { color: textColor, fontSize: 11 },
        axisLine: { lineStyle: { color: gridColor } },
      },
      yAxis: [
        {
          type: 'value',
          name: 'P95 (ms)',
          nameTextStyle: { color: textColor, fontSize: 11 },
          axisLabel: { color: textColor, fontSize: 11 },
          splitLine: { lineStyle: { color: gridColor } },
        },
        {
          type: 'value',
          name: 'Draw Call',
          nameTextStyle: { color: textColor, fontSize: 11 },
          axisLabel: { color: textColor, fontSize: 11 },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: 'P95 Frame Time (ms)',
          type: 'bar',
          barWidth: '34%',
          data: p95Values.map((v) => ({
            value: v,
            itemStyle: {
              color: v > 33.3 ? '#dc2626' : v > 16.7 ? '#d97706' : '#0d9488',
              borderRadius: [6, 6, 0, 0],
            },
          })),
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: '#ef4444', type: 'dashed', width: 1.5 },
            label: {
              formatter: '33,3 ms Hedef (30 FPS)',
              color: '#dc2626',
              fontSize: 10,
              position: 'insideEndTop',
            },
            data: [{ yAxis: 33.3 }],
          },
        },
        {
          name: 'Ort. Draw Call',
          type: 'line',
          yAxisIndex: 1,
          symbolSize: 8,
          itemStyle: { color: '#6366f1' },
          lineStyle: { width: 2.5, color: '#6366f1' },
          data: drawValues,
        },
      ],
    };

    chart.setOption(option);
    const onResize = () => chart.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      chart.dispose();
    };
  }, [data, dark]);

  return <div ref={ref} className="w-full h-[300px]" />;
}
