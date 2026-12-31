import React from 'react';
import type { ChunkProgress } from '../types';
import { formatBytes } from '../utils/format';
import { useI18n } from '../i18n';

interface SegmentVisualizerProps {
  chunks: ChunkProgress[];
  totalSize: number;
}

export const SegmentVisualizer: React.FC<SegmentVisualizerProps> = ({ chunks, totalSize }) => {
  const { t } = useI18n();
  const safeChunks: ChunkProgress[] =
    chunks.length > 0
      ? chunks
      : [
          {
            index: 1,
            startByte: 0,
            endByte: totalSize > 0 ? totalSize - 1 : -1,
            downloaded: 0,
            totalBytes: totalSize,
            progress: 0,
            status: 'pending',
            info: 'Waiting...',
          },
        ];

  const getFillColor = (status: ChunkProgress['status']) => {
    switch (status) {
      case 'completed':
        return 'bg-emerald-500';
      case 'downloading':
        return 'bg-[#2BA1B9]';
      case 'connecting':
        return 'bg-[#4D909D]/75 animate-pulse';
      case 'paused':
        return 'bg-[#C5B095]';
      case 'error':
        return 'bg-rose-500';
      default:
        return 'bg-[#C1CCDF]/65';
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-[#094154]">
          {t('progress.segmentTitle')}
        </span>
        <div className="flex items-center gap-3 text-[10px] font-medium text-[#094154]/65">
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-xs bg-[#2BA1B9]" />
            {t('progress.segmentActive')}
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-xs bg-emerald-500" />
            {t('progress.segmentCompleted')}
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-xs bg-[#C5B095]" />
            {t('progress.segmentPaused')}
          </span>
        </div>
      </div>

      {/* Start-position ticks along top edge */}
      <div className="relative">
        <div className="flex h-2 w-full">
          {safeChunks.map((chunk) => {
            const weight =
              totalSize > 0 && chunk.totalBytes > 0
                ? (chunk.totalBytes / totalSize) * 100
                : 100 / safeChunks.length;
            return (
              <div
                key={`tick-${chunk.index}`}
                style={{ width: `${weight}%` }}
                className="relative flex items-end"
              >
                <span
                  className="h-1.5 w-[2px] rounded-t-full bg-[#C5B095]"
                  title={`Conn #${chunk.index} start: ${formatBytes(chunk.startByte)}`}
                />
              </div>
            );
          })}
        </div>

        {/* Multi-segment horizontal progress track */}
        <div className="flex h-6 w-full overflow-hidden rounded-lg border border-[#C1CCDF] bg-[#C1CCDF]/30 p-0.5 gap-[2px]">
          {safeChunks.map((chunk) => {
            const weight =
              totalSize > 0 && chunk.totalBytes > 0
                ? (chunk.totalBytes / totalSize) * 100
                : 100 / safeChunks.length;
            const fillPct = Math.min(100, Math.max(0, chunk.progress || 0));

            return (
              <div
                key={`seg-${chunk.index}`}
                style={{ width: `${weight}%` }}
                title={`Connection #${chunk.index} • ${formatBytes(chunk.downloaded)} / ${
                  chunk.totalBytes > 0 ? formatBytes(chunk.totalBytes) : 'Unknown'
                } (${fillPct.toFixed(1)}%) — ${chunk.info}`}
                className="relative h-full overflow-hidden rounded-[4px] bg-white/80"
              >
                <div
                  className={`h-full transition-all duration-200 ${getFillColor(chunk.status)}`}
                  style={{ width: `${fillPct}%` }}
                />
                {safeChunks.length <= 12 && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[9px] font-bold text-[#094154]/60 mix-blend-multiply">
                    {chunk.index}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
