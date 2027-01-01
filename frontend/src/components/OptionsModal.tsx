import React, { useEffect, useState } from 'react';
import {
  SlidersHorizontal,
  FolderCog,
  FolderInput,
  Gauge,
  Radio,
  FolderOpen,
  Save,
  Film,
  RefreshCw,
  FileArchive,
  FileText,
  Music,
  Cpu,
  Folder,
  RotateCcw,
  Info,
  AlertTriangle,
  Languages,
} from 'lucide-react';
import type { AppLanguage, AppSettings, BridgeStatus, Category, MediaToolStatus } from '../types';
import { useI18n } from '../i18n';
import api from '../services/bridge';

type OptionsTab = 'general' | 'categories' | 'saveto' | 'speed' | 'bridge';

interface OptionsModalProps {
  settings: AppSettings;
  categories: Category[];
  bridgeStatus: BridgeStatus;
  initialTab?: OptionsTab;
  onClose: () => void;
  onSaveSettings: (s: AppSettings) => Promise<void>;
  onUpdateCategory: (cat: Category) => Promise<void>;
}

export const OptionsModal: React.FC<OptionsModalProps> = ({
  settings,
  categories,
  bridgeStatus,
  initialTab = 'general',
  onClose,
  onSaveSettings,
  onUpdateCategory,
}) => {
  const { t, tCat, setLang } = useI18n();
  const [tab, setTab] = useState<OptionsTab>(initialTab);
  const [form, setForm] = useState<AppSettings>({ ...settings, language: settings.language || 'en' });
  const [catList, setCatList] = useState<Category[]>(categories.map((c) => ({ ...c })));
  const [saving, setSaving] = useState(false);
  const [confirmDisableBridge, setConfirmDisableBridge] = useState(false);
  const [mediaTools, setMediaTools] = useState<MediaToolStatus | null>(null);
  const [updatingEngine, setUpdatingEngine] = useState(false);

  useEffect(() => {
    api.settings.mediaToolStatus().then(setMediaTools).catch(() => {});
    const unsub = api.events.on<MediaToolStatus>('mediatool:status', setMediaTools);
    return () => unsub();
  }, []);

  const handleEnsureEngine = async () => {
    setUpdatingEngine(true);
    try {
      const st = await api.settings.ensureVideoEngine(Boolean(mediaTools?.ytDlpReady));
      setMediaTools(st);
    } finally {
      setUpdatingEngine(false);
    }
  };

  const [limitKB, setLimitKB] = useState<string>(
    form.globalSpeedLimitBps > 0 ? String(Math.round(form.globalSpeedLimitBps / 1024)) : '2048'
  );

  const handleBrowse = async () => {
    const dir = await api.downloads.selectSaveDirectory(form.defaultSaveDir);
    if (dir) setForm((prev) => ({ ...prev, defaultSaveDir: dir }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const bps = form.globalSpeedLimitOn ? Math.max(0, Math.round(Number(limitKB) * 1024)) : 0;
      const nextLang: AppLanguage = form.language === 'id' ? 'id' : 'en';
      await onSaveSettings({ ...form, language: nextLang, globalSpeedLimitBps: bps });
      setLang(nextLang);
      for (const c of catList) {
        const orig = categories.find((x) => x.name === c.name);
        if (orig && (orig.extensions !== c.extensions || orig.saveDir !== c.saveDir)) {
          await onUpdateCategory(c);
        }
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleBridgeToggle = (nextChecked: boolean) => {
    if (!nextChecked && form.bridgeEnabled) {
      setConfirmDisableBridge(true);
      return;
    }
    setForm((prev) => ({ ...prev, bridgeEnabled: nextChecked }));
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-white text-[#094154]">
      {/* Tabs (directly under OS titlebar so no duplicate dark header stacks) */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#C1CCDF]/80 bg-[#F8FAFC] px-4 pt-2.5">
        <div className="flex items-center gap-1">
          {[
            { id: 'general' as OptionsTab, label: t('options.tabGeneral'), icon: <SlidersHorizontal size={13} />, accent: 'border-[#2BA1B9]', iconCls: 'text-[#2BA1B9]' },
            { id: 'categories' as OptionsTab, label: t('options.tabFileTypes'), icon: <FolderCog size={13} />, accent: 'border-[#8C6839]', iconCls: 'text-[#8C6839]' },
            { id: 'saveto' as OptionsTab, label: t('options.tabSaveTo'), icon: <FolderInput size={13} />, accent: 'border-violet-600', iconCls: 'text-violet-600' },
            { id: 'speed' as OptionsTab, label: t('options.tabSpeed'), icon: <Gauge size={13} />, accent: 'border-amber-600', iconCls: 'text-amber-600' },
            { id: 'bridge' as OptionsTab, label: t('options.tabBridge'), icon: <Radio size={13} />, accent: 'border-emerald-600', iconCls: 'text-emerald-600' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 rounded-t-lg border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                tab === t.id
                  ? `${t.accent} bg-white text-[#094154]`
                  : 'border-transparent text-[#094154]/60 hover:bg-[#C1CCDF]/25 hover:text-[#094154]'
              }`}
            >
              <span className={tab === t.id ? t.iconCls : 'text-[#094154]/45'}>{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>
      </div>

        {/* Content */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 text-xs">
          {tab === 'general' && (
            <div className="space-y-4">
              {/* Language Selector Card */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#2BA1B9]/35 bg-gradient-to-r from-[#F8FAFC] to-[#2BA1B9]/6 px-3.5 py-2.5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#2BA1B9]/15 text-[#2BA1B9]">
                    <Languages size={15} />
                  </span>
                  <div>
                    <div className="font-semibold text-[#094154]">{t('options.languageLabel')}</div>
                    <div className="text-[11px] text-[#094154]/60">{t('options.languageHint')}</div>
                  </div>
                </div>
                <select
                  value={form.language || 'en'}
                  onChange={(e) => setForm({ ...form, language: (e.target.value === 'id' ? 'id' : 'en') as AppLanguage })}
                  className="rounded-xl border border-[#2BA1B9]/45 bg-white px-3 py-1.5 text-xs font-semibold text-[#094154] shadow-2xs focus:border-[#2BA1B9] focus:outline-none"
                >
                  <option value="en">English (Default)</option>
                  <option value="id">Bahasa Indonesia</option>
                </select>
              </div>

              <div className="space-y-1.5 rounded-xl border border-[#C1CCDF]/70 bg-[#F8FAFC]/70 p-3.5">
                <label className="block font-semibold text-[#094154]">{t('options.defaultDir')}</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.defaultSaveDir}
                    onChange={(e) => setForm({ ...form, defaultSaveDir: e.target.value })}
                    className="flex-1 rounded-xl border border-[#C1CCDF] bg-white px-3 py-2 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleBrowse}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#C5B095]/75 bg-[#C5B095]/15 px-3 py-2 font-semibold text-[#094154] transition-colors hover:bg-[#C5B095]/30"
                  >
                    <FolderOpen size={14} className="text-[#8C6839]" /> {t('common.browse')}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-semibold text-[#094154]">{t('options.defaultConnections')}</label>
                  <select
                    value={form.defaultConnections}
                    onChange={(e) => setForm({ ...form, defaultConnections: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#2BA1B9]/40 bg-white px-3 py-2 text-xs font-semibold text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  >
                    {[1, 2, 4, 8, 12, 16, 24, 32].map((n) => (
                      <option key={n} value={n}>
                        {t('options.connectionsOption', { count: n })}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-semibold text-[#094154]">{t('options.maxConcurrent')}</label>
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={form.maxConcurrentDownloads}
                    onChange={(e) => setForm({ ...form, maxConcurrentDownloads: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#C5B095]/75 bg-white px-3 py-2 text-xs font-semibold text-[#7A572C] focus:border-[#8C6839] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block font-semibold text-[#094154]">{t('options.chunkRetries')}</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={form.maxRetries}
                    onChange={(e) => setForm({ ...form, maxRetries: Number(e.target.value) })}
                    className="w-full rounded-xl border border-[#C1CCDF] bg-white px-3 py-2 text-xs font-semibold text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[#094154]">{t('options.defaultUa')}</label>
                <input
                  type="text"
                  value={form.userAgent}
                  onChange={(e) => setForm({ ...form, userAgent: e.target.value })}
                  className="w-full rounded-xl border border-[#C1CCDF] px-3 py-2 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                />
              </div>

              <div className="space-y-2 pt-1">
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={form.autoOpenProgressModal}
                    onChange={(e) => setForm({ ...form, autoOpenProgressModal: e.target.checked })}
                    className="h-4 w-4 shrink-0 cursor-pointer accent-[#2BA1B9]"
                  />
                  <span className="font-medium text-[#094154]">
                    {t('options.autoOpenProgress')}
                  </span>
                </div>

                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={form.categorizeSubfolders}
                    onChange={(e) => setForm({ ...form, categorizeSubfolders: e.target.checked })}
                    className="h-4 w-4 shrink-0 cursor-pointer accent-[#2BA1B9]"
                  />
                  <span className="font-medium text-[#094154]">
                    {t('options.categorizeSubfolders')}
                  </span>
                </div>
              </div>

              {/* Built-in Video Engine Status Card */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-violet-200/80 bg-gradient-to-r from-[#F8FAFC] to-violet-50/45 p-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-bold text-[#094154]">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-violet-100 text-violet-600">
                      <Film size={13} />
                    </span>
                    <span>{t('options.videoEngineTitle')}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        mediaTools?.ytDlpReady
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-[#C5B095]/40 text-[#7A572C]'
                      }`}
                    >
                      {mediaTools?.ytDlpDownloading || updatingEngine
                        ? t('options.engineUpdating')
                        : mediaTools?.ytDlpReady
                        ? t('options.engineReady')
                        : t('options.engineAutoSetup')}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#094154]/65">
                    {t('options.engineDesc', {
                      action: mediaTools?.ytDlpReady ? t('options.engineUpdateBtn') : t('options.engineInstallBtn'),
                    })}
                  </p>
                  {mediaTools?.lastError && !updatingEngine && !mediaTools?.ytDlpDownloading && (
                    <p className="mt-1 truncate text-[10.5px] font-semibold text-rose-600" title={mediaTools.lastError}>
                      {mediaTools.lastError}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={updatingEngine || mediaTools?.ytDlpDownloading}
                  onClick={handleEnsureEngine}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-violet-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-violet-700 transition-colors hover:bg-violet-50 disabled:opacity-50"
                >
                  <RefreshCw size={12} className={updatingEngine || mediaTools?.ytDlpDownloading ? 'animate-spin' : ''} />
                  {mediaTools?.ytDlpReady ? t('options.engineUpdateBtn') : t('options.engineInstallBtn')}
                </button>
              </div>
            </div>
          )}

          {tab === 'categories' && (
            <div className="space-y-3">
              <p className="text-[#094154]/70">
                {t('options.fileTypesIntro')}
              </p>
              {catList
                .filter((c) => c.name !== 'General')
                .map((cat) => {
                  const styleMap: Record<string, { icon: React.ReactNode; badge: string; border: string }> = {
                    Compressed: {
                      icon: <FileArchive size={13} className="text-[#8C6839]" />,
                      badge: 'bg-[#C5B095]/25 text-[#7A572C]',
                      border: 'border-[#C5B095]/60',
                    },
                    Documents: {
                      icon: <FileText size={13} className="text-sky-600" />,
                      badge: 'bg-sky-50 text-sky-700',
                      border: 'border-sky-200/80',
                    },
                    Music: {
                      icon: <Music size={13} className="text-[#2BA1B9]" />,
                      badge: 'bg-[#2BA1B9]/15 text-[#094154]',
                      border: 'border-[#2BA1B9]/35',
                    },
                    Programs: {
                      icon: <Cpu size={13} className="text-[#094154]" />,
                      badge: 'bg-[#C1CCDF]/45 text-[#094154]',
                      border: 'border-[#C1CCDF]',
                    },
                    Video: {
                      icon: <Film size={13} className="text-violet-600" />,
                      badge: 'bg-violet-50 text-violet-700',
                      border: 'border-violet-200/80',
                    },
                  };
                  const st = styleMap[cat.name] ?? {
                    icon: <FolderCog size={13} className="text-[#4D909D]" />,
                    badge: 'bg-[#F8FAFC] text-[#4D909D]',
                    border: 'border-[#C1CCDF]/80',
                  };
                  return (
                    <div
                      key={cat.name}
                      className={`rounded-xl border ${st.border} bg-[#F8FAFC]/80 p-3 space-y-2`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2 font-bold text-[#094154]">
                          <span className={`flex h-6 w-6 items-center justify-center rounded-lg ${st.badge}`}>
                            {st.icon}
                          </span>
                          {tCat(cat.name)}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.badge}`}>
                          {t('options.autoExtMatch')}
                        </span>
                      </div>
                      <input
                        type="text"
                        value={cat.extensions}
                        onChange={(e) =>
                          setCatList((prev) =>
                            prev.map((x) => (x.name === cat.name ? { ...x, extensions: e.target.value } : x))
                          )
                        }
                        className="w-full rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 text-xs text-[#094154] focus:border-[#2BA1B9] focus:outline-none"
                      />
                    </div>
                  );
                })}
            </div>
          )}

          {tab === 'saveto' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-violet-200/75 bg-violet-50/45 px-3.5 py-2.5 text-[11.5px] text-[#094154]/80">
                {t('options.saveToIntroPrefix')}{' '}
                <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10.5px] text-[#094154]">
                  {form.defaultSaveDir}
                </code>.
              </div>

              {catList.map((cat) => {
                const sep = form.defaultSaveDir.includes('\\') ? '\\' : '/';
                const baseTrimmed = form.defaultSaveDir.replace(/[\\/]+$/, '');
                const autoDir = form.categorizeSubfolders
                  ? `${baseTrimmed}${sep}${cat.name}`
                  : baseTrimmed;

                const metaMap: Record<string, { icon: React.ReactNode; badge: string; border: string }> = {
                  Compressed: {
                    icon: <FileArchive size={13} className="text-[#8C6839]" />,
                    badge: 'bg-[#C5B095]/25 text-[#7A572C]',
                    border: 'border-[#C5B095]/60',
                  },
                  Documents: {
                    icon: <FileText size={13} className="text-sky-600" />,
                    badge: 'bg-sky-50 text-sky-700',
                    border: 'border-sky-200/80',
                  },
                  Music: {
                    icon: <Music size={13} className="text-[#2BA1B9]" />,
                    badge: 'bg-[#2BA1B9]/15 text-[#094154]',
                    border: 'border-[#2BA1B9]/35',
                  },
                  Programs: {
                    icon: <Cpu size={13} className="text-[#094154]" />,
                    badge: 'bg-[#C1CCDF]/45 text-[#094154]',
                    border: 'border-[#C1CCDF]',
                  },
                  Video: {
                    icon: <Film size={13} className="text-violet-600" />,
                    badge: 'bg-violet-50 text-violet-700',
                    border: 'border-violet-200/80',
                  },
                };
                const st = metaMap[cat.name] ?? {
                  icon: <Folder size={13} className="text-[#4D909D]" />,
                  badge: 'bg-[#F8FAFC] text-[#4D909D]',
                  border: 'border-[#C1CCDF]/80',
                };

                const handleBrowseCategory = async () => {
                  const dir = await api.downloads.selectSaveDirectory(cat.saveDir || autoDir);
                  if (dir) {
                    setCatList((prev) =>
                      prev.map((x) => (x.name === cat.name ? { ...x, saveDir: dir } : x))
                    );
                  }
                };

                return (
                  <div
                    key={cat.name}
                    className={`rounded-xl border ${st.border} bg-[#F8FAFC]/80 p-3 space-y-2`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 font-bold text-[#094154]">
                        <span className={`flex h-6 w-6 items-center justify-center rounded-lg ${st.badge}`}>
                          {st.icon}
                        </span>
                        {tCat(cat.name)}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          cat.saveDir?.trim() ? 'bg-emerald-100 text-emerald-800' : st.badge
                        }`}
                      >
                        {cat.saveDir?.trim() ? t('options.customFolder') : t('options.autoDefault')}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={cat.saveDir}
                        placeholder={`${t('common.auto')}: ${autoDir}`}
                        onChange={(e) =>
                          setCatList((prev) =>
                            prev.map((x) =>
                              x.name === cat.name ? { ...x, saveDir: e.target.value } : x
                            )
                          )
                        }
                        className="min-w-0 flex-1 rounded-lg border border-[#C1CCDF] bg-white px-2.5 py-1.5 font-mono text-[11px] text-[#094154] placeholder:text-[#094154]/40 focus:border-[#2BA1B9] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleBrowseCategory}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#C5B095]/75 bg-[#C5B095]/15 px-2.5 py-1.5 text-[11px] font-semibold text-[#7A572C] transition-colors hover:bg-[#C5B095]/30"
                      >
                        <FolderOpen size={12} /> {t('common.browse')}
                      </button>
                      {cat.saveDir?.trim() && (
                        <button
                          type="button"
                          title={t('options.resetDefaultFolder')}
                          onClick={() =>
                            setCatList((prev) =>
                              prev.map((x) => (x.name === cat.name ? { ...x, saveDir: '' } : x))
                            )
                          }
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#C1CCDF] bg-white px-2 py-1.5 text-[11px] font-semibold text-[#094154]/70 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                        >
                          <RotateCcw size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'speed' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-[#C5B095]/65 bg-[#C5B095]/12 p-4">
                <div>
                  <div className="font-bold text-[#094154]">{t('options.enableGlobalLimiter')}</div>
                  <div className="mt-0.5 text-[11px] text-[#094154]/65">
                    {t('options.enableGlobalLimiterDesc')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, globalSpeedLimitOn: !form.globalSpeedLimitOn })}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    form.globalSpeedLimitOn ? 'bg-[#8C6839]' : 'bg-[#C1CCDF]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      form.globalSpeedLimitOn ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className={`space-y-1.5 ${form.globalSpeedLimitOn ? '' : 'opacity-50 pointer-events-none'}`}>
                <label className="block font-semibold text-[#094154]">{t('options.globalMaxSpeed')}</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={16}
                    value={limitKB}
                    onChange={(e) => setLimitKB(e.target.value)}
                    className="w-44 rounded-xl border border-[#C5B095] px-3 py-2 text-xs font-semibold text-[#7A572C] tabular-nums focus:border-[#8C6839] focus:outline-none"
                  />
                  <span className="font-semibold text-[#8C6839]">KB/s</span>
                </div>
              </div>
            </div>
          )}

          {tab === 'bridge' && (
            <div className="space-y-4">
              {/* Main Bridge Toggle Card */}
              <div className="flex items-center justify-between gap-4 rounded-xl border border-[#C1CCDF]/80 bg-[#F8FAFC] p-4">
                <div>
                  <div className="flex items-center gap-2 font-bold text-[#094154]">
                    {t('options.bridgeTitle')}
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        form.bridgeEnabled && bridgeStatus.running
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-[#C5B095]/35 text-[#7A572C]'
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          form.bridgeEnabled && bridgeStatus.running ? 'bg-emerald-500' : 'bg-[#8C6839]'
                        }`}
                      />
                      {form.bridgeEnabled && bridgeStatus.running ? t('options.bridgeListening') : t('options.bridgeDisabled')}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#094154]/65">
                    {t('options.bridgeDesc')}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={form.bridgeEnabled}
                  onChange={(e) => handleBridgeToggle(e.target.checked)}
                  className="h-4 w-4 shrink-0 cursor-pointer accent-[#2BA1B9]"
                />
              </div>

              {/* Minimalist Info Banner */}
              <div className="flex items-start gap-2.5 rounded-xl border border-[#2BA1B9]/30 bg-[#2BA1B9]/6 px-3.5 py-3">
                <Info size={16} className="mt-0.5 shrink-0 text-[#2BA1B9]" />
                <p className="text-[11.5px] leading-relaxed text-[#094154]/80">
                  {t('options.bridgeInfo')}
                </p>
              </div>

              {/* Advanced Port Row */}
              <div className="flex items-center justify-between rounded-xl border border-[#C1CCDF]/75 bg-white px-4 py-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[#4D909D]">
                    {t('options.advanced')}
                  </div>
                  <div className="mt-0.5 font-semibold text-[#094154]">{t('options.bridgePort')}</div>
                </div>
                <input
                  type="number"
                  min={1025}
                  max={65535}
                  value={form.bridgePort}
                  onChange={(e) => setForm({ ...form, bridgePort: Number(e.target.value) })}
                  className="w-28 rounded-xl border border-[#C1CCDF] px-3 py-1.5 text-center text-xs font-semibold text-[#094154] tabular-nums focus:border-[#2BA1B9] focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[#C1CCDF]/75 bg-[#F8FAFC] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2 text-xs font-semibold text-[#094154]/70 hover:bg-[#C1CCDF]/30"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2BA1B9] px-5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-[#4D909D] disabled:opacity-50"
          >
            <Save size={14} />
            {t('options.saveOptions')}
          </button>
        </div>

        {/* Disable Bridge Confirmation Dialog */}
        {confirmDisableBridge && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#094154]/45 p-4 backdrop-blur-[1px]">
            <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#C1CCDF] bg-white shadow-xl">
              <div className="h-[3px] w-full bg-gradient-to-r from-[#C5B095] via-[#2BA1B9] to-[#094154]" />
              <div className="p-5">
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#C5B095]/25 text-[#8C6839]">
                    <AlertTriangle size={18} />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-[#094154]">
                      {t('options.disableBridgeTitle')}
                    </h3>
                    <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-[11.5px] leading-relaxed text-[#094154]/80">
                      <li>{t('options.disableBridgeB1')}</li>
                      <li>{t('options.disableBridgeB2')}</li>
                      <li>{t('options.disableBridgeB3')}</li>
                    </ul>
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDisableBridge(false);
                      setForm((prev) => ({ ...prev, bridgeEnabled: false }));
                    }}
                    className="rounded-xl border border-[#C5B095] bg-[#C5B095]/15 px-3.5 py-2 text-xs font-semibold text-[#7A572C] transition-colors hover:bg-[#C5B095]/30"
                  >
                    {t('options.disableBridgeBtn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDisableBridge(false)}
                    className="rounded-xl bg-[#2BA1B9] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#094154]"
                  >
                    {t('options.keepEnabledBtn')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
    </div>
  );
};
