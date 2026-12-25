import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { GrapeRankItem } from '@/services/analytics/statsCalculator';

interface GrapeBarChartProps {
  primaryData: GrapeRankItem[];
  allData: GrapeRankItem[];
  onSelectGrape: (grape: string, primaryOnly: boolean) => void;
}

export function GrapeBarChart({ primaryData, allData, onSelectGrape }: GrapeBarChartProps) {
  const [mode, setMode] = useState<'primary' | 'all'>('primary');
  const data = mode === 'primary' ? primaryData : allData;

  return (
    <div className="rounded-2xl border border-subtle bg-surface p-4 shadow-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-primary">품종별 보유 Top 10</h3>
          <p className="text-[11px] text-secondary">막대 클릭 시 해당 품종 목록으로 이동</p>
        </div>

        <div className="flex rounded-xl border border-subtle bg-elevated p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setMode('primary')}
            className={`rounded-lg px-2.5 py-1 font-bold transition-colors ${
              mode === 'primary' ? 'bg-surface text-primary shadow-sm' : 'text-secondary'
            }`}
          >
            주품종
          </button>
          <button
            type="button"
            onClick={() => setMode('all')}
            className={`rounded-lg px-2.5 py-1 font-bold transition-colors ${
              mode === 'all' ? 'bg-surface text-primary shadow-sm' : 'text-secondary'
            }`}
          >
            전체 포함
          </button>
        </div>
      </div>

      {data.length === 0 ? (
        <div className="flex h-56 items-center justify-center text-xs text-secondary">
          품종이 등록된 보유 와인이 없습니다.
        </div>
      ) : (
        <div className="h-60">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={data}
              layout="vertical"
              margin={{ top: 4, right: 16, left: 4, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" horizontal={false} />
              <XAxis
                type="number"
                allowDecimals={false}
                tick={{ fill: 'var(--text-secondary)', fontSize: 11 }}
              />
              <YAxis
                type="category"
                dataKey="label"
                width={96}
                tick={{ fill: 'var(--text-primary)', fontSize: 11 }}
              />
              <Tooltip
                formatter={(value: number) => [`${value}병`, '보유']}
                contentStyle={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  borderRadius: '12px',
                  fontSize: '12px',
                  color: 'var(--text-primary)',
                }}
              />
              <Bar
                dataKey="count"
                fill="var(--brand-burgundy)"
                radius={[0, 6, 6, 0]}
                className="cursor-pointer"
                onClick={(entry) => {
                  const payload = entry?.payload as GrapeRankItem | undefined;
                  if (payload) onSelectGrape(payload.grape, mode === 'primary');
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
