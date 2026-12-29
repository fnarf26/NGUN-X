import React from 'react';
import { X, Cpu, Database, Globe } from 'lucide-react';
import { AppLogo } from './AppLogo';

interface AboutModalProps {
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ onClose }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#094154]/45 p-4 backdrop-blur-[2px]">
    <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#C1CCDF] bg-white shadow-2xl">
      <div className="flex items-center justify-between bg-[#094154] px-5 py-4 text-white">
        <div className="flex items-center gap-3">
          <AppLogo size={42} />
          <div>
            <h3 className="text-sm font-bold tracking-wider">
              NGUN<span className="text-[#2BA1B9]">-X</span>
            </h3>
            <p className="text-[11px] text-white/70">Cross-Platform Download Manager v1.0.0</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-white/75 hover:bg-white/15 hover:text-white"
        >
          <X size={17} />
        </button>
      </div>

      <div className="space-y-4 p-5 text-xs text-[#094154]">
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
            className="rounded-xl bg-[#094154] px-5 py-2 text-xs font-semibold text-white hover:bg-[#2BA1B9] transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  </div>
);
