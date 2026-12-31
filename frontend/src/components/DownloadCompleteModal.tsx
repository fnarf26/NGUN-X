import React from 'react';
import { CheckCircle2, FileCheck2, FolderOpen } from 'lucide-react';
import type { Download } from '../types';
import { formatBytes } from '../utils/format';
import { useI18n } from '../i18n';

interface DownloadCompleteModalProps {
  download: Download;
  onOpenFile: (id: string) => Promise<void>;
  onOpenFolder: (id: string) => Promise<void>;
  onClose: () => void;
}

export const DownloadCompleteModal: React.FC<DownloadCompleteModalProps> = ({
  download,
  onOpenFile,
  onOpenFolder,
  onClose,
}) => {
  const { t } = useI18n();
  const handleOpenFile = async () => {
    await onOpenFile(download.id);
    onClose();
  };

  const handleOpenFolder = async () => {
    await onOpenFolder(download.id);
    onClose();
  };

  return (
    <div className="flex h-screen w-screen flex-col justify-between overflow-hidden bg-white text-[#094154]">
      <div className="space-y-3.5 p-5 text-xs">
        {/* Completion Header Banner */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200/80">
            <CheckCircle2 size={22} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-[#094154]">{t('complete.title')}</span>
              <span className="rounded-full bg-[#2BA1B9]/15 px-2 py-0.5 text-[11px] font-bold text-[#094154] tabular-nums">
                {formatBytes(download.totalSize || download.downloaded)}
              </span>
            </div>
            <p className="mt-0.5 truncate font-semibold text-[#2BA1B9]" title={download.fileName}>
              {download.fileName}
            </p>
          </div>
        </div>

        {/* Saved File Path */}
        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-[#094154]/65">{t('complete.savedAs')}</label>
          <input
            type="text"
            readOnly
            value={download.savePath}
            title={download.savePath}
            className="w-full rounded-xl border border-[#C1CCDF] bg-[#F8FAFC] px-3 py-2 text-[11px] font-medium text-[#094154] focus:outline-none"
          />
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex items-center justify-end gap-2 border-t border-[#C1CCDF]/75 bg-[#F8FAFC] px-5 py-3">
        <button
          type="button"
          onClick={handleOpenFile}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-[#2BA1B9]/25 transition-colors hover:bg-[#4D909D]"
        >
          <FileCheck2 size={14} />
          {t('common.open')}
        </button>
        <button
          type="button"
          onClick={handleOpenFolder}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#C1CCDF] bg-white px-4 py-2 text-xs font-semibold text-[#094154] transition-colors hover:border-[#2BA1B9] hover:bg-[#2BA1B9]/10"
        >
          <FolderOpen size={14} className="text-[#4D909D]" />
          {t('common.openFolder')}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl px-4 py-2 text-xs font-semibold text-[#094154]/75 transition-colors hover:bg-[#C1CCDF]/35"
        >
          {t('common.close')}
        </button>
      </div>
    </div>
  );
};
