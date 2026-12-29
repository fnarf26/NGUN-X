import React, { useState } from 'react';
import { X, CalendarClock, Play, Square, Plus, Save } from 'lucide-react';
import type { Queue } from '../types';

interface SchedulerModalProps {
  queues: Queue[];
  onClose: () => void;
  onUpdateQueue: (q: Queue) => Promise<void>;
  onCreateQueue: (name: string, maxConcurrent: number) => Promise<void>;
  onStartQueue: (name: string) => Promise<void>;
  onStopQueue: (name: string) => Promise<void>;
}

export const SchedulerModal: React.FC<SchedulerModalProps> = ({
  queues,
  onClose,
  onUpdateQueue,
  onCreateQueue,
  onStartQueue,
  onStopQueue,
}) => {
  const [selectedName, setSelectedName] = useState(queues[0]?.name || 'Main Download Queue');
  const activeQueue = queues.find((q) => q.name === selectedName) ?? queues[0];
  const [draft, setDraft] = useState<Queue | null>(activeQueue ? { ...activeQueue } : null);
  const [newQueueName, setNewQueueName] = useState('');
  const [creating, setCreating] = useState(false);

  const selectQueue = (q: Queue) => {
    setSelectedName(q.name);
    setDraft({ ...q });
  };

  const handleAddQueue = async () => {
    const trimmed = newQueueName.trim();
    if (!trimmed) return;
    setCreating(true);
    try {
      await onCreateQueue(trimmed, 2);
      setNewQueueName('');
    } finally {
      setCreating(false);
    }
  };

  const handleSave = async () => {
    if (!draft) return;
    await onUpdateQueue(draft);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#094154]/45 p-4 backdrop-blur-[2px]">
      <div className="flex w-full max-w-[620px] flex-col overflow-hidden rounded-2xl border border-[#C1CCDF] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between bg-[#094154] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2">
            <CalendarClock size={17} className="text-[#2BA1B9]" />
            <h3 className="text-sm font-semibold">Scheduler & Queue Manager</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-white/75 transition-colors hover:bg-white/15 hover:text-white"
          >
            <X size={17} />
          </button>
        </div>

        <div className="grid grid-cols-5 divide-x divide-[#C1CCDF]/70 text-xs">
          {/* Left Queue List */}
          <div className="col-span-2 flex flex-col bg-[#F8FAFC] p-3.5">
            <span className="mb-2 text-[10px] font-bold uppercase tracking-wider text-[#4D909D]">
              Queues
            </span>
            <div className="flex-1 space-y-1">
              {queues.map((q) => {
                const selected = q.name === selectedName;
                return (
                  <button
                    key={q.name}
                    type="button"
                    onClick={() => selectQueue(q)}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left font-medium transition-colors ${
                      selected
                        ? 'bg-[#094154] text-white'
                        : 'text-[#094154] hover:bg-[#C1CCDF]/40'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span
                        className={`h-2 w-2 rounded-full ${
                          q.isRunning ? 'animate-pulse bg-[#2BA1B9]' : 'bg-[#C1CCDF]'
                        }`}
                      />
                      <span className="truncate">{q.name}</span>
                    </span>
                    <span className="text-[10px] opacity-75 tabular-nums">{q.itemCount}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex gap-1.5 border-t border-[#C1CCDF]/70 pt-3">
              <input
                type="text"
                value={newQueueName}
                onChange={(e) => setNewQueueName(e.target.value)}
                placeholder="New queue..."
                className="min-w-0 flex-1 rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
              />
              <button
                type="button"
                disabled={creating || !newQueueName.trim()}
                onClick={handleAddQueue}
                className="rounded-lg bg-[#2BA1B9] p-1.5 text-white hover:bg-[#4D909D] disabled:opacity-45"
                title="Create new queue"
              >
                <Plus size={14} />
              </button>
            </div>
          </div>

          {/* Right Queue Schedule Config */}
          {draft && (
            <div className="col-span-3 space-y-4 p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-[#094154]">{draft.name}</h4>
                  <p className="text-[11px] text-[#094154]/60">
                    {draft.itemCount} items • {draft.activeCount} active
                  </p>
                </div>
                {draft.isRunning ? (
                  <button
                    type="button"
                    onClick={() => onStopQueue(draft.name)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#C5B095] px-3 py-1.5 text-xs font-bold text-[#094154] hover:opacity-90"
                  >
                    <Square size={12} /> Stop Now
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onStartQueue(draft.name)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#4D909D]"
                  >
                    <Play size={12} /> Start Now
                  </button>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[#094154]">
                  Simultaneous downloads in this queue
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={draft.maxConcurrent}
                  onChange={(e) => setDraft({ ...draft, maxConcurrent: Number(e.target.value) })}
                  className="w-28 rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs font-semibold text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                />
              </div>

              <div className="space-y-3 rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-3.5">
                <label className="flex cursor-pointer items-center gap-2.5 font-semibold text-[#094154]">
                  <input
                    type="checkbox"
                    checked={draft.scheduleEnabled}
                    onChange={(e) => setDraft({ ...draft, scheduleEnabled: e.target.checked })}
                    className="h-4 w-4 accent-[#2BA1B9]"
                  />
                  Enable automatic daily schedule
                </label>

                <div className={`grid grid-cols-2 gap-3 ${draft.scheduleEnabled ? '' : 'opacity-45 pointer-events-none'}`}>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#094154]/70">
                      Start queue at
                    </label>
                    <input
                      type="time"
                      value={draft.startTime}
                      onChange={(e) => setDraft({ ...draft, startTime: e.target.value })}
                      className="w-full rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-[#094154]/70">
                      Stop queue at
                    </label>
                    <input
                      type="time"
                      value={draft.stopTime}
                      onChange={(e) => setDraft({ ...draft, stopTime: e.target.value })}
                      className="w-full rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[#C1CCDF]/75 bg-[#F8FAFC] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-semibold text-[#094154]/70 hover:bg-[#C1CCDF]/30"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#4D909D]"
          >
            <Save size={14} /> Apply Schedule
          </button>
        </div>
      </div>
    </div>
  );
};
