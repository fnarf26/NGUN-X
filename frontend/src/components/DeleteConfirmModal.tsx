import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useI18n } from '../i18n';

interface DeleteConfirmModalProps {
  count: number;
  singleName?: string;
  onClose: () => void;
  onConfirm: (deleteFromDisk: boolean) => void;
}

export const DeleteConfirmModal: React.FC<DeleteConfirmModalProps> = ({
  count,
  singleName,
  onClose,
  onConfirm,
}) => {
  const { t } = useI18n();
  const [deleteFromDisk, setDeleteFromDisk] = useState(false);

  return (
    <div className="flex h-screen w-screen flex-col justify-between overflow-hidden bg-white text-[#094154]">
      <div className="space-y-4 p-5 text-xs text-[#094154]">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
            <Trash2 size={18} />
          </div>
          <p className="pt-1 leading-relaxed">
            {count === 1 && singleName ? (
              <>
                {t('delete.singlePrefix')} <strong className="break-all">{singleName}</strong>{' '}
                {t('delete.singleSuffix')}
              </>
            ) : (
              <>
                {t('delete.multiPrefix')}{' '}
                <strong>{t('delete.multiCount', { count })}</strong> {t('delete.multiSuffix')}
              </>
            )}
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-3">
          <input
            type="checkbox"
            checked={deleteFromDisk}
            onChange={(e) => setDeleteFromDisk(e.target.checked)}
            className="h-4 w-4 accent-rose-600"
          />
          <span className="font-medium text-[#094154]">{t('delete.fromDisk')}</span>
        </label>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-[#C1CCDF]/75 bg-[#F8FAFC] px-5 py-3">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl px-4 py-2 text-xs font-semibold text-[#094154]/70 hover:bg-[#C1CCDF]/30"
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={() => onConfirm(deleteFromDisk)}
          className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-700"
        >
          {t('common.delete')}
        </button>
      </div>
    </div>
  );
};
