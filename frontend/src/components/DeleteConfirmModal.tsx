import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { FloatingWindow } from './FloatingWindow';

interface DeleteConfirmModalProps {
  count: number;
  singleName?: string;
  zIndex?: number;
  cascadeIndex?: number;
  attention?: boolean;
  onFocus?: () => void;
  onClose: () => void;
  onConfirm: (deleteFromDisk: boolean) => void;
}

export const DeleteConfirmModal: React.FC<DeleteConfirmModalProps> = ({
  count,
  singleName,
  zIndex,
  cascadeIndex,
  attention,
  onFocus,
  onClose,
  onConfirm,
}) => {
  const [deleteFromDisk, setDeleteFromDisk] = useState(false);

  return (
    <FloatingWindow
      title="Confirm Delete"
      icon={<Trash2 size={16} className="text-[#C5B095]" />}
      width={440}
      zIndex={zIndex}
      cascadeIndex={cascadeIndex}
      attention={attention}
      onFocus={onFocus}
      onClose={onClose}
    >
      <div className="space-y-4 p-5 text-xs text-[#094154]">
        <p className="leading-relaxed">
          {count === 1 && singleName ? (
            <>
              Remove <strong className="break-all">{singleName}</strong> from your download list?
            </>
          ) : (
            <>
              Remove <strong>{count} selected downloads</strong> from your download list?
            </>
          )}
        </p>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-3">
          <input
            type="checkbox"
            checked={deleteFromDisk}
            onChange={(e) => setDeleteFromDisk(e.target.checked)}
            className="h-4 w-4 accent-rose-600"
          />
          <span className="font-medium text-[#094154]">
            Also delete downloaded file(s) permanently from disk
          </span>
        </label>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-[#C1CCDF]/75 bg-[#F8FAFC] px-5 py-3">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl px-4 py-2 text-xs font-semibold text-[#094154]/70 hover:bg-[#C1CCDF]/30"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => onConfirm(deleteFromDisk)}
          className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-700"
        >
          Delete
        </button>
      </div>
    </FloatingWindow>
  );
};
