import React, { useState } from 'react';
import { Image as ImageIcon, Upload } from 'lucide-react';
import type { WorldPackMeta, WorldPackUiConfig } from '../../shared/types.js';
import { api, assetUrl } from '../api.js';

const ACCEPT_IMAGE = 'image/png,image/jpeg,image/webp,image/avif,image/gif';

interface Props {
  worldPackId: string;
  uiConfig?: WorldPackUiConfig;
  onSaved: (updatedMeta: WorldPackMeta) => Promise<void> | void;
  onError: (stage: string, title: string, err: unknown) => void;
  onToast?: (message: string) => void;
}

/**
 * 作品封面缩略上传（3:4 竖版）。分大区场景背景已迁至「玩法与规则 → 时间、阶段与大区」统一维护。
 */
export const WorldPackVisualAssetsSection: React.FC<Props> = ({
  worldPackId,
  uiConfig,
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

  const handleUploadCover = async (file: File) => {
    setBusyKey('upload:cover');
    try {
      const { asset } = await api.uploadAsset(worldPackId, file);
      await persistUiSlice({ coverAsset: asset.id }, '作品封面已更新');
    } catch (err) {
      onError('作品外观', '上传或保存作品封面失败', err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveCover = async () => {
    setBusyKey('remove:cover');
    try {
      await persistUiSlice({ coverAsset: '' }, '已移除作品封面');
    } catch (err) {
      onError('作品外观', '移除作品封面失败', err);
    } finally {
      setBusyKey(null);
    }
  };

  const coverAsset = uiConfig?.coverAsset;

  return (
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
                if (f) void handleUploadCover(f);
                e.target.value = '';
              }}
            />
          </label>
          {coverAsset && (
            <button
              type="button"
              disabled={Boolean(busyKey)}
              onClick={() => void handleRemoveCover()}
              className="df-btn-ghost h-7.5 px-2.5 text-[11px]"
            >
              移除
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
