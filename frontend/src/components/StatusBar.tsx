import React from 'react';
import { Gauge, Radio, Activity } from 'lucide-react';
import type { BridgeStatus } from '../types';
import { formatSpeed } from '../utils/format';

interface StatusBarProps {
  totalItems: number;
  selectedCount: number;
  activeCount: number;
  bridgeStatus: BridgeStatus;
  onToggleGlobalLimiter: () => void;
  onOpenOptions: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  totalItems,
  selectedCount,
  activeCount,
  bridgeStatus,
  onToggleGlobalLimiter,
  onOpenOptions,
}) => {
  return (
    <footer className="flex h-8 shrink-0 items-center justify-between border-t border-[#C1CCDF]/80 bg-[#F8FAFC] px-4 text-[11px] text-[#094154]/80">
      <div className="flex items-center gap-3 tabular-nums">
        <span>
          <strong className="text-[#094154]">{totalItems}</strong> downloads
        </span>
        {selectedCount > 0 && (
          <span className="border-l border-[#C1CCDF] pl-3">
            <strong className="text-[#2BA1B9]">{selectedCount}</strong> selected
          </span>
        )}
        <span className="flex items-center gap-1 border-l border-[#C1CCDF] pl-3">
          <Activity size={12} className={activeCount > 0 ? 'text-[#2BA1B9]' : 'text-[#4D909D]/60'} />
          <strong>{activeCount}</strong> active
        </span>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onToggleGlobalLimiter}
          title="Toggle Global Speed Limiter"
          className={`flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-colors ${
            bridgeStatus.globalSpeedLimitOn
              ? 'bg-[#C5B095]/35 text-[#094154]'
              : 'hover:bg-[#C1CCDF]/40 text-[#094154]/70'
          }`}
        >
          <Gauge size={12} className={bridgeStatus.globalSpeedLimitOn ? 'text-[#094154]' : 'text-[#4D909D]'} />
          {bridgeStatus.globalSpeedLimitOn && bridgeStatus.globalSpeedLimit > 0
            ? `Limit: ${formatSpeed(bridgeStatus.globalSpeedLimit)}`
            : 'Limiter: Off'}
        </button>

        <button
          type="button"
          onClick={onOpenOptions}
          title="Open Localhost Bridge Settings"
          className="flex items-center gap-1.5 border-l border-[#C1CCDF] pl-3 transition-colors hover:text-[#2BA1B9]"
        >
          <Radio size={12} className={bridgeStatus.running ? 'text-emerald-600' : 'text-[#C5B095]'} />
          <span>{bridgeStatus.address}</span>
        </button>

        <span className="border-l border-[#C1CCDF] pl-3 font-semibold text-[#094154] tabular-nums">
          {bridgeStatus.totalTransferRate > 0 ? formatSpeed(bridgeStatus.totalTransferRate) : 'Idle'}
        </span>
      </div>
    </footer>
  );
};
