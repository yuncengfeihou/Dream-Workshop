import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  Plug,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Square,
  XCircle,
} from 'lucide-react';
import type {
  PluginSettingField,
  PluginSummary,
} from '../../shared/plugin-types.js';
import { usePluginRuntime } from '../plugins/plugin-runtime.js';

function formatError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? '未知错误');
}

interface PluginSettingsFormProps {
  plugin: PluginSummary;
  onToast?: (msg: string) => void;
}

const PluginSettingsForm: React.FC<PluginSettingsFormProps> = ({ plugin, onToast }) => {
  const { runtime } = usePluginRuntime();
  const schema = plugin.settingsSchema || [];
  const maskedJson = useMemo(
    () => JSON.stringify(plugin.settingsMasked || {}),
    [plugin.settingsMasked],
  );
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [bools, setBools] = useState<Record<string, boolean>>({});
  const [clearSecret, setClearSecret] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const masked = (plugin.settingsMasked || {}) as Record<string, unknown>;
    const nextDraft: Record<string, string> = {};
    const nextBools: Record<string, boolean> = {};
    for (const field of schema) {
      if (field.type === 'password') {
        nextDraft[field.key] = '';
      } else if (field.type === 'boolean') {
        const raw = masked[field.key];
        nextBools[field.key] =
          typeof raw === 'boolean' ? raw : Boolean(field.defaultValue ?? false);
      } else if (field.type === 'number') {
        const raw = masked[field.key];
        nextDraft[field.key] =
          typeof raw === 'number' ? String(raw) : raw === undefined || raw === null ? '' : String(raw);
      } else {
        const raw = masked[field.key];
        nextDraft[field.key] = raw === undefined || raw === null ? '' : String(raw);
      }
    }
    setDraft(nextDraft);
    setBools(nextBools);
    setClearSecret({});
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plugin.id, maskedJson, schema.length]);

  if (schema.length === 0) {
    return (
      <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
        该插件未声明可配置项。
      </div>
    );
  }

  const updateDraft = (key: string, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (clearSecret[key]) setClearSecret((prev) => ({ ...prev, [key]: false }));
  };

  const handleSave = async () => {
    setError(null);
    const payload: Record<string, unknown> = {};
    for (const field of schema) {
      if (field.type === 'password') {
        if (clearSecret[field.key]) {
          payload[field.key] = null;
        } else {
          const val = draft[field.key] ?? '';
          if (val.trim().length > 0) payload[field.key] = val;
        }
        continue;
      }
      if (field.type === 'boolean') {
        payload[field.key] = Boolean(bools[field.key]);
        continue;
      }
      if (field.type === 'number') {
        const raw = (draft[field.key] ?? '').trim();
        if (!raw) {
          payload[field.key] = null;
          continue;
        }
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          setError(`「${field.label}」必须为有效数字`);
          return;
        }
        if (field.min !== undefined && num < field.min) {
          setError(`「${field.label}」不得小于 ${field.min}`);
          return;
        }
        if (field.max !== undefined && num > field.max) {
          setError(`「${field.label}」不得大于 ${field.max}`);
          return;
        }
        payload[field.key] = num;
        continue;
      }
      const raw = draft[field.key] ?? '';
      payload[field.key] = raw.length === 0 ? null : raw;
    }
    setSaving(true);
    try {
      await runtime.updatePluginSettings(plugin.id, payload);
      onToast?.('插件设置已保存');
    } catch (err) {
      setError(formatError(err));
    } finally {
      setSaving(false);
    }
  };

  const renderField = (field: PluginSettingField) => {
    const id = `plugin-setting-${plugin.id}-${field.key}`;
    const labelRow = (
      <label
        htmlFor={id}
        className="flex items-center gap-1.5 text-[11px] font-medium"
        style={{ color: 'var(--text-secondary, var(--text-muted))' }}
      >
        <span>{field.label}</span>
        {field.required && <span style={{ color: 'var(--accent-danger, #ef4444)' }}>*</span>}
        {field.type === 'password' && plugin.hasSecret?.[field.key] && (
          <span
            className="rounded px-1.5 py-0.5 text-[10px]"
            style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
          >
            已保存密钥
          </span>
        )}
      </label>
    );
    const commonStyle: React.CSSProperties = {
      background: 'var(--bg-input, var(--bg-panel))',
      borderColor: 'var(--border-subtle)',
      color: 'var(--text-primary)',
    };
    let control: React.ReactNode = null;
    if (field.type === 'textarea') {
      control = (
        <textarea
          id={id}
          value={draft[field.key] ?? ''}
          onChange={(e) => updateDraft(field.key, e.target.value)}
          placeholder={field.placeholder}
          rows={3}
          className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
          style={commonStyle}
        />
      );
    } else if (field.type === 'boolean') {
      control = (
        <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-xs">
          <input
            id={id}
            type="checkbox"
            checked={Boolean(bools[field.key])}
            onChange={(e) => setBools((prev) => ({ ...prev, [field.key]: e.target.checked }))}
            className="h-4 w-4"
          />
          <span>{bools[field.key] ? '已开启' : '已关闭'}</span>
        </label>
      );
    } else if (field.type === 'select') {
      control = (
        <select
          id={id}
          value={draft[field.key] ?? ''}
          onChange={(e) => updateDraft(field.key, e.target.value)}
          className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
          style={commonStyle}
        >
          <option value="">（使用默认值）</option>
          {(field.options || []).map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      );
    } else if (field.type === 'number') {
      control = (
        <input
          id={id}
          type="number"
          value={draft[field.key] ?? ''}
          min={field.min}
          max={field.max}
          step={field.step ?? 1}
          onChange={(e) => updateDraft(field.key, e.target.value)}
          placeholder={field.placeholder}
          className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
          style={commonStyle}
        />
      );
    } else if (field.type === 'password') {
      control = (
        <div className="space-y-1.5">
          <input
            id={id}
            type="password"
            autoComplete="new-password"
            value={draft[field.key] ?? ''}
            disabled={Boolean(clearSecret[field.key])}
            onChange={(e) => updateDraft(field.key, e.target.value)}
            placeholder={
              plugin.hasSecret?.[field.key]
                ? '已保存（留空保持不变，输入新值可覆盖）'
                : field.placeholder || '请输入密钥'
            }
            className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none disabled:opacity-50"
            style={commonStyle}
          />
          {plugin.hasSecret?.[field.key] && (
            <label className="flex min-h-[28px] cursor-pointer items-center gap-1.5 text-[11px]">
              <input
                type="checkbox"
                checked={Boolean(clearSecret[field.key])}
                onChange={(e) =>
                  setClearSecret((prev) => ({ ...prev, [field.key]: e.target.checked }))
                }
              />
              <span style={{ color: 'var(--text-muted)' }}>清空已保存密钥</span>
            </label>
          )}
        </div>
      );
    } else {
      control = (
        <input
          id={id}
          type="text"
          value={draft[field.key] ?? ''}
          onChange={(e) => updateDraft(field.key, e.target.value)}
          placeholder={field.placeholder}
          className="w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none"
          style={commonStyle}
        />
      );
    }
    return (
      <div key={field.key} className="space-y-1">
        {labelRow}
        {control}
        {field.description && (
          <p className="text-[10px] leading-snug" style={{ color: 'var(--text-muted)' }}>
            {field.description}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">{schema.map(renderField)}</div>
      {error && (
        <div
          className="rounded-lg px-2.5 py-1.5 text-[11px]"
          style={{ background: 'rgba(239,68,68,0.12)', color: '#ef4444' }}
        >
          {error}
        </div>
      )}
      <button
        type="button"
        onClick={() => void handleSave()}
        disabled={saving}
        className="flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-50"
        style={{ background: 'var(--accent-primary)', color: '#fff' }}
      >
        <Save className="h-3.5 w-3.5" />
        <span>{saving ? '保存中…' : '保存插件设置'}</span>
      </button>
    </div>
  );
};

interface Props {
  onToast?: (msg: string) => void;
}

export const PluginManagerPanel: React.FC<Props> = ({ onToast }) => {
  const { runtime, version } = usePluginRuntime();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (initialized) return;
    setInitialized(true);
    void runtime.refreshPlugins();
  }, [runtime, initialized]);

  const plugins = runtime.getPlugins();
  const hostStatus = runtime.getHostStatus();

  const runAction = useCallback(
    async (key: string, fn: () => Promise<unknown>, okMsg?: string) => {
      setError(null);
      setBusyKey(key);
      try {
        await fn();
        if (okMsg) onToast?.(okMsg);
      } catch (err) {
        const msg = formatError(err);
        setError(msg);
      } finally {
        setBusyKey(null);
      }
    },
    [onToast],
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-3 sm:px-6 sm:py-4"
      data-plugin-manager-panel="true"
      data-plugin-panel-version={version}
    >
      <div className="mx-auto w-full max-w-4xl space-y-3">
        {runtime.safeMode && (
          <div
            className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs"
            style={{
              background: 'rgba(180,83,9,0.12)',
              borderColor: 'rgba(180,83,9,0.4)',
              color: 'var(--text-primary)',
            }}
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: '#b45309' }} />
            <div>
              当前处于安全模式（?safeMode=1）：所有应用插件前端脚本（client.mjs）均已跳过加载，但服务端插件宿主仍可在此查看、停用、重载或调整设置；排查完成后请点击页面顶部横幅的「退出安全模式」返回完整界面。
            </div>
          </div>
        )}

        {hostStatus?.hostSafeStopped && (
          <div
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs"
            data-plugin-host-safe-stopped="true"
            style={{
              background: 'rgba(239,68,68,0.12)',
              borderColor: 'rgba(239,68,68,0.45)',
              color: 'var(--text-primary)',
            }}
          >
            <div className="flex items-start gap-2">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: '#ef4444' }} />
              <span>
                插件宿主已熔断安全停机（30 秒内连续异常达阈值），已隔离防止影响主引擎。请排查插件后手动重启宿主。
              </span>
            </div>
            <button
              type="button"
              data-plugin-action="restart-host"
              disabled={busyKey !== null}
              onClick={() => void runAction('restart-host', () => runtime.restartHost(), '插件宿主已重启')}
              className="flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-white disabled:opacity-50"
              style={{ background: '#ef4444' }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>重启宿主</span>
            </button>
          </div>
        )}

        {/* 宿主状态与全局操作 */}
        <div
          className="rounded-xl border p-3"
          style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div
                className="flex h-8 w-8 items-center justify-center rounded-xl"
                style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
              >
                <Plug className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-semibold">插件宿主状态</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  <span data-plugin-host-running={hostStatus?.running ? 'true' : 'false'}>
                    运行状态：{hostStatus?.running ? '运行中' : '未启动'}
                  </span>
                  <span>模式：{hostStatus?.mode === 'in_process' ? '进程内（仅测试）' : '独立子进程'}</span>
                  {hostStatus?.pid !== undefined && <span>PID：{hostStatus.pid}</span>}
                  <span>重启次数：{hostStatus?.restartCount ?? 0}</span>
                  {hostStatus?.lastDispatchedPluginId && (
                    <span>最近派发：{hostStatus.lastDispatchedPluginId}</span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-plugin-action="rescan"
                disabled={busyKey !== null}
                onClick={() => void runAction('rescan', () => runtime.rescanPlugins(), '插件目录已重新扫描')}
                className="flex min-h-[32px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>重新扫描目录</span>
              </button>
              <button
                type="button"
                data-plugin-action="restart-host"
                disabled={busyKey !== null}
                onClick={() => void runAction('restart-host', () => runtime.restartHost(), '插件宿主已重启')}
                className="flex min-h-[32px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50"
                style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>重启宿主</span>
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div
            className="rounded-xl px-3 py-2 text-xs"
            data-plugin-panel-error="true"
            style={{ background: 'rgba(239,68,68,0.12)', color: '#ef4444' }}
          >
            {error}
          </div>
        )}

        {plugins.length === 0 ? (
          <div
            className="rounded-xl border border-dashed px-4 py-8 text-center text-xs"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            尚未发现应用插件。将插件目录（含 manifest.json）放入 {'plugins/<pluginId>/'} 后点击「重新扫描目录」。
          </div>
        ) : (
          <div className="space-y-2.5">
            {plugins.map((plugin) => {
              const isExpanded = Boolean(expanded[plugin.id]);
              const schemaCount = plugin.settingsSchema?.length ?? 0;
              return (
                <div
                  key={plugin.id}
                  data-plugin-card={plugin.id}
                  data-plugin-enabled={plugin.enabled ? 'true' : 'false'}
                  data-plugin-valid={plugin.valid ? 'true' : 'false'}
                  data-plugin-circuit-broken={plugin.circuitBroken ? 'true' : 'false'}
                  className="rounded-xl border p-3"
                  style={{ background: 'var(--bg-panel)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold">{plugin.name}</span>
                        <code className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                          {plugin.id}@{plugin.version}
                        </code>
                        {!plugin.valid && (
                          <span className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'rgba(239,68,68,0.15)', color: '#ef4444' }}>
                            <XCircle className="h-3 w-3" /> 清单无效
                          </span>
                        )}
                        {plugin.circuitBroken && (
                          <span className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px]" data-plugin-badge="circuit-broken" style={{ background: 'rgba(239,68,68,0.15)', color: '#ef4444' }}>
                            <AlertTriangle className="h-3 w-3" /> 已熔断隔离
                          </span>
                        )}
                        {plugin.enabled && plugin.valid && !plugin.circuitBroken && (
                          <span className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'rgba(16,185,129,0.15)', color: '#10b981' }}>
                            <CheckCircle2 className="h-3 w-3" /> 已启用
                          </span>
                        )}
                        {!plugin.enabled && (
                          <span className="rounded px-1.5 py-0.5 text-[10px]" style={{ background: 'var(--bg-input, rgba(127,127,127,0.12))', color: 'var(--text-muted)' }}>
                            已停用
                          </span>
                        )}
                      </div>
                      {plugin.description && (
                        <p className="mt-1 text-[11px] leading-snug" style={{ color: 'var(--text-muted)' }}>
                          {plugin.description}
                        </p>
                      )}
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                        <span>后端：{plugin.hasServerEntry ? (plugin.loaded ? '已加载' : '未加载') : '无'}</span>
                        <span>前端：{plugin.hasClientEntry ? '有' : '无'}</span>
                        <span>重载版本：{plugin.reloadNonce}</span>
                      </div>
                      {(plugin.error || runtime.getLoadError(plugin.id)) && (
                        <div
                          className="mt-1.5 rounded-lg px-2 py-1 text-[11px]"
                          data-plugin-error={plugin.id}
                          style={{ background: 'rgba(239,68,68,0.1)', color: '#ef4444', wordBreak: 'break-word' }}
                        >
                          {plugin.error || runtime.getLoadError(plugin.id)}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {plugin.enabled ? (
                        <button
                          type="button"
                          data-plugin-action="disable"
                          disabled={busyKey !== null}
                          onClick={() => {
                            const key = `${plugin.id}:disable`;
                            setBusyKey(key);
                            setError(null);
                            runtime
                              .disablePlugin(plugin.id)
                              .then(() => onToast?.(`已停用插件 ${plugin.name}`))
                              .catch((err) => setError(formatError(err)))
                              .finally(() => setBusyKey(null));
                          }}
                          className="flex min-h-[32px] items-center gap-1 rounded-lg border px-2.5 text-xs disabled:opacity-50"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        >
                          <Square className="h-3.5 w-3.5" />
                          <span>{busyKey === `${plugin.id}:disable` ? '停用中…' : '停用'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-plugin-action="enable"
                          disabled={busyKey !== null || !plugin.valid}
                          onClick={() => {
                            setBusyKey(`${plugin.id}:enable`);
                            setError(null);
                            runtime
                              .enablePlugin(plugin.id)
                              .then(() => onToast?.(`已启用插件 ${plugin.name}`))
                              .catch((err) => setError(formatError(err)))
                              .finally(() => setBusyKey(null));
                          }}
                          className="flex min-h-[32px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-white disabled:opacity-50"
                          style={{ background: 'var(--accent-primary)' }}
                        >
                          <Power className="h-3.5 w-3.5" />
                          <span>{busyKey === `${plugin.id}:enable` ? '启用中…' : '启用'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-plugin-action="reload"
                        disabled={busyKey !== null || !plugin.enabled || !plugin.valid}
                        onClick={() => {
                          setBusyKey(`${plugin.id}:reload`);
                          setError(null);
                          runtime
                            .reloadPlugin(plugin.id)
                            .then(() => onToast?.(`已重载插件 ${plugin.name}`))
                            .catch((err) => setError(formatError(err)))
                            .finally(() => setBusyKey(null));
                        }}
                        className="flex min-h-[32px] items-center gap-1 rounded-lg border px-2.5 text-xs disabled:opacity-50"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>{busyKey === `${plugin.id}:reload` ? '重载中…' : '重载'}</span>
                      </button>
                      {schemaCount > 0 && (
                        <button
                          type="button"
                          data-plugin-action="toggle-settings"
                          onClick={() =>
                            setExpanded((prev) => ({ ...prev, [plugin.id]: !isExpanded }))
                          }
                          className="flex min-h-[32px] items-center gap-1 rounded-lg border px-2.5 text-xs"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                        >
                          <Play className="h-3 w-3" style={{ transform: isExpanded ? 'rotate(90deg)' : 'none', transition: 'transform 120ms' }} />
                          <span>设置（{schemaCount}）</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && schemaCount > 0 && (
                    <div
                      className="mt-3 border-t pt-3"
                      data-plugin-settings-form={plugin.id}
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <PluginSettingsForm plugin={plugin} onToast={onToast} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
