import React, { useEffect, useRef } from 'react';
import {
  Activity,
  Play,
  Square,
  FileCheck2,
  FolderOpen,
  Copy,
  Trash2,
} from 'lucide-react';
import type { Download } from '../types';
import { useI18n } from '../i18n';

interface ContextMenuProps {
  x: number;
  y: number;
  download: Download;
  onClose: () => void;
  onOpenProgress: () => void;
  onResume: () => void;
  onStop: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onCopyUrl: () => void;
  onDelete: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  x,
  y,
  download,
  onClose,
  onOpenProgress,
  onResume,
  onStop,
  onOpenFile,
  onOpenFolder,
  onCopyUrl,
  onDelete,
}) => {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onEsc);
    };
  }, [onClose]);

  const isActive = download.status === 'downloading' || download.status === 'connecting';
  const isCompleted = download.status === 'completed';

  // Clamp coordinates so menu stays inside viewport
  const left = Math.min(x, window.innerWidth - 220);
  const top = Math.min(y, window.innerHeight - 280);

  const btn = (label: string, icon: React.ReactNode, onClick: () => void, disabled = false, danger = false) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        onClose();
        onClick();
      }}
      className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs font-medium transition-colors ${
        disabled
          ? 'cursor-not-allowed text-[#094154]/35'
          : danger
          ? 'text-rose-600 hover:bg-rose-50'
          : 'text-[#094154] hover:bg-[#2BA1B9]/12'
      }`}
    >
      <span className={disabled ? 'opacity-40' : danger ? 'text-rose-500' : 'text-[#4D909D]'}>
        {icon}
      </span>
      {label}
    </button>
  );

  return (
    <div
      ref={menuRef}
      style={{ left, top }}
      className="fixed z-50 w-52 rounded-xl border border-[#C1CCDF] bg-white py-1.5 shadow-xl ring-1 ring-[#094154]/10"
    >
      {btn(t('ctx.downloadProgress'), <Activity size={14} />, onOpenProgress)}
      <div className="my-1 border-t border-[#C1CCDF]/60" />
      {btn(t('ctx.resumeDownload'), <Play size={14} />, onResume, isActive || isCompleted)}
      {btn(t('ctx.pauseStop'), <Square size={14} />, onStop, !isActive)}
      <div className="my-1 border-t border-[#C1CCDF]/60" />
      {btn(t('ctx.openFile'), <FileCheck2 size={14} />, onOpenFile, !isCompleted)}
      {btn(t('ctx.openFolder'), <FolderOpen size={14} />, onOpenFolder)}
      {btn(t('ctx.copyUrl'), <Copy size={14} />, onCopyUrl)}
      <div className="my-1 border-t border-[#C1CCDF]/60" />
      {btn(t('ctx.removeDownload'), <Trash2 size={14} />, onDelete, false, true)}
    </div>
  );
};
