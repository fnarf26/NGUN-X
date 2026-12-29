import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X, GripHorizontal } from 'lucide-react';

interface FloatingWindowProps {
  title: React.ReactNode;
  icon?: React.ReactNode;
  width?: number;
  maxWidthClass?: string;
  zIndex?: number;
  cascadeIndex?: number;
  attention?: boolean;
  onClose: () => void;
  onFocus?: () => void;
  closeTitle?: string;
  children: React.ReactNode;
}

export const FloatingWindow: React.FC<FloatingWindowProps> = ({
  title,
  icon,
  width = 580,
  zIndex = 60,
  cascadeIndex = 0,
  attention = false,
  onClose,
  onFocus,
  closeTitle = 'Close window',
  children,
}) => {
  const winRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ dragging: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  // Center on initial mount with optional cascade offset, clamped inside viewport
  useLayoutEffect(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const elH = winRef.current?.offsetHeight || 420;
    const actualW = Math.min(width, vw - 24);
    const offset = (cascadeIndex % 6) * 26;
    const initX = Math.max(12, Math.min(vw - actualW - 12, Math.round((vw - actualW) / 2) + offset));
    const initY = Math.max(44, Math.min(vh - Math.min(elH, vh - 60) - 16, Math.round((vh - elH) / 2) + offset));
    setPos({ x: initX, y: initY });
  }, []);

  const clampPos = useCallback((nx: number, ny: number) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const elW = winRef.current?.offsetWidth || width;
    // Keep at least 120px horizontally and full header vertically inside viewport
    const minX = -(elW - 120);
    const maxX = vw - 120;
    const minY = 8;
    const maxY = vh - 46;
    return {
      x: Math.max(minX, Math.min(maxX, nx)),
      y: Math.max(minY, Math.min(maxY, ny)),
    };
  }, [width]);

  useEffect(() => {
    const onResize = () => {
      setPos((prev) => (prev ? clampPos(prev.x, prev.y) : prev));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [clampPos]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      if (!dragState.current.dragging) return;
      const dx = e.clientX - dragState.current.startX;
      const dy = e.clientY - dragState.current.startY;
      setPos(clampPos(dragState.current.origX + dx, dragState.current.origY + dy));
    };
    const onPointerUp = () => {
      dragState.current.dragging = false;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [clampPos]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Do not start dragging when clicking buttons inside the header
    if ((e.target as HTMLElement).closest('button')) return;
    onFocus?.();
    if (!pos) return;
    dragState.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
  };

  const actualWidth = Math.min(width, typeof window !== 'undefined' ? window.innerWidth - 24 : width);

  return (
    <div
      ref={winRef}
      onMouseDown={() => onFocus?.()}
      style={{
        zIndex,
        width: actualWidth,
        left: pos ? pos.x : '50%',
        top: pos ? pos.y : '50%',
        transform: pos ? undefined : 'translate(-50%, -50%)',
        maxHeight: 'calc(100vh - 24px)',
      }}
      className={`fixed flex flex-col overflow-hidden rounded-2xl border bg-white shadow-[0_22px_55px_rgba(9,65,84,0.32)] transition-shadow duration-200 ${
        attention
          ? 'border-[#C5B095] ring-4 ring-[#C5B095]/75 animate-pulse'
          : 'border-[#094154]/25 ring-1 ring-[#C1CCDF]'
      }`}
    >
      {/* Draggable Window Title Bar */}
      <div
        onPointerDown={handleHeaderPointerDown}
        className="flex shrink-0 cursor-grab items-center justify-between bg-[#094154] px-4 py-3 text-white select-none active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-2">
          {icon}
          <div className="min-w-0 truncate text-sm font-semibold tracking-tight">{title}</div>
        </div>
        <div className="ml-3 flex shrink-0 items-center gap-1.5">
          <GripHorizontal size={14} className="text-white/35" />
          <button
            type="button"
            onClick={onClose}
            title={closeTitle}
            className="rounded-lg p-1 text-white/80 transition-colors hover:bg-rose-500/90 hover:text-white"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Window Content */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
    </div>
  );
};
