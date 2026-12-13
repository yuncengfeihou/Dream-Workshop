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
}

export const WorldPackVisualAssetsSection: React.FC<Props> = ({
  worldPackId,
  uiConfig,
  regions,
  onSaved,
  onError,
  onToast,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const persistUiSlice = async (patch: WorldPackUiConfig, toastMsg: string) => {
    const { meta } = await api.updateWorldPackMeta(worldPackId, { uiConfig: patch });
    await onSaved(meta);
    onToast?.(toastMsg);
  };

  const handleUpload = async (file: File, target: 'cover' | string) => {
    setBusyKey(`upload:${target}`);
    try {
      const { asset } = await api.uploadAsset(worldPackId, file);
      if (target === 'cover') {
        await persistUiSlice({ coverAsset: asset.id }, '作品封面已更新');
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

  const handleRemove = async (target: 'cover' | string) => {
    setBusyKey(`remove:${target}`);
    try {
      if (target === 'cover') {
        await persistUiSlice({ coverAsset: '' }, '已移除作品封面');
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

  return (
    <div className="space-y-4">
      <div className="df-surface space-y-2.5 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            作品封面（书架竖版 3:4 展示）
          </div>
          <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            可在「阅读与行为 → 背景与氛围」中开启将封面用作聊天背景
          </span>
        </div>
        <div className="flex items-center gap-3.5">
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
            <label className="df-btn h-7.5 cursor-pointer px-3 text-[11px]">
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
                className="df-btn-ghost h-7.5 px-2.5 text-[11px]"
              >
                移除
              </button>
            )}
          </div>
        </div>
      </div>

      {regions.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
            分大区场景背景（进入对应大区自动切换，优先于封面与全局背景）
          </div>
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
        </div>
      )}
    </div>
  );
};
