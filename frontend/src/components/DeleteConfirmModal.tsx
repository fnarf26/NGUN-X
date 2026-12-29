import React, { useState } from 'react';
import { Trash2, X } from 'lucide-react';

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
  const [deleteFromDisk, setDeleteFromDisk] = useState(false);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#094154]/45 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#C1CCDF] bg-white shadow-2xl">
        <div className="flex items-center justify-between bg-[#094154] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2">
            <Trash2 size={16} className="text-[#C5B095]" />
            <h3 className="text-sm font-semibold">Confirm Delete</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-white/75 hover:bg-white/15 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>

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
      </div>
    </div>
  );
};
