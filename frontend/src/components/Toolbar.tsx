import React from 'react';
import {
  PlusCircle,
  Play,
  Square,
  OctagonX,
  Trash2,
  CheckCheck,
  SlidersHorizontal,
  CalendarClock,
  ListVideo,
  CircleStop,
} from 'lucide-react';
import type { Download } from '../types';
import { useI18n } from '../i18n';

interface ToolbarProps {
  selectedDownloads: Download[];
  activeCount: number;
  hasCompleted: boolean;
  isAnyQueueRunning: boolean;
  showLabels: boolean;
  onAddUrl: () => void;
  onResume: () => void;
  onStop: () => void;
  onStopAll: () => void;
  onDelete: () => void;
  onDeleteCompleted: () => void;
  onOptions: () => void;
  onScheduler: () => void;
  onStartQueue: () => void;
  onStopQueue: () => void;
}

type Tone = 'primary' | 'emerald' | 'sand' | 'rose' | 'teal' | 'navy' | 'mutedTeal';

interface ToolbarBtnProps {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  tone: Tone;
  showLabel: boolean;
  title?: string;
}

const TONE_CLASSES: Record<
  Tone,
  { button: string; iconWrap: string; iconText: string }
> = {
  primary: {
    button:
      'bg-gradient-to-br from-[#2BA1B9] via-[#1B7A94] to-[#094154] text-white shadow-sm shadow-[#094154]/25 ring-1 ring-inset ring-white/15 hover:from-[#32B2CC] hover:via-[#228DA8] hover:to-[#0C5269] hover:shadow-md hover:shadow-[#2BA1B9]/30',
    iconWrap: 'bg-transparent',
    iconText: 'text-white drop-shadow-xs',
  },
  emerald: {
    button: 'text-[#094154] hover:bg-emerald-50/90',
    iconWrap: 'bg-emerald-500/12 group-hover:bg-emerald-500/20',
    iconText: 'text-emerald-600',
  },
  sand: {
    button: 'text-[#094154] hover:bg-[#C5B095]/20',
    iconWrap: 'bg-[#C5B095]/30 group-hover:bg-[#C5B095]/45',
    iconText: 'text-[#8C6839]',
  },
  rose: {
    button: 'text-[#094154] hover:bg-rose-50/90 hover:text-rose-700',
    iconWrap: 'bg-rose-500/12 group-hover:bg-rose-500/20',
    iconText: 'text-rose-600',
  },
  teal: {
    button: 'text-[#094154] hover:bg-[#2BA1B9]/12',
    iconWrap: 'bg-[#2BA1B9]/15 group-hover:bg-[#2BA1B9]/25',
    iconText: 'text-[#2BA1B9]',
  },
  mutedTeal: {
    button: 'text-[#094154] hover:bg-[#4D909D]/12',
    iconWrap: 'bg-[#4D909D]/15 group-hover:bg-[#4D909D]/25',
    iconText: 'text-[#4D909D]',
  },
  navy: {
    button: 'text-[#094154] hover:bg-[#C1CCDF]/40',
    iconWrap: 'bg-[#C1CCDF]/45 group-hover:bg-[#C1CCDF]/70',
    iconText: 'text-[#094154]',
  },
};

const ToolbarButton: React.FC<ToolbarBtnProps> = ({
  label,
  icon,
  onClick,
  disabled,
  active,
  tone,
  showLabel,
  title,
}) => {
  const styles = TONE_CLASSES[tone];
  const base =
    'group relative flex flex-col items-center justify-center rounded-xl transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2BA1B9]';
  const padding = showLabel ? 'min-w-[68px] px-2.5 py-1.5 gap-1' : 'h-9 w-9';

  const stateClass = disabled
    ? 'cursor-not-allowed opacity-45 text-[#094154]/60'
    : active
    ? 'bg-[#2BA1B9]/15 text-[#094154] ring-1 ring-[#2BA1B9]/50 shadow-xs active:scale-[0.97]'
    : `${styles.button} active:scale-[0.97]`;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      title={title ?? label}
      className={`${base} ${padding} ${stateClass}`}
    >
      <span
        className={`flex items-center justify-center rounded-lg transition-transform duration-150 ${
          showLabel ? 'h-7 w-7' : 'h-7 w-7'
        } ${!disabled ? 'group-hover:-translate-y-0.5' : ''} ${
          active
            ? 'bg-[#2BA1B9] text-white'
            : `${styles.iconWrap} ${styles.iconText}`
        }`}
      >
        {icon}
      </span>
      {showLabel && (
        <span className="whitespace-nowrap text-[11px] font-semibold leading-none tracking-tight">
          {label}
        </span>
      )}
    </button>
  );
};

export const Toolbar: React.FC<ToolbarProps> = ({
  selectedDownloads,
  activeCount,
  hasCompleted,
  isAnyQueueRunning,
  showLabels,
  onAddUrl,
  onResume,
  onStop,
  onStopAll,
  onDelete,
  onDeleteCompleted,
  onOptions,
  onScheduler,
  onStartQueue,
  onStopQueue,
}) => {
  const { t } = useI18n();
  const hasSelection = selectedDownloads.length > 0;
  const canResume = selectedDownloads.some(
    (d) => d.status === 'paused' || d.status === 'queued' || d.status === 'error'
  );
  const canStop = selectedDownloads.some(
    (d) => d.status === 'downloading' || d.status === 'connecting'
  );

  return (
    <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[#C1CCDF]/80 bg-white px-3 py-2 shadow-[0_1px_2px_rgba(9,65,84,0.04)]">
      {/* Primary Add & Transfer Controls */}
      <ToolbarButton
        label={t('toolbar.addUrl')}
        icon={<PlusCircle size={18} strokeWidth={2.2} />}
        onClick={onAddUrl}
        tone="primary"
        showLabel={showLabels}
        title={t('toolbar.addUrlTitle')}
      />
      <ToolbarButton
        label={t('toolbar.resume')}
        icon={<Play size={17} strokeWidth={2.2} />}
        onClick={onResume}
        disabled={!canResume}
        tone="emerald"
        showLabel={showLabels}
        title={t('toolbar.resumeTitle')}
      />
      <ToolbarButton
        label={t('toolbar.stop')}
        icon={<Square size={16} strokeWidth={2.2} />}
        onClick={onStop}
        disabled={!canStop}
        tone="sand"
        showLabel={showLabels}
        title={t('toolbar.stopTitle')}
      />
      <ToolbarButton
        label={t('toolbar.stopAll')}
        icon={<OctagonX size={17} strokeWidth={2.1} />}
        onClick={onStopAll}
        disabled={activeCount === 0}
        tone="rose"
        showLabel={showLabels}
        title={t('toolbar.stopAllTitle')}
      />

      <div className="mx-1 h-9 w-px shrink-0 bg-[#C1CCDF]/75" />

      {/* Cleanup Controls */}
      <ToolbarButton
        label={t('toolbar.delete')}
        icon={<Trash2 size={17} strokeWidth={2} />}
        onClick={onDelete}
        disabled={!hasSelection}
        tone="rose"
        showLabel={showLabels}
        title={t('toolbar.deleteTitle')}
      />
      <ToolbarButton
        label={t('toolbar.deleteCompleted')}
        icon={<CheckCheck size={17} strokeWidth={2.1} />}
        onClick={onDeleteCompleted}
        disabled={!hasCompleted}
        tone="mutedTeal"
        showLabel={showLabels}
        title={t('toolbar.deleteCompletedTitle')}
      />

      <div className="mx-1 h-9 w-px shrink-0 bg-[#C1CCDF]/75" />

      {/* Settings & Queue Controls */}
      <ToolbarButton
        label={t('toolbar.options')}
        icon={<SlidersHorizontal size={17} strokeWidth={2} />}
        onClick={onOptions}
        tone="navy"
        showLabel={showLabels}
        title={t('toolbar.optionsTitle')}
      />
      <ToolbarButton
        label={t('toolbar.scheduler')}
        icon={<CalendarClock size={17} strokeWidth={2} />}
        onClick={onScheduler}
        tone="sand"
        showLabel={showLabels}
        title={t('toolbar.schedulerTitle')}
      />
      <ToolbarButton
        label={t('toolbar.startQueue')}
        icon={<ListVideo size={17} strokeWidth={2.1} />}
        onClick={onStartQueue}
        active={isAnyQueueRunning}
        tone="teal"
        showLabel={showLabels}
        title={t('toolbar.startQueueTitle')}
      />
      <ToolbarButton
        label={t('toolbar.stopQueue')}
        icon={<CircleStop size={17} strokeWidth={2.1} />}
        onClick={onStopQueue}
        disabled={!isAnyQueueRunning}
        tone="rose"
        showLabel={showLabels}
        title={t('toolbar.stopQueueTitle')}
      />
    </div>
  );
};
