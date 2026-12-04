import React, { useState } from 'react';
import { Image as ImageIcon, Upload } from 'lucide-react';
import type { WorldPackMeta, WorldPackUiConfig } from '../../shared/types.js';
import { api, assetUrl } from '../api.js';

const ACCEPT_IMAGE = 'image/png,image/jpeg,image/webp,image/avif,image/gif';

interface Props {
  worldPackId: string;
  uiConfig?: WorldPackUiConfig;
  regions: string[];
  onSaved: (updatedMeta: WorldPackMeta) => Promise<void> | void;
  onError: (stage: string, title: string, err: unknown) => void;
  onToast?: (message: string) => void;
  emptyRegionHint?: string;
}

export const WorldPackVisualAssetsSection: React.FC<Props> = ({
  worldPackId,
  uiConfig,
  regions,
  onSaved,
  onError,
  onToast,
  emptyRegionHint = '该作品暂未配置大区名称，可在「机制与扩展 → 玩法功能开关 → 大区 / 副本清单」中设置大区后绑定对应背景。',
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const persistUiSlice = async (patch: WorldPackUiConfig, toastMsg: string) => {
    const { meta } = await api.updateWorldPackMeta(worldPackId, { uiConfig: patch });
    await onSaved(meta);
    onToast?.(toastMsg);
  };

  const handleUpload = async (file: File, target: 'cover' | 'ambient' | string) => {
    setBusyKey(`upload:${target}`);
    try {
      const { asset } = await api.uploadAsset(worldPackId, file);
      if (target === 'cover') {
        await persistUiSlice({ coverAsset: asset.id }, '作品封面已更新');
      } else if (target === 'ambient') {
        await persistUiSlice({ ambientAsset: asset.id }, '作品默认阅读背景已更新');
      } else {
        await persistUiSlice(
          { regionAssets: { ...(uiConfig?.regionAssets || {}), [target]: asset.id } },
          `大区「${target}」场景背景已更新`,
        );
      }
    } catch (err) {
      onError('作品外观', '上传或保存作品图片失败', err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemove = async (target: 'cover' | 'ambient' | string) => {
    setBusyKey(`remove:${target}`);
    try {
      if (target === 'cover') {
        await persistUiSlice({ coverAsset: '' }, '已移除作品封面');
      } else if (target === 'ambient') {
        await persistUiSlice({ ambientAsset: '' }, '已移除作品默认背景');
      } else {
        const next = { ...(uiConfig?.regionAssets || {}) };
        delete next[target];
        await persistUiSlice({ regionAssets: next }, `已移除大区「${target}」背景`);
      }
    } catch (err) {
      onError('作品外观', '移除作品图片失败', err);
    } finally {
      setBusyKey(null);
    }
  };

  const coverAsset = uiConfig?.coverAsset;
  const ambientAsset = uiConfig?.ambientAsset;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="df-surface space-y-2.5 p-3">
          <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            作品封面（书架竖版 3:4 展示）
          </div>
          <div className="flex items-center gap-3">
            <div
              className="flex aspect-[3/4] h-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border"
              style={{ background: 'var(--bg-page)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              {coverAsset ? (
                <img src={assetUrl(coverAsset)} alt="作品封面" className="h-full w-full object-cover" />
              ) : (
                <ImageIcon className="h-5 w-5 opacity-40" />
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="df-btn h-7 cursor-pointer px-2.5 text-[11px]">
                <Upload className="h-3 w-3" />
                <span>{busyKey === 'upload:cover' ? '上传中…' : coverAsset ? '更换封面' : '上传封面'}</span>
                <input
                  type="file"
                  accept={ACCEPT_IMAGE}
                  disabled={Boolean(busyKey)}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUpload(f, 'cover');
                    e.target.value = '';
                  }}
                />
              </label>
              {coverAsset && (
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleRemove('cover')}
                  className="df-btn-ghost h-7 px-2 text-[11px]"
                >
                  移除
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="df-surface space-y-2.5 p-3">
          <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            作品默认阅读背景
          </div>
          <div className="flex items-center gap-3">
            <div
              className="flex h-20 w-32 shrink-0 items-center justify-center overflow-hidden rounded-lg border"
              style={{ background: 'var(--bg-page)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              {ambientAsset ? (
                <img src={assetUrl(ambientAsset)} alt="作品默认阅读背景" className="h-full w-full object-cover" />
              ) : (
                <ImageIcon className="h-5 w-5 opacity-40" />
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="df-btn h-7 cursor-pointer px-2.5 text-[11px]">
                <Upload className="h-3 w-3" />
                <span>{busyKey === 'upload:ambient' ? '上传中…' : ambientAsset ? '更换背景' : '上传背景'}</span>
                <input
                  type="file"
                  accept={ACCEPT_IMAGE}
                  disabled={Boolean(busyKey)}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUpload(f, 'ambient');
                    e.target.value = '';
                  }}
                />
              </label>
              {ambientAsset && (
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleRemove('ambient')}
                  className="df-btn-ghost h-7 px-2 text-[11px]"
                >
                  移除
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          分大区场景背景（进入对应大区自动淡入，优先于作品默认背景）
        </div>
        {regions.length === 0 ? (
          <div className="df-surface px-3 py-2.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {emptyRegionHint}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {regions.map((region) => {
              const asset = uiConfig?.regionAssets?.[region];
              return (
                <div
                  key={region}
                  className="df-surface flex flex-wrap items-center justify-between gap-2 px-2.5 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <div
                      className="flex h-10 w-16 shrink-0 items-center justify-center overflow-hidden rounded"
                      style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}
                    >
                      {asset ? (
                        <img src={assetUrl(asset)} alt={region} className="h-full w-full object-cover" />
                      ) : (
                        <ImageIcon className="h-3.5 w-3.5 opacity-35" />
                      )}
                    </div>
                    <span className="truncate text-[11.5px] font-medium" style={{ color: 'var(--text-main)' }}>
                      {region}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <label className="df-btn h-6 cursor-pointer px-2 text-[10.5px]">
                      <span>{busyKey === `upload:${region}` ? '上传中…' : asset ? '更换' : '上传'}</span>
                      <input
                        type="file"
                        accept={ACCEPT_IMAGE}
                        disabled={Boolean(busyKey)}
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUpload(f, region);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {asset && (
                      <button
                        type="button"
                        disabled={Boolean(busyKey)}
                        onClick={() => void handleRemove(region)}
                        className="df-btn-ghost h-6 px-2 text-[10.5px]"
                      >
                        移除
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
