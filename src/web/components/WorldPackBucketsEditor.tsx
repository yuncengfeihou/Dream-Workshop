import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import type { CustomBucketDef, WorldPackMeta } from '../../shared/types.js';
import { DfSelect } from './DfSelect.js';

interface Props {
  meta: WorldPackMeta;
  onChange: (next: WorldPackMeta) => void;
}

export const WorldPackBucketsEditor: React.FC<Props> = ({ meta, onChange }) => {
  const buckets = meta.buckets || [];
  const [advancedIndex, setAdvancedIndex] = useState<number | null>(null);

  const updateAt = (index: number, patch: Partial<CustomBucketDef>) => {
    const next = [...buckets];
    next[index] = { ...next[index], ...patch };
    onChange({ ...meta, buckets: next });
  };

  const addBucket = () => {
    const next: CustomBucketDef = {
      key: `bucket_${Date.now().toString(36)}`,
      label: `宏观账本${buckets.length + 1}`,
      section: 'overview',
      emptyHint: '尚无重大记录',
      isPlotLedger: false,
    };
    onChange({ ...meta, buckets: [...buckets, next] });
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>宏观账本</div>
          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            用于记录跨回合的重大局势与分水岭，不承担题材专属的小机制。
          </div>
        </div>
        <button type="button" onClick={addBucket} className="df-btn h-7 px-2.5 text-[11px]">
          <Plus className="h-3 w-3" />
          添加账本
        </button>
      </div>
      {buckets.length === 0 ? (
        <div className="df-surface px-3 py-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          尚未配置宏观账本。需要追踪长线政局、势力变化或主线里程碑时再添加。
        </div>
      ) : (
        buckets.map((bucket, index) => (
          <div key={index} className="df-surface space-y-2 p-3 text-[11px]">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
              <label className="flex flex-col gap-1 sm:col-span-4">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>账本名称</span>
                <input
                  value={bucket.label}
                  onChange={(event) => updateAt(index, { label: event.target.value })}
                  className="df-input h-8 px-2.5 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1 sm:col-span-3">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>展示分区</span>
                <DfSelect
                  value={bucket.section || 'overview'}
                  onChange={(value) => updateAt(index, { section: value === 'worldtick' ? 'worldtick' : 'overview' })}
                  size="xs"
                  className="w-full"
                  options={[
                    { value: 'overview', label: '总览账本' },
                    { value: 'worldtick', label: '世界演进' },
                  ]}
                />
              </label>
              <label className="flex flex-col gap-1 sm:col-span-4">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>空账本提示</span>
                <input
                  value={bucket.emptyHint || ''}
                  onChange={(event) => updateAt(index, { emptyHint: event.target.value || undefined })}
                  className="df-input h-8 px-2.5 text-xs"
                />
              </label>
              <div className="flex items-end gap-2 sm:col-span-1">
                <button
                  type="button"
                  onClick={() => setAdvancedIndex(advancedIndex === index ? null : index)}
                  className="df-btn-ghost h-8 w-8 p-0"
                  title="高级标识"
                >
                  {advancedIndex === index ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdvancedIndex((prev) =>
                      prev === null ? null : prev === index ? null : prev > index ? prev - 1 : prev,
                    );
                    onChange({ ...meta, buckets: buckets.filter((_, itemIndex) => itemIndex !== index) });
                  }}
                  className="df-btn-ghost h-8 w-8 p-0"
                  style={{ color: 'var(--accent-danger)' }}
                  title="删除账本"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[10.5px]">
              <input
                type="checkbox"
                checked={Boolean(bucket.isPlotLedger)}
                onChange={(event) => updateAt(index, { isPlotLedger: event.target.checked })}
              />
              作为主线 / 分水岭账本（已完结条目会抬升召回阈值）
            </label>
            {advancedIndex === index && (
              <label className="flex flex-col gap-1">
                <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>高级标识（key）</span>
                <input
                  value={bucket.key}
                  onChange={(event) => updateAt(index, { key: event.target.value.replace(/[^a-zA-Z0-9_-]/g, '_') })}
                  className="df-input h-8 px-2.5 font-mono text-xs"
                />
              </label>
            )}
          </div>
        ))
      )}
    </div>
  );
};
