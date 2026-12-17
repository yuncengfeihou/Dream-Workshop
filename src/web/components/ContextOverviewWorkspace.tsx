import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Cpu,
  Database,
  Eye,
  FileCode2,
  FlaskConical,
  Info,
  Layers,
  RefreshCw,
  Sliders,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { inspectMergedTextRules } from '../../shared/text-rules.js';
import type {
  PresetDocument,
  PresetSlot,
  TextTransformRule,
  TurnCacheDiffReport,
  TurnInspectSnapshot,
  WorldPackSimulateResponse,
} from '../../shared/types.js';
import { resolveWorldCapabilities } from '../../shared/world-capabilities.js';
import {
  api,
  type InspectableTurnItem,
  type PresetPreviewAgent,
  type PresetSlotModulePreview,
  type SaveListItem,
  type WorldPackDetailPayload,
  type WorldPackListItem,
} from '../api.js';
import { DfSelect } from './DfSelect.js';
import { TurnInspectContent } from './TurnInspectContent.js';
import type { StudioJumpRequest } from './StudioWorkspace.js';

export type ContextPerspective = 'writer' | 'director' | 'chronicler' | 'copilot';
export type ContextInspectMode = 'static' | 'simulate' | 'turn';
type ContextLayerId = 'L0_cold' | 'L0_l2_volumes' | 'L1_window' | 'L2_hot';

interface Props {
  headerLeading?: React.ReactNode;
  headerTrailing?: React.ReactNode;
  isMobile?: boolean;
  worldpacks: WorldPackListItem[];
  presets: PresetDocument[];
  saves: SaveListItem[];
  preferredWorldPackId?: string;
  preferredPresetId?: string;
  onSelectedWorldPackChange?: (worldPackId: string) => void;
  onSelectedPresetChange?: (presetId: string) => void;
  activeSaveId?: string;
  activeWorldPackId?: string;
  activePresetId?: string;
  jumpIntent?: {
    worldPackId?: string;
    presetId?: string;
    nonce: number;
  };
  globalTextRules?: TextTransformRule[];
  onStudioJump: (req: StudioJumpRequest) => void;
}

interface PipelineBlockItem {
  id: string;
  layer: ContextLayerId;
  title: string;
  sourceLabel: string;
  status: 'configured' | 'active' | 'unmet' | 'runtime';
  estTokens: number;
  summary: string;
  fullText: string;
  reason?: string;
  jump?: StudioJumpRequest;
}

const LAYER_META: Record<
  ContextLayerId,
  { badge: string; title: string; color: string; bg: string }
> = {
  L0_cold: {
    badge: 'L0 冷前缀',
    title: '静态世界与系统指令前缀（可命中缓存）',
    color: 'var(--accent-secondary)',
    bg: 'var(--accent-secondary-soft)',
  },
  L0_l2_volumes: {
    badge: 'L0 远期卷宗',
    title: '压缩卷宗摘要与已归档阶段记忆',
    color: 'var(--accent-primary)',
    bg: 'var(--accent-primary-soft)',
  },
  L1_window: {
    badge: 'L1 近期窗口',
    title: '近期完整对话回合与本轮前情边界',
    color: '#d49d5b',
    bg: 'rgba(212, 157, 91, 0.14)',
  },
  L2_hot: {
    badge: 'L2 实时热注入',
    title: '本轮激活设定、条件指令、实时状态与记忆',
    color: 'var(--accent-danger)',
    bg: 'var(--accent-danger-soft)',
  },
};

const PERSPECTIVE_TABS: Array<{ id: ContextPerspective; label: string; desc: string }> = [
  { id: 'writer', label: '正文主笔', desc: 'Pass 2 主笔实际看到的 1.5 层上下文编排' },
  { id: 'director', label: '深谋导演', desc: 'Pass 1 深谋导演的规划前缀与触发态视图' },
  { id: 'chronicler', label: '后台场记', desc: 'Pass 3 后台场记、选项策划与护栏精修注入视图' },
  { id: 'copilot', label: '灵感助手', desc: 'Copilot 创作顾问读取的作品设定与状态视角' },
];

const MODE_TABS: Array<{ id: ContextInspectMode; label: string }> = [
  { id: 'static', label: '静态预览' },
  { id: 'simulate', label: '条件试演' },
  { id: 'turn', label: '真实回合' },
];

function estimateCharsTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 2.2));
}

function summarizeLines(text: string, maxLen = 140): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return '（当前未填入内容）';
  return compact.length > maxLen ? `${compact.slice(0, maxLen)}…` : compact;
}

function buildStatusBadge(status: PipelineBlockItem['status']): {
  label: string;
  bg: string;
  color: string;
} {
  switch (status) {
    case 'active':
      return { label: '可生效', bg: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' };
    case 'unmet':
      return { label: '未命中', bg: 'rgba(244, 63, 94, 0.14)', color: 'var(--accent-danger)' };
    case 'runtime':
      return { label: '运行期动态', bg: 'var(--bg-elevated)', color: 'var(--text-muted)' };
    default:
      return { label: '已配置', bg: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' };
  }
}

function resolveScopedPresetId(
  wpId: string,
  presets: PresetDocument[],
  preferred?: string,
  defaultWpPresetId?: string,
): string {
  const allowed = presets.filter((p) => !p.ownerWorldPackId || p.ownerWorldPackId === wpId);
  if (preferred && allowed.some((p) => p.id === preferred)) return preferred;
  if (defaultWpPresetId && allowed.some((p) => p.id === defaultWpPresetId)) return defaultWpPresetId;
  return allowed.find((p) => !p.ownerWorldPackId)?.id || allowed[0]?.id || presets[0]?.id || '';
}

export const ContextOverviewWorkspace: React.FC<Props> = ({
  headerLeading,
  headerTrailing,
  isMobile = false,
  worldpacks,
  presets,
  saves,
  preferredWorldPackId,
  preferredPresetId,
  onSelectedWorldPackChange,
  onSelectedPresetChange,
  activeSaveId,
  activeWorldPackId,
  activePresetId,
  jumpIntent,
  globalTextRules = [],
  onStudioJump,
}) => {
  const initialWpId =
    (jumpIntent && jumpIntent.nonce > 0 ? jumpIntent.worldPackId : undefined) ||
    preferredWorldPackId ||
    activeWorldPackId ||
    worldpacks[0]?.id ||
    '';
  const initialWp = worldpacks.find((w) => w.id === initialWpId);
  const [selectedWpId, setSelectedWpId] = useState<string>(initialWpId);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(() =>
    resolveScopedPresetId(
      initialWpId,
      presets,
      (jumpIntent && jumpIntent.nonce > 0 ? jumpIntent.presetId : undefined) ||
        preferredPresetId ||
        activePresetId,
      initialWp?.defaultPresetId,
    ),
  );
  const [perspective, setPerspective] = useState<ContextPerspective>('writer');
  const [mode, setMode] = useState<ContextInspectMode>('static');

  const [wpDetail, setWpDetail] = useState<WorldPackDetailPayload | null>(null);
  const [previewData, setPreviewData] = useState<Awaited<ReturnType<typeof api.previewPresetCompile>> | null>(null);
  const [simulateData, setSimulateData] = useState<WorldPackSimulateResponse | null>(null);
  const [simBaseSaveId, setSimBaseSaveId] = useState<string>('');
  const [simRegion, setSimRegion] = useState<string>('');
  const [simPhase, setSimPhase] = useState<string>('');
  const [simDays, setSimDays] = useState<string>('');

  const [selectedSaveId, setSelectedSaveId] = useState<string>('');
  const [turnsState, setTurnsState] = useState<{ saveId: string; turns: InspectableTurnItem[] }>({
    saveId: '',
    turns: [],
  });
  const [selectedTurnId, setSelectedTurnId] = useState<string>('');
  const [turnSnapshot, setTurnSnapshot] = useState<TurnInspectSnapshot | null>(null);
  const [turnCacheDiff, setTurnCacheDiff] = useState<TurnCacheDiffReport | null>(null);
  const [turnWriterContextWindowTokens, setTurnWriterContextWindowTokens] = useState<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedBlocks, setExpandedBlocks] = useState<Record<string, boolean>>({});
  const [showAllTurnSaves, setShowAllTurnSaves] = useState(false);
  const lastConsumedJumpNonceRef = useRef(0);

  // 外部跳转同步作品与预设（每次外部跳入仅消费一次，不覆盖用户在页面内的后续选择）
  useEffect(() => {
    const nonce = jumpIntent?.nonce ?? 0;
    if (nonce <= 0 || nonce === lastConsumedJumpNonceRef.current) return;
    lastConsumedJumpNonceRef.current = nonce;
    const nextWp = jumpIntent?.worldPackId || preferredWorldPackId || worldpacks[0]?.id || '';
    if (nextWp) {
      setSelectedWpId(nextWp);
      onSelectedWorldPackChange?.(nextWp);
      const wpItem = worldpacks.find((w) => w.id === nextWp);
      const nextPreset = resolveScopedPresetId(
        nextWp,
        presets,
        jumpIntent?.presetId || preferredPresetId,
        wpItem?.defaultPresetId,
      );
      setSelectedPresetId(nextPreset);
      if (nextPreset) onSelectedPresetChange?.(nextPreset);
      setSimRegion('');
      setSimPhase('');
      setSimDays('');
      setSimBaseSaveId('');
    } else if (jumpIntent?.presetId || preferredPresetId) {
      const nextPreset = jumpIntent?.presetId || preferredPresetId || '';
      setSelectedPresetId(nextPreset);
      if (nextPreset) onSelectedPresetChange?.(nextPreset);
    }
  }, [
    jumpIntent,
    preferredWorldPackId,
    preferredPresetId,
    presets,
    worldpacks,
    onSelectedWorldPackChange,
    onSelectedPresetChange,
  ]);

  // 当前作品切换时确保预设遵守作用域白名单并联动默认预设与快捷搜索上下文
  const handleSelectWorldPack = (nextWpId: string) => {
    setSelectedWpId(nextWpId);
    onSelectedWorldPackChange?.(nextWpId);
    const wpItem = worldpacks.find((w) => w.id === nextWpId);
    const nextPresetId = resolveScopedPresetId(nextWpId, presets, undefined, wpItem?.defaultPresetId);
    setSelectedPresetId(nextPresetId);
    if (nextPresetId) onSelectedPresetChange?.(nextPresetId);
    setShowAllTurnSaves(false);
    setSimRegion('');
    setSimPhase('');
    setSimDays('');
    setSimBaseSaveId('');
  };

  const handleSelectPreset = (nextPresetId: string) => {
    setSelectedPresetId(nextPresetId);
    onSelectedPresetChange?.(nextPresetId);
  };

  const scopedPresets = useMemo(
    () => presets.filter((p) => !p.ownerWorldPackId || p.ownerWorldPackId === selectedWpId),
    [presets, selectedWpId],
  );

  useEffect(() => {
    if (!selectedWpId) return;
    if (selectedPresetId && scopedPresets.some((p) => p.id === selectedPresetId)) return;
    const wpItem = worldpacks.find((w) => w.id === selectedWpId);
    const nextPresetId = resolveScopedPresetId(selectedWpId, presets, undefined, wpItem?.defaultPresetId);
    setSelectedPresetId(nextPresetId);
    if (nextPresetId) onSelectedPresetChange?.(nextPresetId);
  }, [presets, scopedPresets, selectedPresetId, selectedWpId, worldpacks, onSelectedPresetChange]);

  const currentPreset = useMemo(
    () => presets.find((p) => p.id === selectedPresetId) || null,
    [presets, selectedPresetId],
  );

  const currentWorldSaves = useMemo(
    () => saves.filter((s) => s.worldPackId === selectedWpId),
    [saves, selectedWpId],
  );

  const turnSaveOptions = useMemo(
    () => (showAllTurnSaves ? saves : currentWorldSaves),
    [currentWorldSaves, saves, showAllTurnSaves],
  );

  const selectedTurnSave = useMemo(
    () => saves.find((s) => s.id === selectedSaveId) || null,
    [saves, selectedSaveId],
  );

  // 初始化试演种子存档 & 回合观测存档
  useEffect(() => {
    if (mode !== 'turn') return;
    if (selectedSaveId && turnSaveOptions.some((s) => s.id === selectedSaveId)) return;
    const preferredSave =
      (activeSaveId && turnSaveOptions.some((s) => s.id === activeSaveId) ? activeSaveId : '') ||
      turnSaveOptions[0]?.id ||
      '';
    setSelectedSaveId(preferredSave);
  }, [activeSaveId, mode, selectedSaveId, turnSaveOptions]);

  // 加载静态预览 + 作品详情（用于静态 / 条件试演）
  const loadStaticAndSimulate = useCallback(async () => {
    if (!selectedWpId || !selectedPresetId || mode === 'turn') return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [detailRes, previewRes] = await Promise.all([
        api.getWorldPack(selectedWpId),
        api.previewPresetCompile(selectedPresetId, { worldPackId: selectedWpId }),
      ]);
      setWpDetail(detailRes);
      setPreviewData(previewRes);

      if (mode === 'simulate') {
        const parsedPhase = simPhase.trim() !== '' && Number.isFinite(Number(simPhase)) ? Number(simPhase) : undefined;
        const parsedDays = simDays.trim() !== '' && Number.isFinite(Number(simDays)) ? Number(simDays) : undefined;
        const simRes = await api.simulateWorldPack(selectedWpId, {
          baseSaveId: simBaseSaveId || undefined,
          overrides: {
            ...(simRegion.trim() ? { currentRegion: simRegion.trim() } : {}),
            ...(parsedPhase !== undefined ? { phase: parsedPhase } : {}),
            ...(parsedDays !== undefined ? { elapsedDays: parsedDays } : {}),
          },
        });
        setSimulateData(simRes);
      } else {
        setSimulateData(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [mode, selectedPresetId, selectedWpId, simBaseSaveId, simDays, simPhase, simRegion]);

  useEffect(() => {
    if (mode === 'static' || mode === 'simulate') {
      void loadStaticAndSimulate();
    }
  }, [loadStaticAndSimulate, mode]);

  const resetTurnInspectForSaveSwitch = useCallback(() => {
    setTurnsState({ saveId: '', turns: [] });
    setSelectedTurnId('');
    setTurnSnapshot(null);
    setTurnCacheDiff(null);
    setTurnWriterContextWindowTokens(null);
    setErrorMsg(null);
  }, []);

  // 加载真实回合列表（与来源存档 ID 绑定，切换存档立即清空旧存档透视状态）
  useEffect(() => {
    resetTurnInspectForSaveSwitch();
    if (mode !== 'turn' || !selectedSaveId) {
      return;
    }
    let cancelled = false;
    setTurnsState({ saveId: selectedSaveId, turns: [] });
    setLoading(true);
    setErrorMsg(null);
    void api
      .listInspectableTurns(selectedSaveId)
      .then((res) => {
        if (cancelled) return;
        const sorted = [...res.turns].sort((a, b) => b.turnIndex - a.turnIndex);
        setTurnsState({ saveId: selectedSaveId, turns: sorted });
        const latestWithSnapshot = sorted.find((t) => t.hasFullSnapshot) || sorted[0];
        setSelectedTurnId(latestWithSnapshot?.turnId || '');
      })
      .catch((err) => {
        if (cancelled) return;
        setTurnsState({ saveId: selectedSaveId, turns: [] });
        setErrorMsg(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, resetTurnInspectForSaveSwitch, selectedSaveId]);

  // 加载指定回合完整透视快照（仅当列表已属于当前存档且目标回合仍在列表内时才请求）
  useEffect(() => {
    if (mode !== 'turn' || !selectedSaveId || !selectedTurnId) {
      if (mode === 'turn') {
        setTurnSnapshot(null);
        setTurnCacheDiff(null);
        setTurnWriterContextWindowTokens(null);
      }
      return;
    }
    if (turnsState.saveId !== selectedSaveId) return;
    if (!turnsState.turns.some((turn) => turn.turnId === selectedTurnId)) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setTurnCacheDiff(null);
    setTurnWriterContextWindowTokens(null);
    void api
      .inspectTurn(selectedSaveId, selectedTurnId)
      .then((res) => {
        if (cancelled) return;
        setTurnSnapshot(res.available ? res.snapshot : null);
        setTurnCacheDiff(res.cacheDiff);
        setTurnWriterContextWindowTokens(res.writerContextWindowTokens);
      })
      .catch((err) => {
        if (!cancelled) {
          setTurnSnapshot(null);
          setTurnCacheDiff(null);
          setTurnWriterContextWindowTokens(null);
          setErrorMsg(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, selectedSaveId, selectedTurnId, turnsState]);

  const mergedTextRulesStats = useMemo(
    () => inspectMergedTextRules(globalTextRules, currentPreset?.textRules, wpDetail?.meta.textRules),
    [currentPreset?.textRules, globalTextRules, wpDetail?.meta.textRules],
  );

  // 将静态 / 试演返回拼装为严格的 1.5 层有序管线列表
  const pipelineBlocks = useMemo((): PipelineBlockItem[] => {
    if (!previewData || !wpDetail) return [];
    const meta = wpDetail.meta;
    const caps = resolveWorldCapabilities(meta);
    const worldCtx = previewData.worldContextPreview;
    const modulesBySlot = previewData.modulesBySlot;

    const findModuleBySlot = (slot: PresetSlot): PresetSlotModulePreview | undefined =>
      (modulesBySlot?.[slot] || []).find((m) => m.enabled);

    const blocks: PipelineBlockItem[] = [];

    if (perspective === 'copilot') {
      const constantEntities = worldCtx?.constantEntities || [];
      blocks.push({
        id: 'copilot-l0-persona',
        layer: 'L0_cold',
        title: '灵感助手身份与创作护栏（System Prompt）',
        sourceLabel: '引擎内建 + 作品基础档案',
        status: 'configured',
        estTokens: estimateCharsTokens(meta.title + meta.protagonistName + (meta.description || '')),
        summary: `当前聚焦作品《${meta.title}》（主角：${meta.protagonistName}${meta.description ? `，简介：${meta.description}` : ''}），保持「只给灵感建议与文本草稿，不越权修改后台状态」边界。`,
        fullText: [
          `作品名称：${meta.title}`,
          meta.description ? `作品简介：${meta.description}` : '',
          `主角：${meta.protagonistName}`,
          `已启用世界能力：${Object.entries(caps).filter(([, v]) => v).map(([k]) => k).join('、') || '纯叙事基础模式'}`,
          `当前绑定预设：${currentPreset?.name || selectedPresetId}（目标字数 ${previewData.lengthVars.targetMinChars}${previewData.lengthVars.targetMaxChars ? `–${previewData.lengthVars.targetMaxChars}` : '+'}）`,
        ]
          .filter(Boolean)
          .join('\n'),
        jump: { section: 'world', worldPackId: meta.id, worldTab: 'config' },
      });

      blocks.push({
        id: 'copilot-l0-protagonist-persona',
        layer: 'L0_cold',
        title: '当前主角档案（<protagonist_persona>）',
        sourceLabel: '作品默认主角档案（静态预览）',
        status: worldCtx?.protagonistPersonaText ? 'configured' : 'runtime',
        estTokens: worldCtx?.protagonistPersonaEstTokens || 0,
        summary: summarizeLines(worldCtx?.protagonistPersonaText || ''),
        fullText: worldCtx?.protagonistPersonaText || '（未配置主角档案）',
        jump: { section: 'world', worldPackId: meta.id, worldTab: 'opening' },
      });

      blocks.push({
        id: 'copilot-l0-lore',
        layer: 'L0_cold',
        title: `作品常驻设定书（${constantEntities.length} 条）`,
        sourceLabel: `作品词条 · always/constant`,
        status: constantEntities.length > 0 ? 'active' : 'runtime',
        estTokens: worldCtx?.constantLoreEstTokens || 0,
        summary:
          constantEntities.length > 0
            ? constantEntities.slice(0, 4).map((e) => e.comment).join('、')
            : '当前作品暂无常驻设定词条。',
        fullText: worldCtx?.constantLoreText || '（无常驻设定词条）',
        jump: {
          section: 'world',
          worldPackId: meta.id,
          worldTab: 'entities',
          entityId: constantEntities[0]?.id,
        },
      });

      blocks.push({
        id: 'copilot-l0-volumes',
        layer: 'L0_l2_volumes',
        title: '远期卷宗摘要（按需引用）',
        sourceLabel: '存档卷宗存储（运行期生成）',
        status: 'runtime',
        estTokens: 0,
        summary: '当玩家对话向灵感助手追问前文伏笔或长期弧光时，注入已归档卷宗摘要。',
        fullText: '可在「真实回合」模式下查看真实存档内已生成的卷宗条目；静态工坊下保持冷前缀纯净。',
      });

      blocks.push({
        id: 'copilot-l1-window',
        layer: 'L1_window',
        title: '近期剧情与灵感会话窗口',
        sourceLabel: 'L1 近期正文 + Copilot 对话流',
        status: 'runtime',
        estTokens: 0,
        summary: '携带当前存档最近数回合正文摘要与创作者同助手的多轮追问记录。',
        fullText: '运行期由存档最近正文窗实时组装，并在发给模型前自动套用发给 AI 前的文本过滤规则。',
      });

      blocks.push({
        id: 'copilot-l2-live',
        layer: 'L2_hot',
        title: simulateData ? `实时状态快照（${simulateData.location} · 阶段 ${simulateData.phaseName}）` : '实时世界状态与结构化面板',
        sourceLabel: simulateData ? '条件试演快照' : '开局状态 / 存档实时状态',
        status: simulateData ? 'active' : 'configured',
        estTokens: simulateData ? estimateCharsTokens(simulateData.directoryText) : 120,
        summary: simulateData
          ? `大区「${simulateData.currentRegion || '默认'}」· 第 ${simulateData.elapsedDays} 天 · 激活指令 ${simulateData.storyDirectives.filter((d) => d.status === 'active').length} 条`
          : `包含人物状态、时间阶段、自定义模块（${meta.customModules?.length ?? 0}）与触发指令（${meta.storyDirectives?.length ?? 0}）。`,
        fullText: simulateData
          ? simulateData.directoryText || JSON.stringify(simulateData.effectiveState, null, 2)
          : JSON.stringify(wpDetail.initialState, null, 2).slice(0, 1800),
        jump: { section: 'world', worldPackId: meta.id, worldTab: 'mechanics', mechanicsSub: 'directives' },
      });

      return blocks;
    }

    // 后台场记视角：真实对应 Pass 3（options 槽 + 场记抽取规则 + 选项维度 + critic 终审精修槽 + 净化后正文 + 动态状态/自定义模块）
    if (perspective === 'chronicler') {
      const bg = worldCtx?.backgroundRules;
      const effectiveDims = ['积极破局', '情感互动', '暗中探查', '借势应对', '稳健蓄力'];
      const headerLine = bg?.headerFormatHint ? `【场景状态栏格式约束】\n${bg.headerFormatHint}` : '';
      const chroniclerRuleLine = bg?.chroniclerExtraRules
        ? `【场记补充抽取规则】\n${bg.chroniclerExtraRules}`
        : '（未配置额外抽取规则，按引擎内置规范抽取记忆与事件）';
      const guardrailLine = bg
        ? `【正文事后质检护栏】${bg.guardrailEnabled ? `已开启（${bg.guardrailRulesCount} 条自定义规则）` : '已关闭'}`
        : '';
      const dimsLine = `【行动选项维度（nextOptions · 引擎默认）】\n${effectiveDims.join(' / ')}`;
      const bgText = [dimsLine, chroniclerRuleLine, headerLine, guardrailLine].filter(Boolean).join('\n\n');

      blocks.push({
        id: 'chronicler-l0-background-rules',
        layer: 'L0_cold',
        title: `场记抽取规则、选项维度（${effectiveDims.length} 项）与质检开关`,
        sourceLabel: '作品玩法 · 后台规则与事后质检护栏（Pass 3 实际注入）',
        status: 'configured',
        estTokens: estimateCharsTokens(bgText),
        summary: summarizeLines(bgText),
        fullText: bgText,
        jump: { section: 'world', worldPackId: meta.id, worldTab: 'mechanics', mechanicsSub: 'rules' },
      });

      const optionsPreview = previewData.agents.options;
      const optionsMod = findModuleBySlot('options');
      const optionsText = optionsPreview.beforeHistoryText.trim();
      blocks.push({
        id: 'chronicler-l0-options-preset',
        layer: 'L0_cold',
        title: '行动选项生成风格（options 槽 → <options_guidance>）',
        sourceLabel: `预设 · ${currentPreset?.name || selectedPresetId}`,
        status: optionsText ? 'configured' : 'runtime',
        estTokens: optionsPreview.beforeHistoryEstTokens,
        summary: summarizeLines(optionsText),
        fullText: optionsText || '（options 槽位未启用自定义模块，使用引擎默认选项策划指引）',
        jump: {
          section: 'presets',
          presetId: selectedPresetId,
          moduleId: optionsMod?.id,
        },
      });

      const criticPreview = previewData.agents.critic;
      const criticMod = findModuleBySlot('critic');
      const criticCombined = criticPreview.beforeHistoryText.trim()
        ? `【成文校对预设（critic 槽）】\n${criticPreview.beforeHistoryText.trim()}`
        : '';
      blocks.push({
        id: 'chronicler-l0-critic-repair',
        layer: 'L0_cold',
        title: '护栏外科精修标准（critic 槽 · 仅触发精修时调用）',
        sourceLabel: `预设 + 常驻规则词条（常规场记不注入，仅 repairProseWithCritic 使用）`,
        status: criticCombined ? 'configured' : 'runtime',
        estTokens: estimateCharsTokens(criticCombined),
        summary: criticCombined
          ? summarizeLines(criticCombined)
          : '仅在质检护栏命中瑕疵并点击精修时启用（红线参考自动读取 always 规则词条）。',
        fullText: criticCombined || '（critic 槽未额外填写，精修时沿用常驻规则词条红线与默认纠偏规范）',
        jump: {
          section: 'presets',
          presetId: selectedPresetId,
          moduleId: criticMod?.id,
        },
      });

      const promptRulesCount = mergedTextRulesStats.effectiveRules.filter(
        (r) => r.enabled && r.scope === 'for_prompt',
      ).length;
      blocks.push({
        id: 'chronicler-l1-clean-prose',
        layer: 'L1_window',
        title: '本轮待结算正文（经发给 AI 前规则净化）',
        sourceLabel: `刚落盘正文 + 合并正则（${promptRulesCount} 条作用于发给 AI 前）`,
        status: 'configured',
        estTokens: 0,
        summary: `Pass 3 先按 ${promptRulesCount} 条「发给 AI 前」规则净化本轮成文，再提取记忆卡片、状态事件与 5 条行动建议。`,
        fullText:
          mergedTextRulesStats.effectiveRules
            .filter((r) => r.enabled && r.scope === 'for_prompt')
            .map((r) => `• [${r.name}] /${r.pattern}/${r.flags || ''} → "${r.replacement || ''}"`)
            .join('\n') || '（当前生效正则中未开启作用于 for_prompt 的替换条目）',
        jump: {
          section: 'rules',
          tier: 'all',
          presetId: selectedPresetId,
          worldPackId: meta.id,
        },
      });

      if (simulateData) {
        const simActiveDirectives = simulateData.storyDirectives.filter((d) => d.status === 'active');
        blocks.push({
          id: 'chronicler-l2-simulate-state',
          layer: 'L2_hot',
          title: `场记实时状态、活跃模块与待核销指令（${simulateData.location} · 阶段 ${simulateData.phaseName}）`,
          sourceLabel: `条件试演快照（来源：${simulateData.source === 'save_live' ? '存档快照' : '作品开局'}）`,
          status: 'active',
          estTokens: simulateData.estTokens,
          summary: `自定义模块 ${meta.customModules?.length ?? 0} 个 · 激活指令 ${simActiveDirectives.length}/${simulateData.storyDirectives.length} 条 · 已结算第 ${simulateData.elapsedDays} 天。`,
          fullText: simulateData.directoryText || JSON.stringify(simulateData.effectiveState, null, 2),
          jump: { section: 'world', worldPackId: meta.id, worldTab: 'mechanics', mechanicsSub: 'modules' },
        });
      } else {
        blocks.push({
          id: 'chronicler-l2-runtime-state',
          layer: 'L2_hot',
          title: '指标定义、活跃自定义模块与待核销指令',
          sourceLabel: 'Pass 3 user 消息动态状态快照',
          status: 'runtime',
          estTokens: 0,
          summary: `运行期注入本轮前态快照、已启用自定义模块写规则（${meta.customModules?.length ?? 0} 个）与活跃指令（${meta.storyDirectives?.length ?? 0} 条）。`,
          fullText: `已启用能力：${Object.entries(caps).filter(([, v]) => v).map(([k]) => k).join('、') || '纯叙事基础'}\n切换到顶部「条件试演」可预览当前条件下的活跃模块与指令状态。`,
          jump: { section: 'world', worldPackId: meta.id, worldTab: 'mechanics', mechanicsSub: 'modules' },
        });
      }

      return blocks;
    }

    const agentKey: PresetPreviewAgent = perspective === 'director' ? 'director' : 'writer';
    const agentPreview = previewData.agents[agentKey];

    // 1. L0_cold: 系统顶层预设（system_top）
    const sysTopModule = findModuleBySlot('system_top');
    blocks.push({
      id: `${perspective}-l0-system-top`,
      layer: 'L0_cold',
      title: perspective === 'director' ? '同步给导演的顶层预设（system_top · 仅勾选同步）' : '系统顶层指令（system_top）',
      sourceLabel: `预设 · ${currentPreset?.name || selectedPresetId}`,
      status: agentPreview.systemTopText.trim() ? 'configured' : 'runtime',
      estTokens: agentPreview.systemTopEstTokens,
      summary: summarizeLines(agentPreview.systemTopText),
      fullText: agentPreview.systemTopText || '（本视角在 system_top 槽位未编排启用模块）',
      jump: {
        section: 'presets',
        presetId: selectedPresetId,
        moduleId: sysTopModule?.id,
      },
    });

    // 2. L0_cold: 作品规则 / 导演后台约束
    if (perspective === 'writer') {
      blocks.push({
        id: 'writer-l0-world-rules',
        layer: 'L0_cold',
        title: '作品正文写作约定（定场格式等）',
        sourceLabel: '作品档案 · 正文写作约定',
        status: worldCtx?.writerRulesText.trim() ? 'configured' : 'runtime',
        estTokens: worldCtx?.writerRulesEstTokens || 0,
        summary: summarizeLines(worldCtx?.writerRulesText || ''),
        fullText: worldCtx?.writerRulesText || '（当前作品未配置额外正文定场格式约定）',
        jump: { section: 'world', worldPackId: meta.id, worldTab: 'config', configExpand: 'writing' },
      });
    } else {
      const text = worldCtx?.writerRulesText?.trim()
        ? `【导演/主笔写作规则与定场约定】\n${worldCtx.writerRulesText.trim()}`
        : '';
      blocks.push({
        id: 'director-l0-background-rules',
        layer: 'L0_cold',
        title: '导演专属规则与常驻设定红线',
        sourceLabel: '作品常驻词条 <constant_lore> + 正文写作约定',
        status: text ? 'configured' : 'runtime',
        estTokens: estimateCharsTokens(text),
        summary: summarizeLines(text),
        fullText: text || '（世界公理、角色底线与防机械顺从默认指令统一以常驻词条 <constant_lore> 为准）',
        jump: { section: 'world', worldPackId: meta.id, worldTab: 'config', configExpand: 'writing' },
      });
    }

    // 2.5 L0_cold: 当前主角档案（<protagonist_persona>）
    blocks.push({
      id: `${perspective}-l0-protagonist-persona`,
      layer: 'L0_cold',
      title: '当前主角档案（<protagonist_persona>）',
      sourceLabel: '作品默认主角档案（静态预览）',
      status: worldCtx?.protagonistPersonaText ? 'configured' : 'runtime',
      estTokens: worldCtx?.protagonistPersonaEstTokens || 0,
      summary: summarizeLines(worldCtx?.protagonistPersonaText || ''),
      fullText: worldCtx?.protagonistPersonaText || '（未配置主角档案）',
      jump: { section: 'world', worldPackId: meta.id, worldTab: 'opening' },
    });

    // 3. L0_cold: 常驻设定词条
    const constantEntities = worldCtx?.constantEntities || [];
    blocks.push({
      id: `${perspective}-l0-constant-lore`,
      layer: 'L0_cold',
      title: `常驻世界书词条（${constantEntities.length} 条）`,
      sourceLabel: '作品设定词条 · always/constant',
      status: constantEntities.length > 0 ? 'active' : 'runtime',
      estTokens: worldCtx?.constantLoreEstTokens || 0,
      summary:
        constantEntities.length > 0
          ? constantEntities.slice(0, 5).map((e) => e.comment).join('、')
          : '当前无常驻设定词条（全部为条件或语义触发）。',
      fullText: worldCtx?.constantLoreText || '（无常驻设定词条）',
      jump: {
        section: 'world',
        worldPackId: meta.id,
        worldTab: 'entities',
        entityId: constantEntities[0]?.id,
      },
    });

    // 4. L0_cold: 预设 before_history（导演视角含 director 专属槽；主笔视角同源合并已注入的叙事形态）
    const directorModule = perspective === 'director' ? findModuleBySlot('director') : undefined;
    const beforeModule = directorModule || findModuleBySlot('before_history');
    const cadenceModule =
      perspective === 'writer' && previewData.cadencePromptInjected && previewData.cadencePromptText
        ? `<module name="叙事形态">\n${previewData.cadencePromptText}\n</module>`
        : '';
    const beforeHistoryText =
      perspective === 'writer' && cadenceModule
        ? [agentPreview.beforeHistoryText, cadenceModule].filter(Boolean).join('\n')
        : agentPreview.beforeHistoryText;
    const beforeHistoryTokens =
      perspective === 'writer' && cadenceModule
        ? estimateCharsTokens(beforeHistoryText)
        : agentPreview.beforeHistoryEstTokens;
    if (beforeHistoryText.trim() || beforeModule) {
      blocks.push({
        id: `${perspective}-l0-before-history`,
        layer: 'L0_cold',
        title:
          perspective === 'director'
            ? '导演前导与专属分镜指令（before_history + director 槽）'
            : '历史前导模块（before_history）',
        sourceLabel: `预设 · ${currentPreset?.name || selectedPresetId}`,
        status: beforeHistoryText.trim() ? 'configured' : 'runtime',
        estTokens: beforeHistoryTokens,
        summary: summarizeLines(beforeHistoryText),
        fullText: beforeHistoryText || '（空）',
        jump: {
          section: 'presets',
          presetId: selectedPresetId,
          moduleId: beforeModule?.id,
        },
      });
    }

    // 5. L0_l2_volumes: 远期卷宗
    blocks.push({
      id: `${perspective}-l0-volumes`,
      layer: 'L0_l2_volumes',
      title: '远期卷宗压缩记忆（L0_l2_volumes）',
      sourceLabel: '运行时自动压缩 + 稳定前缀缓存',
      status: 'runtime',
      estTokens: 0,
      summary: '长对话进入后期后由后台场记按卷归档，保持稳定只增不改以复用 Prompt Cache。',
      fullText: '静态编排阶段无固定文本；可在「真实回合」下核验每回合实际命中的卷宗数与缓存命中率。',
    });

    // 6. L1_window: 近期对话窗口 + 历史文本过滤
    const promptRulesCount = mergedTextRulesStats.effectiveRules.filter(
      (r) => r.enabled && r.scope === 'for_prompt',
    ).length;
    blocks.push({
      id: `${perspective}-l1-window`,
      layer: 'L1_window',
      title: '近期对话滑窗 + 发给 AI 前过滤规则',
      sourceLabel: `L1 滑窗 + 合并正则（${promptRulesCount} 条作用于发给 AI 前）`,
      status: 'configured',
      estTokens: 0,
      summary: `保留近期完整回合正文，送入模型前会依次执行 ${promptRulesCount} 条有效「发给 AI 前」文本替换规则。`,
      fullText:
        mergedTextRulesStats.effectiveRules
          .filter((r) => r.enabled && r.scope === 'for_prompt')
          .map((r) => `• [${r.name}] /${r.pattern}/${r.flags || ''} → "${r.replacement || ''}"`)
          .join('\n') || '（当前生效正则中未开启作用于 for_prompt 的替换条目）',
      jump: {
        section: 'rules',
        tier: 'all',
        presetId: selectedPresetId,
        worldPackId: meta.id,
      },
    });

    // 7. L2_hot: 预设 after_history
    const afterModule = findModuleBySlot('after_history');
    if (agentPreview.afterHistoryText.trim() || afterModule) {
      blocks.push({
        id: `${perspective}-l2-after-history`,
        layer: 'L2_hot',
        title: '近端上下文锚点（after_history）',
        sourceLabel: `预设 · ${currentPreset?.name || selectedPresetId}`,
        status: 'configured',
        estTokens: agentPreview.afterHistoryEstTokens,
        summary: summarizeLines(agentPreview.afterHistoryText),
        fullText: agentPreview.afterHistoryText || '（空）',
        jump: {
          section: 'presets',
          presetId: selectedPresetId,
          moduleId: afterModule?.id,
        },
      });
    }

    // 8. L2_hot: 条件试演或实时热状态与动态目录
    if (simulateData) {
      const simActiveDirectives = simulateData.storyDirectives.filter((d) => d.status === 'active');
      const simBlockedEntities = [
        ...simulateData.entities.alwaysAndAuto,
        ...simulateData.entities.semantic,
      ].filter((e) => e.status === 'blocked_by_gate');
      blocks.push({
        id: `${perspective}-l2-simulate-directory`,
        layer: 'L2_hot',
        title: `条件试演目录与热状态（${simulateData.location} · 阶段 ${simulateData.phaseName}）`,
        sourceLabel: `试演结果（来源：${simulateData.source === 'save_live' ? '存档快照' : '作品开局'}）`,
        status: 'active',
        estTokens: simulateData.estTokens,
        summary: `当前大区「${simulateData.currentRegion || '默认'}」· 第 ${simulateData.elapsedDays} 天 · 激活剧情指令 ${simActiveDirectives.length}/${simulateData.storyDirectives.length} · 门槛拦截词条 ${simBlockedEntities.length}`,
        fullText: simulateData.directoryText || '（当前条件下目录为空）',
        reason:
          simBlockedEntities.length > 0
            ? `被地理或阶段门槛拦截词条：${simBlockedEntities.slice(0, 4).map((e) => `${e.comment}${e.reason ? `(${e.reason})` : ''}`).join('、')}`
            : undefined,
        jump: { section: 'world', worldPackId: meta.id, worldTab: 'mechanics', mechanicsSub: 'directives' },
      });
    } else {
      blocks.push({
        id: `${perspective}-l2-runtime-hot`,
        layer: 'L2_hot',
        title: '动态状态、条件设定召回与触发式剧情指令',
        sourceLabel: 'Pass 0 混合检索 + 条件引擎',
        status: 'runtime',
        estTokens: 0,
        summary: `作品配置了 ${meta.storyDirectives?.length ?? 0} 条剧情指令与 ${meta.customModules?.length ?? 0} 个自定义模块；切换至「条件试演」可立即验证命中情况。`,
        fullText: `已启用能力：${Object.entries(caps).filter(([, v]) => v).map(([k]) => k).join('、') || '纯叙事基础'}\n切换到顶部「条件试演」模式即可模拟指定阶段/大区/天数下的真实召回过滤与指令激活结果。`,
        jump: { section: 'world', worldPackId: meta.id, worldTab: 'mechanics', mechanicsSub: 'directives' },
      });
    }

    // 9. L2_hot: 预设 post_action（篇幅/叙事形态收尾约束）
    const postModule = findModuleBySlot('post_action');
    blocks.push({
      id: `${perspective}-l2-post-action`,
      layer: 'L2_hot',
      title: `玩家行动后强约束（post_action · ${agentPreview.targetMinChars}${agentPreview.targetMaxChars ? `–${agentPreview.targetMaxChars}` : '+'} 字）`,
      sourceLabel: `预设 · ${currentPreset?.name || selectedPresetId}`,
      status: 'configured',
      estTokens: agentPreview.postActionEstTokens,
      summary: summarizeLines(agentPreview.postActionText),
      fullText: agentPreview.postActionText || '（未在 post_action 槽位编排内容）',
      jump: {
        section: 'presets',
        presetId: selectedPresetId,
        moduleId: postModule?.id,
      },
    });

    return blocks;
  }, [
    currentPreset,
    mergedTextRulesStats.effectiveRules,
    perspective,
    previewData,
    selectedPresetId,
    simulateData,
    wpDetail,
  ]);

  const totalStaticTokens = useMemo(
    () => pipelineBlocks.reduce((acc, item) => acc + item.estTokens, 0),
    [pipelineBlocks],
  );

  const toggleBlock = (id: string) => {
    setExpandedBlocks((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <main className="df-canvas flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="context-overview-workspace">
      {/* 顶栏 */}
      <div
        className="df-glass flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2 sm:px-6"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {headerLeading}
          <Layers className="hidden h-4 w-4 shrink-0 sm:inline-block" style={{ color: 'var(--accent-primary)' }} />
          <span className="hidden truncate text-sm font-bold sm:inline" style={{ color: 'var(--text-main)' }}>
            上下文总览
          </span>
          {!isMobile && (
            <span className="hidden truncate text-[11px] md:inline" style={{ color: 'var(--text-muted)' }}>
              1.5 层管线组装预览与来源追溯
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {mode !== 'turn' && (
            <button
              type="button"
              onClick={() => void loadStaticAndSimulate()}
              disabled={loading}
              className="df-btn h-8 px-2.5 text-xs"
              title="刷新编排预览"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {!isMobile && <span>刷新</span>}
            </button>
          )}
          {headerTrailing}
        </div>
      </div>

      {/* 顶部控制条：作品 × 预设 × 视角 × 模式 */}
      <div
        className="shrink-0 space-y-2.5 border-b px-4 py-3 sm:px-6"
        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}
      >
        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12 lg:items-center">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:col-span-5">
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>当前预览作品</span>
              <DfSelect
                value={selectedWpId}
                onChange={handleSelectWorldPack}
                size="sm"
                className="w-full"
                options={worldpacks.map((w) => ({
                  value: w.id,
                  label: w.title,
                  description: w.defaultPresetId ? '已绑定默认预设' : undefined,
                }))}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                配套预设（共享 + 本作专属）
              </span>
              <DfSelect
                value={selectedPresetId}
                onChange={handleSelectPreset}
                size="sm"
                className="w-full"
                options={scopedPresets.map((p) => ({
                  value: p.id,
                  label: p.ownerWorldPackId ? `${p.name}（作品专属）` : p.name,
                }))}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 lg:col-span-7 lg:justify-end">
            {/* 查看视角 */}
            <div
              className="flex flex-wrap items-center gap-1 rounded-xl border p-1"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}
            >
              {PERSPECTIVE_TABS.map((item) => {
                const active = perspective === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`context-perspective-${item.id}`}
                    onClick={() => setPerspective(item.id)}
                    title={item.desc}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors"
                    style={{
                      background: active ? 'var(--accent-primary-soft)' : 'transparent',
                      color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {/* 三态观测模式 */}
            <div
              className="flex items-center gap-1 rounded-xl border p-1"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}
            >
              {MODE_TABS.map((item) => {
                const active = mode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`context-mode-${item.id}`}
                    onClick={() => setMode(item.id)}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors"
                    style={{
                      background: active ? 'var(--accent-secondary-soft)' : 'transparent',
                      color: active ? 'var(--accent-secondary)' : 'var(--text-muted)',
                    }}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 条件试演覆写条 */}
        {mode === 'simulate' && (
          <div
            className="flex flex-wrap items-end gap-2 rounded-xl border p-2.5 text-xs"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}
          >
            <span className="flex items-center gap-1 text-[11px] font-semibold" style={{ color: 'var(--accent-secondary)' }}>
              <FlaskConical className="h-3.5 w-3.5" />
              条件覆写：
            </span>
            <label className="flex min-w-[140px] flex-1 flex-col gap-0.5">
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>参照存档（可选）</span>
              <DfSelect
                value={simBaseSaveId}
                onChange={setSimBaseSaveId}
                size="xs"
                options={[
                  { value: '', label: '使用作品开局初始态' },
                  ...currentWorldSaves.map((s) => ({ value: s.id, label: s.title })),
                ]}
              />
            </label>
            <label className="flex w-28 flex-col gap-0.5">
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>大区覆盖</span>
              <input
                type="text"
                value={simRegion}
                onChange={(e) => setSimRegion(e.target.value)}
                placeholder="默认大区"
                className="df-input h-7 px-2 text-xs"
              />
            </label>
            <label className="flex w-20 flex-col gap-0.5">
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>阶段值</span>
              <input
                type="number"
                value={simPhase}
                onChange={(e) => setSimPhase(e.target.value)}
                placeholder="默认"
                className="df-input h-7 px-2 text-xs"
              />
            </label>
            <label className="flex w-20 flex-col gap-0.5">
              <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>经过天数</span>
              <input
                type="number"
                value={simDays}
                onChange={(e) => setSimDays(e.target.value)}
                placeholder="默认"
                className="df-input h-7 px-2 text-xs"
              />
            </label>
            <button
              type="button"
              onClick={() => void loadStaticAndSimulate()}
              className="df-btn-primary h-7 px-3 text-[11px]"
            >
              重新试演
            </button>
          </div>
        )}

        {/* 真实回合选择条 */}
        {mode === 'turn' && (
          <div
            className="flex flex-wrap items-center gap-2 rounded-xl border p-2.5 text-xs"
            style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}
          >
            <span className="flex items-center gap-1 text-[11px] font-semibold" style={{ color: 'var(--accent-primary)' }}>
              <Eye className="h-3.5 w-3.5" />
              实机回合取证：
            </span>
            <div className="min-w-[180px] flex-1">
              <DfSelect
                value={selectedSaveId}
                onChange={(nextSaveId) => {
                  if (nextSaveId === selectedSaveId) return;
                  resetTurnInspectForSaveSwitch();
                  setSelectedSaveId(nextSaveId);
                }}
                size="xs"
                options={
                  turnSaveOptions.length > 0
                    ? turnSaveOptions.map((s) => ({
                        value: s.id,
                        label: s.title,
                        description: worldpacks.find((w) => w.id === s.worldPackId)?.title || s.worldPackId,
                      }))
                    : [{ value: '', label: '暂无可用存档' }]
                }
              />
            </div>
            <div className="min-w-[180px] flex-1">
              <DfSelect
                value={selectedTurnId}
                onChange={setSelectedTurnId}
                size="xs"
                options={
                  turnsState.turns.length > 0
                    ? turnsState.turns.map((t) => ({
                        value: t.turnId,
                        label: `第 ${t.turnIndex} 回 · ${t.userInputPreview || '（无行动文本）'}`,
                        description: t.hasFullSnapshot ? '含完整透视快照' : '历史基础回合',
                      }))
                    : [{ value: '', label: '当前存档暂无可检视回合' }]
                }
              />
            </div>
            {saves.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAllTurnSaves((v) => !v)}
                className="df-btn h-7 px-2.5 text-[11px]"
              >
                {showAllTurnSaves ? '仅看当前作品存档' : '查看全部存档'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* 主体展示区 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        {errorMsg && (
          <div
            className="mb-4 rounded-xl border px-3.5 py-2.5 text-xs"
            style={{
              borderColor: 'var(--accent-danger)',
              background: 'var(--accent-danger-soft)',
              color: 'var(--accent-danger)',
            }}
          >
            读取上下文管线失败：{errorMsg}
          </div>
        )}

        {mode === 'turn' ? (
          turnSnapshot ? (
            (() => {
              const snapshotWorldPackId = selectedTurnSave?.worldPackId || selectedWpId;
              const snapshotWorldTitle =
                worldpacks.find((w) => w.id === snapshotWorldPackId)?.title || snapshotWorldPackId;
              const snapshotPresetId =
                turnSnapshot.presetId || selectedTurnSave?.presetId || selectedPresetId;
              const snapshotPresetName =
                turnSnapshot.presetName ||
                presets.find((p) => p.id === snapshotPresetId)?.name ||
                snapshotPresetId;
              const directorTrace = turnSnapshot.trace?.find((s) => s.id === 'p1.director');

              return (
                <div className="mx-auto flex max-w-5xl flex-col gap-3">
                  <div className="df-card flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span
                        className="df-pill h-5 shrink-0 px-2 text-[10.5px] font-semibold"
                        style={
                          perspective === 'writer'
                            ? { background: 'var(--accent-secondary-soft)', color: 'var(--accent-secondary)' }
                            : perspective === 'director' && turnSnapshot.directorMode === 'deep'
                              ? { background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }
                              : { background: 'var(--bg-elevated)', color: 'var(--text-secondary)' }
                        }
                      >
                        {perspective === 'writer'
                          ? '主笔实发'
                          : perspective === 'director'
                            ? turnSnapshot.directorMode === 'deep'
                              ? '深谋已运行 · 未记录独立提示'
                              : '本轮未运行（极速模式）'
                            : perspective === 'chronicler'
                              ? turnSnapshot.timings?.pass3Ms !== undefined
                                ? '后台结算 · 未记录独立提示'
                                : '未记录'
                              : '独立会话 · 未记录'}
                      </span>
                      <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                        存档「{selectedTurnSave?.title || selectedSaveId}」 · 作品《{snapshotWorldTitle}》 · 预设「{snapshotPresetName}」
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onStudioJump({
                            section: 'presets',
                            presetId: snapshotPresetId,
                          })
                        }
                        className="df-btn h-7 px-2.5 text-[11px]"
                      >
                        <span>编辑预设</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onStudioJump({
                            section: 'world',
                            worldPackId: snapshotWorldPackId,
                            worldTab: 'mechanics',
                            mechanicsSub: 'rules',
                          })
                        }
                        className="df-btn h-7 px-2.5 text-[11px]"
                      >
                        <span>作品后台规则</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onStudioJump({
                            section: 'rules',
                            tier: 'all',
                            presetId: snapshotPresetId,
                            worldPackId: snapshotWorldPackId,
                          })
                        }
                        className="df-btn h-7 px-2.5 text-[11px]"
                      >
                        <span>查看正则</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {perspective === 'writer' ? (
                    <div className="df-card overflow-hidden">
                      <TurnInspectContent
                        snapshot={turnSnapshot}
                        initialTab="prompt"
                        cacheDiff={turnCacheDiff}
                        writerContextWindowTokens={turnWriterContextWindowTokens}
                      />
                    </div>
                  ) : (
                    <div
                      className="df-card space-y-3 p-5 text-xs"
                      data-testid={`context-turn-perspective-notice-${perspective}`}
                    >
                      <div className="flex items-start gap-2.5">
                        <Info className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                        <div className="space-y-1.5">
                          <div className="font-semibold" style={{ color: 'var(--text-main)' }}>
                            {perspective === 'director' &&
                              (turnSnapshot.directorMode === 'deep'
                                ? '深谋导演：本轮已运行，但回合快照仅保存主笔实发提示词（未单独记录导演提示文本）'
                                : '深谋导演：本轮为极速直通模式，未运行独立导演模型调用')}
                            {perspective === 'chronicler' &&
                              '后台场记：回合快照仅保存主笔实发提示词，未单独保存 Pass 3 场记提示原文'}
                            {perspective === 'copilot' &&
                              '灵感助手：为独立对话会话，不绑定主线回合快照'}
                          </div>
                          <p className="leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                            {perspective === 'director' &&
                              (turnSnapshot.directorMode === 'deep'
                                ? `Pass 1 耗时 ${turnSnapshot.timings.pass1Ms}ms${directorTrace?.summary ? `（${directorTrace.summary}）` : ''}。如需检查导演实际收到的前置规则与模块拼装，可切换至「静态预览 / 条件试演」。`
                                : '本轮 Pass 1 使用零成本极速分镜直通（0ms），仅记录主笔实发提示。如需检查开启深谋模式时的提示词结构，可查看「静态预览」。')}
                            {perspective === 'chronicler' &&
                              `${
                                turnSnapshot.timings.pass3Ms !== undefined
                                  ? `本轮 Pass 3 场记结算总耗时 ${(turnSnapshot.timings.pass3Ms / 1000).toFixed(2)}s。`
                                  : '当前回合尚未记录 Pass 3 完成耗时（可能仍在后台结算或旧快照未记录）。'
                              }如需检查 Pass 3 的选项维度、场记抽取规则与质检槽位，可切至「静态预览 / 条件试演」；本轮主笔实发片段请切回「正文主笔」视角查看。`}
                            {perspective === 'copilot' &&
                              '灵感助手（Copilot）按用户在侧栏发起的问题独立组装上下文，不会随主线回合快照落盘。如需预览灵感助手读取的常驻设定与实时状态，请切至「静态预览 / 条件试演」。'}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setPerspective('writer')}
                              className="df-btn-primary h-7 px-3 text-[11px]"
                            >
                              查看本回「正文主笔」实发快照
                            </button>
                            <button
                              type="button"
                              onClick={() => setMode('static')}
                              className="df-btn h-7 px-3 text-[11px]"
                            >
                              切到当前视角「静态预览」
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <div
              className="mx-auto flex max-w-2xl flex-col items-center justify-center gap-2 rounded-2xl border p-8 text-center text-xs"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              <Database className="h-6 w-6 opacity-70" />
              <p>
                {loading
                  ? '正在载入回合透视快照…'
                  : currentWorldSaves.length === 0 && !showAllTurnSaves
                    ? '当前作品暂无关联存档。可先在游玩模式开启新对话，或点上方「查看全部存档」查看其他作品的实机快照。'
                    : '当前存档暂无已保存的真实对话回合快照。可先在游玩模式运行一轮对话，或切换「静态预览 / 条件试演」检查配置结构。'}
              </p>
            </div>
          )
        ) : (
          <div className="mx-auto max-w-5xl space-y-4">
            {/* 汇总摘要卡片 */}
            <div className="df-card flex flex-wrap items-center justify-between gap-3 p-3.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--accent-primary)' }}>
                  <Cpu className="h-3.5 w-3.5" />
                  {PERSPECTIVE_TABS.find((p) => p.id === perspective)?.label}视图
                </span>
                <span style={{ color: 'var(--text-muted)' }}>·</span>
                <span style={{ color: 'var(--text-secondary)' }}>
                  可见配置估算 <strong className="font-mono">~{totalStaticTokens}</strong> tok
                </span>
                {previewData && (
                  <>
                    <span style={{ color: 'var(--text-muted)' }}>·</span>
                    <span style={{ color: 'var(--text-secondary)' }}>
                      篇幅约束 {previewData.lengthVars.targetMinChars}
                      {previewData.lengthVars.targetMaxChars ? `–${previewData.lengthVars.targetMaxChars}` : '+'} 字
                    </span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onStudioJump({
                      section: 'rules',
                      tier: 'all',
                      presetId: selectedPresetId,
                      worldPackId: selectedWpId,
                    })
                  }
                  className="df-btn h-7 px-2.5 text-[11px]"
                >
                  <FileCode2 className="h-3 w-3" />
                  <span>生效正则 {mergedTextRulesStats.effectiveEnabledCount} 条</span>
                  <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            </div>

            {/* 1.5 层纵向管线卡片 */}
            <div className="space-y-2.5">
              {pipelineBlocks.map((block) => {
                const layerInfo = LAYER_META[block.layer];
                const badgeInfo = buildStatusBadge(block.status);
                const expanded = Boolean(expandedBlocks[block.id]);
                return (
                  <div
                    key={block.id}
                    className="df-card overflow-hidden transition-colors"
                    style={{ borderColor: expanded ? 'var(--border-strong)' : 'var(--border-subtle)' }}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2 p-3.5">
                      <button
                        type="button"
                        onClick={() => toggleBlock(block.id)}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left"
                      >
                        {expanded ? (
                          <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
                        ) : (
                          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                              style={{ background: layerInfo.bg, color: layerInfo.color }}
                            >
                              {layerInfo.badge}
                            </span>
                            <span className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                              {block.title}
                            </span>
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px]"
                              style={{ background: badgeInfo.bg, color: badgeInfo.color }}
                            >
                              {badgeInfo.label}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            <span>来源：{block.sourceLabel}</span>
                            <span>·</span>
                            <span className="font-mono">
                              {block.estTokens > 0 ? `~${block.estTokens} tok` : '动态计量'}
                            </span>
                          </div>
                          {!expanded && (
                            <p className="line-clamp-2 text-[11.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                              {block.summary}
                            </p>
                          )}
                          {block.reason && (
                            <p className="text-[11px]" style={{ color: 'var(--accent-danger)' }}>
                              {block.reason}
                            </p>
                          )}
                        </div>
                      </button>

                      {block.jump && (
                        <button
                          type="button"
                          onClick={() => onStudioJump(block.jump!)}
                          className="df-btn h-7 shrink-0 px-2.5 text-[11px]"
                        >
                          <span>前往源头编辑</span>
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    {expanded && (
                      <div
                        className="border-t px-4 py-3 text-xs"
                        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}
                      >
                        <pre
                          className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {block.fullText}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* 条件试演命中明细面板 */}
            {mode === 'simulate' && simulateData && (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <section className="df-card space-y-2.5 p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--accent-primary)' }}>
                      <Compass className="h-4 w-4" />
                      设定词条门禁判定（{simulateData.entities.alwaysAndAuto.length + simulateData.entities.semantic.length}）
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onStudioJump({ section: 'world', worldPackId: selectedWpId, worldTab: 'entities' })
                      }
                      className="df-btn h-6 px-2 text-[10.5px]"
                    >
                      词条库 <ArrowUpRight className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                    {[...simulateData.entities.alwaysAndAuto, ...simulateData.entities.semantic].map((item) => {
                      const blocked = item.status === 'blocked_by_gate';
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5"
                          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {blocked ? (
                                <XCircle className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-danger)' }} />
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
                              )}
                              <span className="truncate font-medium" style={{ color: 'var(--text-main)' }}>
                                {item.comment}
                              </span>
                            </div>
                            {item.reason && (
                              <p className="mt-0.5 truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                                {item.reason}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onStudioJump({
                                section: 'world',
                                worldPackId: selectedWpId,
                                worldTab: 'entities',
                                entityId: item.id,
                              })
                            }
                            className="df-btn h-6 shrink-0 px-2 text-[10px]"
                          >
                            定位
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>

                <section className="df-card space-y-2.5 p-4 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                      <Sparkles className="h-4 w-4" />
                      剧情指令与自定义模块判定
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onStudioJump({
                          section: 'world',
                          worldPackId: selectedWpId,
                          worldTab: 'mechanics',
                          mechanicsSub: 'directives',
                        })
                      }
                      className="df-btn h-6 px-2 text-[10.5px]"
                    >
                      触发器 <ArrowUpRight className="h-3 w-3" />
                    </button>
                  </div>
                  <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
                    {simulateData.storyDirectives.map((dir) => {
                      const active = dir.status === 'active';
                      return (
                        <div
                          key={dir.id}
                          className="rounded-lg border px-2.5 py-1.5"
                          style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium" style={{ color: 'var(--text-main)' }}>
                              {dir.title}
                            </span>
                            <span
                              className="shrink-0 rounded px-1.5 py-0.5 text-[10px]"
                              style={{
                                background: active ? 'var(--accent-secondary-soft)' : 'var(--bg-elevated)',
                                color: active ? 'var(--accent-secondary)' : 'var(--text-muted)',
                              }}
                            >
                              {dir.status === 'active'
                                ? '本轮激活'
                                : dir.status === 'fired_once'
                                  ? '已触发一次'
                                  : dir.status === 'resolved'
                                    ? '已完结'
                                    : dir.status === 'blocked_exclusive'
                                      ? '互斥锁定'
                                      : '条件未命中'}
                            </span>
                          </div>
                          {dir.failedChecks && dir.failedChecks.length > 0 && (
                            <p className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              未命中原因：{dir.failedChecks.join('；')}
                            </p>
                          )}
                        </div>
                      );
                    })}
                    {simulateData.customModules.map((mod) => (
                      <div
                        key={mod.id}
                        className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5"
                        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-app)' }}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Sliders className="h-3 w-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
                          <span className="truncate" style={{ color: 'var(--text-main)' }}>
                            {mod.label}
                          </span>
                        </div>
                        <span className="shrink-0 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          {mod.active ? (mod.showInPrompt ? '活跃且入参' : '仅后台记录') : '未激活'}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}
          </div>
        )}
      </div>
    </main>
  );
};
