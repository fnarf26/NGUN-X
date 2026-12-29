export function formatBytes(bytes: number): string {
  if (bytes < 0 || !Number.isFinite(bytes)) return 'Unknown';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exp);
  if (exp === 0) return `${bytes} B`;
  return `${value.toFixed(2)} ${units[exp]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '—';
  return `${formatBytes(bytesPerSec)}/sec`;
}

export function formatETA(seconds: number): string {
  if (seconds < 0 || !Number.isFinite(seconds)) return '—';
  if (seconds === 0) return '0 sec';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) return `${hrs} hr ${mins} min`;
  if (mins > 0) return `${mins} min ${secs} sec`;
  return `${secs} sec`;
}

export function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function queueBadgeLabel(queueName?: string): string {
  if (!queueName) return '—';
  if (queueName === 'Main Download Queue') return 'M';
  if (queueName === 'Synchronization Queue') return 'S';
  return queueName.slice(0, 2).toUpperCase();
}
