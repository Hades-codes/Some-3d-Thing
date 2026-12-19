export type AppTab = 'studio' | 'gallery' | 'benchmark' | 'pipeline' | 'tests';

interface HeaderProps {
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  onNewJob: () => void;
  onOpenTour?: () => void;
}

const NAV_ITEMS: Array<{ id: AppTab; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'gallery', label: 'Gallery' },
  { id: 'benchmark', label: 'Benchmark' },
  { id: 'pipeline', label: 'Pipeline' },
  { id: 'tests', label: 'Tests' },
];

export function Header({ activeTab, onTabChange, onNewJob, onOpenTour }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#E4E7EC] bg-[#FFFFFF]/95">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-8 px-6 lg:px-8">
        <button
          type="button"
          onClick={() => onTabChange('studio')}
          className="font-display text-lg font-bold tracking-tight text-[#111318] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-sm"
        >
          Forma3D
        </button>

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded-sm ${
                  active ? 'text-[#111318]' : 'text-[#667085] hover:text-[#111318]'
                }`}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-[#111318]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenTour && (
            <button
              type="button"
              onClick={onOpenTour}
              aria-label="Open onboarding tour"
              title="Quick Tour & Help"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#DCE1E8] text-xs font-semibold text-[#475467] hover:bg-[#F8F9FB] hover:text-[#111318]"
            >
              ?
            </button>
          )}
          <button
            type="button"
            onClick={onNewJob}
            className="rounded-lg bg-[#111318] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#232732] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
          >
            New Job
          </button>
        </div>
      </div>

      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center gap-5 border-t border-[#ECEEF2] px-6 py-2 overflow-x-auto"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`text-xs font-medium whitespace-nowrap shrink-0 pb-0.5 ${
                active ? 'text-[#111318] border-b border-[#111318]' : 'text-[#667085]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
