import React from 'react';
import { Cpu, Database, Globe } from 'lucide-react';
import { AppLogo } from './AppLogo';
import { FloatingWindow } from './FloatingWindow';

interface AboutModalProps {
  zIndex?: number;
  cascadeIndex?: number;
  attention?: boolean;
  onFocus?: () => void;
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({
  zIndex,
  cascadeIndex,
  attention,
  onFocus,
  onClose,
}) => (
  <FloatingWindow
    title={
      <span>
        About NGUN<span className="text-[#2BA1B9]">-X</span>
      </span>
    }
    icon={<AppLogo size={22} />}
    width={440}
    zIndex={zIndex}
    cascadeIndex={cascadeIndex}
    attention={attention}
    onFocus={onFocus}
    onClose={onClose}
  >
    <div className="space-y-4 p-5 text-xs text-[#094154]">
      <div className="flex items-center gap-3 rounded-xl border border-[#C1CCDF]/70 bg-[#F8FAFC] p-3">
        <AppLogo size={42} />
        <div>
          <div className="text-sm font-bold tracking-wider text-[#094154]">
            NGUN<span className="text-[#2BA1B9]">-X</span>
          </div>
          <div className="text-[11px] text-[#094154]/65">
            Cross-Platform Download Manager v1.0.0
          </div>
        </div>
      </div>

      <p className="leading-relaxed text-[#094154]/80">
        <strong>NGUN-X</strong> is a native cross-platform (Windows &amp; Linux) high-speed segmented
        download manager engineered with Go, Wails v2, React, and WAL-mode SQLite.
      </p>

      <div className="grid grid-cols-3 gap-2.5 text-center">
        <div className="rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-3">
          <Cpu size={18} className="mx-auto mb-1 text-[#2BA1B9]" />
          <div className="font-bold">Go Engine</div>
          <div className="text-[10px] text-[#094154]/60">HTTP Range Multi-Thread</div>
        </div>
        <div className="rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-3">
          <Database size={18} className="mx-auto mb-1 text-[#4D909D]" />
          <div className="font-bold">SQLite WAL</div>
          <div className="text-[10px] text-[#094154]/60">Persistent Resume</div>
        </div>
        <div className="rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-3">
          <Globe size={18} className="mx-auto mb-1 text-[#094154]" />
          <div className="font-bold">Local Bridge</div>
          <div className="text-[10px] text-[#094154]/60">HTTP + WS :45890</div>
        </div>
      </div>

      <div className="flex justify-end pt-1">
        <button
          type="button"
          onClick={onClose}
          className="rounded-xl bg-[#094154] px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2BA1B9]"
        >
          Close
        </button>
      </div>
    </div>
  </FloatingWindow>
);
