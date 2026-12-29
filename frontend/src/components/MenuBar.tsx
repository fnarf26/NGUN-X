import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Play,
  Square,
  OctagonX,
  Trash2,
  CheckCheck,
  Settings,
  CalendarClock,
  FolderOpen,
  FileCheck2,
  PanelLeft,
  Tag,
  Info,
  Gauge,
  LogOut,
  Radio,
} from 'lucide-react';
import { AppLogo } from './AppLogo';
import type { BridgeStatus, Download } from '../types';
import { formatSpeed } from '../utils/format';

interface MenuBarProps {
  selectedDownload: Download | null;
  bridgeStatus: BridgeStatus;
  showSidebar: boolean;
  showToolbarLabels: boolean;
  onAddUrl: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onResume: () => void;
  onStop: () => void;
  onStopAll: () => void;
  onDelete: () => void;
  onDeleteCompleted: () => void;
  onOpenOptions: () => void;
  onOpenScheduler: () => void;
  onToggleGlobalLimiter: () => void;
  onToggleSidebar: () => void;
  onToggleToolbarLabels: () => void;
  onOpenAbout: () => void;
  onQuit: () => void;
}

type MenuKey = 'Tasks' | 'File' | 'Downloads' | 'View' | 'Help';

interface MenuItem {
  label?: string;
  shortcut?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  danger?: boolean;
  divider?: boolean;
  checked?: boolean;
  onClick?: () => void;
}

export const MenuBar: React.FC<MenuBarProps> = ({
  selectedDownload,
  bridgeStatus,
  showSidebar,
  showToolbarLabels,
  onAddUrl,
  onOpenFile,
  onOpenFolder,
  onResume,
  onStop,
  onStopAll,
  onDelete,
  onDeleteCompleted,
  onOpenOptions,
  onOpenScheduler,
  onToggleGlobalLimiter,
  onToggleSidebar,
  onToggleToolbarLabels,
  onOpenAbout,
  onQuit,
}) => {
  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const canOpenFile = selectedDownload?.status === 'completed';
  const hasSelection = Boolean(selectedDownload);
  const isSelectedActive =
    selectedDownload?.status === 'downloading' || selectedDownload?.status === 'connecting';

  const menus: Record<MenuKey, MenuItem[]> = {
    Tasks: [
      { label: 'Add new download...', shortcut: 'Ctrl+N', icon: <Plus size={14} />, onClick: onAddUrl },
      { divider: true },
      { label: 'Scheduler & Queues...', icon: <CalendarClock size={14} />, onClick: onOpenScheduler },
      { label: 'Options', shortcut: 'Ctrl+,', icon: <Settings size={14} />, onClick: onOpenOptions },
      { divider: true },
      { label: 'Exit NGUN-X', shortcut: 'Alt+F4', icon: <LogOut size={14} />, danger: true, onClick: onQuit },
    ],
    File: [
      { label: 'Open file', icon: <FileCheck2 size={14} />, disabled: !canOpenFile, onClick: onOpenFile },
      { label: 'Open containing folder', icon: <FolderOpen size={14} />, disabled: !hasSelection, onClick: onOpenFolder },
      { divider: true },
      { label: 'Remove selected', shortcut: 'Del', icon: <Trash2 size={14} />, disabled: !hasSelection, danger: true, onClick: onDelete },
    ],
    Downloads: [
      { label: 'Resume selected', icon: <Play size={14} />, disabled: !hasSelection || isSelectedActive || canOpenFile, onClick: onResume },
      { label: 'Stop selected', icon: <Square size={14} />, disabled: !isSelectedActive, onClick: onStop },
      { label: 'Stop all downloads', icon: <OctagonX size={14} />, onClick: onStopAll },
      { divider: true },
      { label: 'Delete completed', icon: <CheckCheck size={14} />, onClick: onDeleteCompleted },
      { divider: true },
      {
        label: bridgeStatus.globalSpeedLimitOn ? 'Disable Speed Limiter' : 'Enable Speed Limiter',
        icon: <Gauge size={14} />,
        checked: bridgeStatus.globalSpeedLimitOn,
        onClick: onToggleGlobalLimiter,
      },
      { label: 'Options...', icon: <Settings size={14} />, onClick: onOpenOptions },
    ],
    View: [
      {
        label: 'Categories Sidebar',
        icon: <PanelLeft size={14} />,
        checked: showSidebar,
        onClick: onToggleSidebar,
      },
      {
        label: 'Toolbar Labels',
        icon: <Tag size={14} />,
        checked: showToolbarLabels,
        onClick: onToggleToolbarLabels,
      },
    ],
    Help: [
      { label: 'Localhost Bridge Info', icon: <Radio size={14} />, onClick: onOpenOptions },
      { divider: true },
      { label: 'About NGUN-X', icon: <Info size={14} />, onClick: onOpenAbout },
    ],
  };

  const menuKeys: MenuKey[] = ['Tasks', 'File', 'Downloads', 'View', 'Help'];

  return (
    <header
      ref={barRef}
      className="relative z-40 flex h-10 shrink-0 items-center justify-between bg-[#094154] px-3 text-white shadow-sm"
    >
      {/* Left: Brand Emblem + IDM-style Top Menu Bar */}
      <div className="flex items-center gap-1">
        <div className="mr-3 flex items-center gap-2 pr-2.5 border-r border-white/15">
          <AppLogo size={26} />
          <span className="text-sm font-bold tracking-wider text-white">
            NGUN<span className="text-[#2BA1B9]">-X</span>
          </span>
        </div>

        <nav className="flex items-center gap-0.5" aria-label="Main menu">
          {menuKeys.map((key) => {
            const isOpen = openMenu === key;
            return (
              <div key={key} className="relative">
                <button
                  type="button"
                  onClick={() => setOpenMenu(isOpen ? null : key)}
                  onMouseEnter={() => openMenu && setOpenMenu(key)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    isOpen
                      ? 'bg-[#2BA1B9] text-white'
                      : 'text-white/85 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {key}
                </button>

                {isOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-56 rounded-xl border border-[#C1CCDF] bg-white py-1.5 text-[#094154] shadow-xl ring-1 ring-[#094154]/5">
                    {menus[key].map((item, idx) =>
                      item.divider ? (
                        <div key={idx} className="my-1 border-t border-[#C1CCDF]/60" />
                      ) : (
                        <button
                          key={item.label}
                          type="button"
                          disabled={item.disabled}
                          onClick={() => {
                            setOpenMenu(null);
                            item.onClick?.();
                          }}
                          className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors ${
                            item.disabled
                              ? 'cursor-not-allowed text-[#094154]/35'
                              : item.danger
                              ? 'text-rose-600 hover:bg-rose-50'
                              : 'text-[#094154] hover:bg-[#2BA1B9]/12'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 font-medium">
                            <span className={item.disabled ? 'opacity-40' : 'text-[#4D909D]'}>
                              {item.icon}
                            </span>
                            {item.label}
                          </span>
                          <span className="flex items-center gap-1.5">
                            {item.checked && (
                              <span className="h-2 w-2 rounded-full bg-[#2BA1B9]" />
                            )}
                            {item.shortcut && (
                              <span className="text-[10px] text-[#094154]/45">{item.shortcut}</span>
                            )}
                          </span>
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      </div>

      {/* Right: Live Aggregate Speed & Localhost Bridge Indicator */}
      <div className="hidden sm:flex items-center gap-2.5 text-[11px] shrink-0">
        {bridgeStatus.totalTransferRate > 0 && (
          <div className="flex items-center gap-1.5 rounded-full bg-[#2BA1B9]/25 px-2.5 py-0.5 font-semibold text-white tabular-nums">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#2BA1B9]" />
            {formatSpeed(bridgeStatus.totalTransferRate)}
          </div>
        )}
        <button
          type="button"
          onClick={onOpenOptions}
          title={`Localhost Browser Bridge: http://${bridgeStatus.address}`}
          className="flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-0.5 text-white/85 transition-colors hover:bg-white/20"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              bridgeStatus.running ? 'bg-emerald-400' : 'bg-[#C5B095]'
            }`}
          />
          <span className="font-medium">Bridge :{bridgeStatus.address.split(':')[1] || '45890'}</span>
        </button>
      </div>
    </header>
  );
};
