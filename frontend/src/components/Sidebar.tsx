import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Layers,
  FileArchive,
  FileText,
  Music,
  Cpu,
  Film,
  Folder,
  Clock,
  CheckCircle2,
  ListOrdered,
} from 'lucide-react';
import type { Category, CategorySummary, Queue, SidebarFilter } from '../types';
import { useI18n } from '../i18n';

interface SidebarProps {
  categories: Category[];
  queues: Queue[];
  summary: CategorySummary;
  activeFilter: SidebarFilter;
  onSelectFilter: (filter: SidebarFilter) => void;
}

const categoryIcon = (name: string) => {
  switch (name) {
    case 'Compressed':
      return <FileArchive size={15} />;
    case 'Documents':
      return <FileText size={15} />;
    case 'Music':
      return <Music size={15} />;
    case 'Programs':
      return <Cpu size={15} />;
    case 'Video':
      return <Film size={15} />;
    default:
      return <Folder size={15} />;
  }
};

const categoryIconColor = (name: string, selected: boolean) => {
  if (selected) {
    switch (name) {
      case 'Compressed':
        return 'text-amber-300';
      case 'Documents':
        return 'text-sky-300';
      case 'Music':
        return 'text-[#2BA1B9]';
      case 'Programs':
        return 'text-[#C1CCDF]';
      case 'Video':
        return 'text-violet-300';
      default:
        return 'text-[#C5B095]';
    }
  }
  switch (name) {
    case 'Compressed':
      return 'text-[#9A7342]';
    case 'Documents':
      return 'text-sky-600';
    case 'Music':
      return 'text-[#2BA1B9]';
    case 'Programs':
      return 'text-[#094154]';
    case 'Video':
      return 'text-violet-600';
    default:
      return 'text-[#4D909D]';
  }
};

export const Sidebar: React.FC<SidebarProps> = ({
  categories,
  queues,
  summary,
  activeFilter,
  onSelectFilter,
}) => {
  const { t, tCat } = useI18n();
  const [allExpanded, setAllExpanded] = useState(true);
  const [queuesExpanded, setQueuesExpanded] = useState(true);

  const isSelected = (candidate: SidebarFilter): boolean => {
    if (candidate.kind !== activeFilter.kind) return false;
    if (candidate.kind === 'category' && activeFilter.kind === 'category') {
      return candidate.category === activeFilter.category;
    }
    if (candidate.kind === 'queue' && activeFilter.kind === 'queue') {
      return candidate.queueName === activeFilter.queueName;
    }
    return true;
  };

  // Standard IDM 5 subcategories shown prominently under All Downloads, plus General/custom if present
  const primaryNames = ['Compressed', 'Documents', 'Music', 'Programs', 'Video'];
  const orderedCategories = [
    ...primaryNames
      .map((n) => categories.find((c) => c.name === n))
      .filter((c): c is Category => Boolean(c)),
    ...categories.filter((c) => !primaryNames.includes(c.name) && (c.name !== 'General' || (summary.categoryCounts['General'] ?? 0) > 0)),
  ];

  const rowClass = (selected: boolean) =>
    `group flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-all duration-150 ${
      selected
        ? 'bg-[#094154] text-white shadow-sm'
        : 'text-[#094154] hover:bg-[#C1CCDF]/40'
    }`;

  return (
    <aside className="flex w-44 sm:w-52 md:w-60 shrink-0 flex-col border-r border-[#C1CCDF]/80 bg-[#F8FAFC]">
      <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-[#4D909D]">
          {t('sidebar.categories')}
        </span>
        <span
          title={t('sidebar.totalCategories')}
          className="bg-gradient-to-br from-[#094154] to-[#2BA1B9] bg-clip-text text-[15px] font-bold leading-none tracking-tight text-transparent tabular-nums"
        >
          {orderedCategories.length}
        </span>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-2.5 pb-4">
        {/* All Downloads Tree */}
        <div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setAllExpanded((v) => !v)}
              className="flex h-6 w-5 shrink-0 items-center justify-center rounded text-[#4D909D] hover:bg-[#C1CCDF]/50"
              aria-label="Toggle categories"
            >
              {allExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            <button
              type="button"
              onClick={() => onSelectFilter({ kind: 'all' })}
              className={rowClass(isSelected({ kind: 'all' }))}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Layers
                  size={15}
                  className={isSelected({ kind: 'all' }) ? 'text-[#2BA1B9]' : 'text-[#2BA1B9]'}
                />
                <span className="truncate">{t('sidebar.allDownloads')}</span>
              </span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                  isSelected({ kind: 'all' })
                    ? 'bg-[#2BA1B9] text-white'
                    : 'bg-[#C1CCDF]/50 text-[#094154]/80'
                }`}
              >
                {summary.allCount}
              </span>
            </button>
          </div>

          {allExpanded && (
            <div className="mt-1 ml-5 space-y-0.5 border-l border-[#C1CCDF]/80 pl-2">
              {orderedCategories.map((cat) => {
                const selected = isSelected({ kind: 'category', category: cat.name });
                const count = summary.categoryCounts[cat.name] ?? cat.count ?? 0;
                return (
                  <button
                    key={cat.name}
                    type="button"
                    onClick={() => onSelectFilter({ kind: 'category', category: cat.name })}
                    className={rowClass(selected)}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <span className={categoryIconColor(cat.name, selected)}>
                        {categoryIcon(cat.name)}
                      </span>
                      <span className="truncate">{tCat(cat.name)}</span>
                    </span>
                    {count > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                          selected
                            ? 'bg-white/15 text-white'
                            : 'bg-[#C1CCDF]/45 text-[#094154]/75'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="my-2 border-t border-[#C1CCDF]/60" />

        {/* Unfinished */}
        <div className="pl-5">
          <button
            type="button"
            onClick={() => onSelectFilter({ kind: 'unfinished' })}
            className={rowClass(isSelected({ kind: 'unfinished' }))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <Clock
                size={15}
                className={isSelected({ kind: 'unfinished' }) ? 'text-[#C5B095]' : 'text-[#9A7342]'}
              />
              <span>{t('sidebar.unfinished')}</span>
            </span>
            {summary.unfinishedCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                  isSelected({ kind: 'unfinished' })
                    ? 'bg-[#C5B095] text-[#094154]'
                    : 'bg-[#C5B095]/35 text-[#094154]'
                }`}
              >
                {summary.unfinishedCount}
              </span>
            )}
          </button>
        </div>

        {/* Finished */}
        <div className="pl-5">
          <button
            type="button"
            onClick={() => onSelectFilter({ kind: 'finished' })}
            className={rowClass(isSelected({ kind: 'finished' }))}
          >
            <span className="flex items-center gap-2.5 truncate">
              <CheckCircle2
                size={15}
                className={isSelected({ kind: 'finished' }) ? 'text-emerald-300' : 'text-emerald-600'}
              />
              <span>{t('sidebar.finished')}</span>
            </span>
            {summary.finishedCount > 0 && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                  isSelected({ kind: 'finished' })
                    ? 'bg-[#2BA1B9] text-white'
                    : 'bg-[#C1CCDF]/50 text-[#094154]/80'
                }`}
              >
                {summary.finishedCount}
              </span>
            )}
          </button>
        </div>

        <div className="my-2 border-t border-[#C1CCDF]/60" />

        {/* Queues Tree */}
        <div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setQueuesExpanded((v) => !v)}
              className="flex h-6 w-5 shrink-0 items-center justify-center rounded text-[#4D909D] hover:bg-[#C1CCDF]/50"
              aria-label="Toggle queues"
            >
              {queuesExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            <button
              type="button"
              onClick={() => onSelectFilter({ kind: 'queues' })}
              className={rowClass(isSelected({ kind: 'queues' }))}
            >
              <span className="flex items-center gap-2.5 truncate">
                <ListOrdered size={15} className="text-[#4D909D]" />
                <span>{t('sidebar.queues')}</span>
              </span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                  isSelected({ kind: 'queues' })
                    ? 'bg-white/15 text-white'
                    : 'bg-[#C1CCDF]/50 text-[#094154]/75'
                }`}
              >
                {queues.length}
              </span>
            </button>
          </div>

          {queuesExpanded && (
            <div className="mt-1 ml-5 space-y-0.5 border-l border-[#C1CCDF]/80 pl-2">
              {queues.map((q) => {
                const selected = isSelected({ kind: 'queue', queueName: q.name });
                const count = summary.queueCounts[q.name] ?? q.itemCount ?? 0;
                return (
                  <button
                    key={q.name}
                    type="button"
                    onClick={() => onSelectFilter({ kind: 'queue', queueName: q.name })}
                    className={rowClass(selected)}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          q.isRunning
                            ? 'animate-pulse bg-[#2BA1B9]'
                            : selected
                            ? 'bg-white/50'
                            : 'bg-[#C1CCDF]'
                        }`}
                      />
                      <span className="truncate">{q.name}</span>
                    </span>
                    {count > 0 && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                          selected
                            ? 'bg-white/15 text-white'
                            : 'bg-[#C1CCDF]/45 text-[#094154]/75'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </nav>
    </aside>
  );
};
