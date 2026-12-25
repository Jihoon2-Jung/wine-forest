import { BarChart3, Grid3x3, History, Plus, Wine } from 'lucide-react';
import { NavLink, useLocation } from 'react-router-dom';
import { useWineStore } from '@/store/useWineStore';

const LEFT_NAV_ITEMS = [
  { to: '/', label: '목록', icon: Wine, end: true },
  { to: '/cellar', label: '셀러', icon: Grid3x3, end: false },
] as const;

const RIGHT_NAV_ITEMS = [
  { to: '/history', label: '이력', icon: History, end: false },
  { to: '/stats', label: '통계', icon: BarChart3, end: false },
] as const;

export function BottomNav() {
  const openQuickAdd = useWineStore((s) => s.openQuickAdd);
  const location = useLocation();

  const renderTab = ({
    to,
    label,
    icon: Icon,
    end,
  }: {
    to: string;
    label: string;
    icon: typeof Wine;
    end: boolean;
  }) => (
    <NavLink
      key={to}
      to={to}
      end={end}
      onClick={() => {
        if (location.pathname === to) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }}
      className={({ isActive }) =>
        `flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
          isActive ? 'text-forest' : 'text-secondary hover:text-primary'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <span
            className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
              isActive ? 'bg-forest/15' : ''
            }`}
          >
            <Icon className="h-5 w-5" />
          </span>
          <span>{label}</span>
        </>
      )}
    </NavLink>
  );

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-30 border-t border-subtle bg-surface/95 backdrop-blur-md pb-safe lg:hidden"
      aria-label="하단 내비게이션"
    >
      <div className="grid h-16 grid-cols-5">
        {LEFT_NAV_ITEMS.map(renderTab)}

        {/* 중앙 통합 입고 액션 (+ 입고) — 플로팅 FAB 가림 해소 */}
        <button
          type="button"
          onClick={() => openQuickAdd(null)}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold text-forest transition-transform active:scale-95"
          aria-label="와인 입고"
        >
          <span className="flex h-7 w-11 items-center justify-center rounded-full bg-forest text-white shadow-sm">
            <Plus className="h-5 w-5" />
          </span>
          <span>입고</span>
        </button>

        {RIGHT_NAV_ITEMS.map(renderTab)}
      </div>
    </nav>
  );
}
