import React, { useEffect, useState } from 'react';
import { Plus, Trash2, UserRound } from 'lucide-react';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import type { CharacterLiveState, LifeStatus, LiveWorldState, WorldPackMeta } from '../../shared/types.js';
import { DfSelect } from './DfSelect.js';
import { CHARACTER_TIER_LABELS } from '../domainLabels.js';

interface Props {
  value: LiveWorldState;
  meta: WorldPackMeta;
  onChange: (next: LiveWorldState) => void;
}

const STATUS_OPTIONS: Array<{ value: LifeStatus; label: string }> = [
  { value: '活跃', label: '活跃' },
  { value: '未登场', label: '未登场' },
  { value: '外放退场', label: '外放退场' },
  { value: '已故', label: '已故' },
];

const TIER_OPTIONS: Array<{ value: CharacterLiveState['tier']; label: string }> = [
  { value: 'core', label: CHARACTER_TIER_LABELS.core },
  { value: 'vip', label: CHARACTER_TIER_LABELS.vip },
  { value: 'promoted', label: CHARACTER_TIER_LABELS.promoted },
  { value: 'minor', label: CHARACTER_TIER_LABELS.minor },
];

function createCharacter(name: string): CharacterLiveState {
  return {
    status: '活跃',
    role: '新人物',
    attitude: '审慎观望',
    delta: '初登场',
    location: '',
    tier: 'minor',
    cse: { core: '', adaptive: '', situational: '' },
    directedStances: {},
    cseHistory: [],
  };
}

export const WorldPackInitialStateEditor: React.FC<Props> = ({ value, meta, onChange }) => {
  const caps = resolveWorldCapabilities(meta);
  const characters = Object.entries(value.characters || {});
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    setNameDrafts((prev) => {
      const next: Record<string, string> = {};
      let changed = false;
      for (const [key, val] of Object.entries(prev)) {
        if (key in (value.characters || {})) {
          next[key] = val;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [value.characters]);

  const patchWorld = (patch: Partial<LiveWorldState['world']>) => {
    onChange({ ...value, world: { ...value.world, ...patch } });
  };

  const patchProtagonist = (patch: Partial<LiveWorldState['protagonist']>) => {
    onChange({ ...value, protagonist: { ...value.protagonist, ...patch } });
  };

  const patchCharacter = (name: string, patch: Partial<CharacterLiveState>) => {
    onChange({
      ...value,
      characters: {
        ...value.characters,
        [name]: { ...value.characters[name], ...patch },
      },
    });
  };

  const commitRenameCharacter = (oldName: string) => {
    const raw = nameDrafts[oldName];
    if (raw === undefined) return;
    const nextName = raw.trim();
    setNameDrafts((prev) => {
      const next = { ...prev };
      delete next[oldName];
      return next;
    });
    if (!nextName || nextName === oldName || value.characters[nextName]) return;
    const nextCharacters: Record<string, CharacterLiveState> = {};
    for (const [k, charVal] of Object.entries(value.characters || {})) {
      if (k === oldName) {
        nextCharacters[nextName] = charVal;
      } else {
        nextCharacters[k] = charVal;
      }
    }
    onChange({ ...value, characters: nextCharacters });
  };

  const addCharacter = () => {
    let index = characters.length + 1;
    let name = `新人物${index}`;
    while (value.characters[name]) {
      index += 1;
      name = `新人物${index}`;
    }
    onChange({ ...value, characters: { ...value.characters, [name]: createCharacter(name) } });
  };

  const removeCharacter = (name: string) => {
    const nextCharacters = { ...value.characters };
    delete nextCharacters[name];
    setNameDrafts((prev) => {
      if (!(name in prev)) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
    onChange({ ...value, characters: nextCharacters });
  };

  return (
    <div className="space-y-4 text-xs">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>开局纪年日期</span>
          <input
            value={value.world.eraDate}
            onChange={(event) => patchWorld({ eraDate: event.target.value })}
            className="df-input w-full px-3 py-1.5 text-xs"
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>默认地点</span>
          <input
            value={value.world.location}
            onChange={(event) => patchWorld({ location: event.target.value })}
            className="df-input w-full px-3 py-1.5 text-xs"
          />
        </label>
        {caps.regions && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>所属大区</span>
            <input
              value={value.world.region || ''}
              onChange={(event) => patchWorld({ region: event.target.value || undefined })}
              placeholder="留空表示由地点自动解析"
              className="df-input w-full px-3 py-1.5 text-xs"
            />
          </label>
        )}
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>开局天气</span>
          <input
            value={value.world.weather}
            onChange={(event) => patchWorld({ weather: event.target.value })}
            className="df-input w-full px-3 py-1.5 text-xs"
          />
        </label>
        {caps.storyPhases && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>开局阶段</span>
            <input
              type="number"
              min={1}
              max={20}
              value={value.world.phase}
              onChange={(event) => {
                const phase = Math.max(1, Math.min(20, Number(event.target.value) || 1));
                patchWorld({ phase, phaseName: meta.phaseNames?.[phase] ?? '' });
              }}
              className="df-input w-full px-3 py-1.5 text-xs"
            />
          </label>
        )}
      </div>

      <div className="border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>
            主角开局态{meta.protagonistName || value.protagonist.name ? ` · ${meta.protagonistName || value.protagonist.name}` : ''}
          </span>
          <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            主角名可在上方「主角与开局 → 主角设定」统一修改
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {caps.calendarAging && (
            <label className="flex flex-col gap-1.5">
              <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>开局年龄</span>
              <input
                type="number"
                min={0}
                max={10000}
                value={value.protagonist.age}
                onChange={(event) => {
                  const age = Math.min(10000, Math.max(0, Math.round(Number(event.target.value) || 0)));
                  patchProtagonist({ age, baseAge: age });
                }}
                className="df-input w-full px-3 py-1.5 text-xs"
              />
            </label>
          )}
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>初始身份 / 头衔</span>
            <input
              value={value.protagonist.rankTitle || ''}
              onChange={(event) => patchProtagonist({ rankTitle: event.target.value || undefined })}
              className="df-input w-full px-3 py-1.5 text-xs"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>身体 / 精神状态</span>
            <input
              value={value.protagonist.health || ''}
              onChange={(event) => patchProtagonist({ health: event.target.value || undefined })}
              className="df-input w-full px-3 py-1.5 text-xs"
            />
          </label>
          <label className="flex flex-col gap-1.5 sm:col-span-2">
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>当前目标焦点</span>
            <input
              value={value.protagonist.currentFocus}
              onChange={(event) => patchProtagonist({ currentFocus: event.target.value })}
              className="df-input w-full px-3 py-1.5 text-xs"
            />
          </label>
        </div>
      </div>

      <div className="border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold" style={{ color: 'var(--accent-primary)' }}>开局初始人物</div>
            <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              仅影响之后新建的存档或序幕重新切换，不会改写既有存档。
            </div>
          </div>
          <button type="button" onClick={addCharacter} className="df-btn h-7 px-2.5 text-[11px]">
            <Plus className="h-3 w-3" />
            添加人物
          </button>
        </div>
        {characters.length === 0 ? (
          <div className="df-surface px-3 py-4 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
            开局没有其他初始人物。可添加同伴、对手或开局在场角色。
          </div>
        ) : (
          <div className="space-y-2.5">
            {characters.map(([name, character], index) => (
              <div key={index} className="df-surface space-y-2.5 p-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>人物名</span>
                    <input
                      value={nameDrafts[name] ?? name}
                      onChange={(event) =>
                        setNameDrafts((prev) => ({ ...prev, [name]: event.target.value }))
                      }
                      onBlur={() => commitRenameCharacter(name)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                          event.currentTarget.blur();
                        }
                      }}
                      className="df-input h-8 px-2.5 text-xs font-medium"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>身份</span>
                    <input
                      value={character.role}
                      onChange={(event) => patchCharacter(name, { role: event.target.value })}
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>初始态度</span>
                    <input
                      value={character.attitude}
                      onChange={(event) => patchCharacter(name, { attitude: event.target.value })}
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>位置</span>
                    <input
                      value={character.location || ''}
                      onChange={(event) => patchCharacter(name, { location: event.target.value || undefined })}
                      className="df-input h-8 px-2.5 text-xs"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UserRound className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
                    <DfSelect
                      value={character.status}
                      onChange={(status) => patchCharacter(name, { status: status as LifeStatus })}
                      size="xs"
                      className="w-28"
                      options={STATUS_OPTIONS}
                    />
                    <DfSelect
                      value={character.tier}
                      onChange={(tier) => patchCharacter(name, { tier: tier as CharacterLiveState['tier'] })}
                      size="xs"
                      className="w-32"
                      options={TIER_OPTIONS}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => removeCharacter(name)}
                    className="df-btn-ghost h-7 px-2 text-[11px]"
                    style={{ color: 'var(--accent-danger)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    移除人物
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
