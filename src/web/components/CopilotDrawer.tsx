import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain,
  Check,
  ChevronDown,
  Copy,
  Edit3,
  Eye,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CopilotMessageRecord,
  CopilotPersona,
  CopilotTopicRecord,
  DomainEventPayload,
  PipelineNotice,
  StoryArcCompass,
} from '../../shared/types.js';
import { COPILOT_HISTORY_WINDOW, StoryArcCompassSchema } from '../../shared/types.js';
import {
  COPILOT_PERSONA_IDS,
  DEFAULT_COPILOT_PERSONAS,
  getCopilotPersonaProfile,
  isCopilotPersona,
} from '../../shared/copilot-personas.js';
import { formatTokens } from '../../shared/tokens.js';
import {
  api,
  editResendCopilotMessage,
  retryCopilotMessage,
  streamCopilotChat,
  type CopilotChatOptions,
  type CopilotSSEEvent,
} from '../api.js';
import { CopilotMarkdown, markdownToPlainText } from './CopilotMarkdown.js';
import { useEscapeKey } from './DialogModal.js';
import { ThinkingBlock } from './ThinkingBlock.js';
import type { CopilotUiPrefsPatch } from '../../shared/ui-state.js';
import { getUiStateCache, setUiStateCache } from '../uiState.js';

interface Props {
  saveId: string;
  timelineRevision: number;
  saveTitle?: string;
  protagonistName?: string;
  totalTurns: number;
  isCompactViewport?: boolean;
  isMobile?: boolean;
  enterToSend?: boolean;
  onClose: () => void;
  onNotice?: (notice: PipelineNotice) => void;
  onRevisionConflict?: () => void;
  onFillDirectorNote: (note: string) => void;
  onFillActionText: (text: string) => void;
  onApplyStateEvents?: (events: DomainEventPayload[]) => Promise<void>;
}

const STATUS_LABEL: Record<'waiting_aftermath' | 'building_context' | 'deep_probing' | 'thinking' | 'streaming', string> = {
  waiting_aftermath: '等待本回场记落库…',
  building_context: '正在检索旧案与装配只读上下文…',
  deep_probing: '正在多跳翻检旧卷与核对原稿…',
  thinking: '灵感助手正在深度推演…',
  streaming: '灵感助手正在撰写回复…',
};

interface CopilotActionDraft {
  title: string;
  text: string;
}

function parseArcDraft(raw: string): StoryArcCompass | null {
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const rec = value as Record<string, unknown>;
    const milestones = Array.isArray(rec.milestones)
      ? rec.milestones.map((item, index) => {
          if (!item || typeof item !== 'object') return null;
          const milestone = item as Record<string, unknown>;
          return {
            id: typeof milestone.id === 'string' && milestone.id.trim() ? milestone.id.trim() : `m${index + 1}`,
            text: milestone.text,
            done: milestone.done === true,
          };
        }).filter((item): item is { id: string; text: unknown; done: boolean } => Boolean(item))
      : [];
    const parsed = StoryArcCompassSchema.safeParse({
      ...rec,
      arcId: typeof rec.arcId === 'string' && rec.arcId.trim() ? rec.arcId.trim() : `arc_${Date.now().toString(36)}`,
      milestones,
    });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function extractDirectorNote(content: string): {
  body: string;
  note: string | null;
  arcDraft: StoryArcCompass | null;
  actionDrafts: CopilotActionDraft[];
} {
  const actionDrafts: CopilotActionDraft[] = [];
  const actionRe = /<copilot_action_draft\b[^>]*>([\s\S]*?)<\/copilot_action_draft>/gi;
  let actionMatch: RegExpExecArray | null;
  while ((actionMatch = actionRe.exec(content)) !== null) {
    const fullTag = actionMatch[0];
    const openEnd = fullTag.indexOf('>');
    const openTag = openEnd >= 0 ? fullTag.slice(0, openEnd + 1) : '';
    const titleMatch = openTag.match(/\btitle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const text = actionMatch[1].trim();
    if (!text) continue;
    actionDrafts.push({
      title: (titleMatch?.[1] ?? titleMatch?.[2] ?? '').trim() || `行动草案 ${actionDrafts.length + 1}`,
      text,
    });
  }
  const withoutActions = content
    .replace(/<copilot_action_draft\b[^>]*>[\s\S]*?<\/copilot_action_draft>/gi, '')
    .replace(/<copilot_action_draft\b[\s\S]*$/i, '')
    .trim();
  const arcRe = /<copilot_arc_draft>([\s\S]*?)<\/copilot_arc_draft>/i;
  const arcMatch = withoutActions.match(arcRe);
  const withoutArc = withoutActions.replace(arcRe, '').trim();
  const closedRe = /<copilot_director_note>([\s\S]*?)<\/copilot_director_note>/i;
  const m = withoutArc.match(closedRe);
  if (!m) {
    return {
      body: withoutArc,
      note: null,
      arcDraft: arcMatch ? parseArcDraft(arcMatch[1]) : null,
      actionDrafts,
    };
  }
  return {
    body: withoutArc.replace(closedRe, '').trim(),
    note: m[1].trim() || null,
    arcDraft: arcMatch ? parseArcDraft(arcMatch[1]) : null,
    actionDrafts,
  };
}

function stripStreamingNote(text: string): string {
  return text
    .replace(/<copilot_director_note>[\s\S]*?<\/copilot_director_note>/gi, '')
    .replace(/<copilot_arc_draft>[\s\S]*?<\/copilot_arc_draft>/gi, '')
    .replace(/<copilot_action_draft\b[^>]*>[\s\S]*?<\/copilot_action_draft>/gi, '')
    .replace(/<copilot_action_draft\b[\s\S]*$/i, '')
    .replace(/<copilot_arc_draft>[\s\S]*$/i, '')
    .replace(/<copilot_director_note>[\s\S]*$/i, '')
    .replace(/<\/?(?:c|co|cop|copi|copil|copilo|copilot)[^>\n]*$/i, '')
    .trimEnd();
}

function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
}

function formatCompactMetaBadge(msg: CopilotMessageRecord): string | null {
  const meta = msg.meta;
  if (!meta) return null;
  const parts: string[] = [];
  if (meta.usage) {
    const totalIn =
      meta.usage.inputTokens + meta.usage.cacheReadTokens + meta.usage.cacheCreateTokens;
    if (totalIn > 0 && meta.usage.cacheReadTokens > 0) {
      parts.push(`缓存 ${Math.round((meta.usage.cacheReadTokens / totalIn) * 100)}%`);
    }
  }
  if (meta.latencyMs !== undefined) {
    parts.push(`${(meta.latencyMs / 1000).toFixed(1)}s`);
  }
  if (parts.length === 0 && meta.context) {
    parts.push(`${meta.context.activatedEntities}档·${meta.context.recalledMemories}记`);
  }
  return parts.length > 0 ? parts.join(' · ') : '透视';
}

export const CopilotDrawer: React.FC<Props> = ({
  saveId,
  timelineRevision,
  saveTitle,
  protagonistName,
  totalTurns,
  isCompactViewport = false,
  isMobile = false,
  enterToSend = false,
  onClose,
  onNotice,
  onRevisionConflict,
  onFillDirectorNote,
  onFillActionText,
  onApplyStateEvents,
}) => {
  const initialCopilotPrefsRef = useRef(getUiStateCache()?.copilotPrefs);
  const initialPersona: CopilotPersona = isCopilotPersona(initialCopilotPrefsRef.current?.persona)
    ? initialCopilotPrefsRef.current.persona
    : 'companion';
  const [topics, setTopics] = useState<CopilotTopicRecord[]>([]);
  const [activeTopicId, setActiveTopicId] = useState<string | null>(null);
  const [messages, setMessages] = useState<CopilotMessageRecord[]>([]);
  const [loadingTopics, setLoadingTopics] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('');
  const [streamPhase, setStreamPhase] = useState<'waiting_aftermath' | 'building_context' | 'deep_probing' | 'thinking' | 'streaming'>('waiting_aftermath');
  const [streamThinking, setStreamThinking] = useState('');
  const [thinkingStartedAt, setThinkingStartedAt] = useState<number | null>(null);
  const [streamText, setStreamText] = useState('');
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [persona, setPersona] = useState<CopilotPersona>(initialPersona);
  const [customRolePrompts, setCustomRolePrompts] = useState<
    Partial<Record<CopilotPersona, string>>
  >(() => ({ ...(initialCopilotPrefsRef.current?.customRolePrompts || {}) }));
  const [rolePromptDraft, setRolePromptDraft] = useState<string>(() => {
    const custom = initialCopilotPrefsRef.current?.customRolePrompts?.[initialPersona];
    return custom?.trim() || DEFAULT_COPILOT_PERSONAS[initialPersona].defaultPrompt;
  });
  const [rolePromptOpen, setRolePromptOpen] = useState(false);
  const [savingRolePrompt, setSavingRolePrompt] = useState(false);
  const [unlockHiddenLore, setUnlockHiddenLore] = useState(false);
  const [deepPass0, setDeepPass0] = useState(true);
  const [wideMode, setWideMode] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [confirmEditId, setConfirmEditId] = useState<string | null>(null);
  const [deleteTopicConfirm, setDeleteTopicConfirm] = useState(false);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [topicPopoverOpen, setTopicPopoverOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [topicRenaming, setTopicRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [filledId, setFilledId] = useState<string | null>(null);
  const [filledActionKey, setFilledActionKey] = useState<string | null>(null);
  const [writtenArcId, setWrittenArcId] = useState<string | null>(null);
  const [writingArc, setWritingArc] = useState(false);
  const [expandedMetaId, setExpandedMetaId] = useState<string | null>(null);

  useEscapeKey(() => setTopicPopoverOpen(false), topicPopoverOpen);
  useEscapeKey(() => setSettingsOpen(false), settingsOpen);
  useEscapeKey(() => setRolePromptOpen(false), settingsOpen && rolePromptOpen);

  const abortRef = useRef<AbortController | null>(null);
  const saveIdRef = useRef(saveId);
  saveIdRef.current = saveId;
  const activeTopicIdRef = useRef<string | null>(activeTopicId);
  activeTopicIdRef.current = activeTopicId;
  const seqRef = useRef(0);
  const prefSeqRef = useRef(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const thinkingStartedAtRef = useRef<number | null>(null);
  const skipNextTopicLoadRef = useRef<string | null>(null);

  const activeTopic = useMemo(
    () => topics.find((t) => t.id === activeTopicId) || null,
    [topics, activeTopicId],
  );
  const personaRef = useRef(persona);
  personaRef.current = persona;

  const scopeText = useMemo(() => {
    return [saveTitle, protagonistName, `第 ${totalTurns} 回`].filter(Boolean).join(' · ');
  }, [saveTitle, protagonistName, totalTurns]);

  const activePersonaDef = DEFAULT_COPILOT_PERSONAS[persona];
  const currentCustomPrompt = customRolePrompts[persona]?.trim() || '';
  const isCustomRolePrompt = Boolean(currentCustomPrompt);

  useEffect(() => {
    let cancelled = false;
    const applyDoc = (doc: ReturnType<typeof getUiStateCache>) => {
      if (!doc) return;
      const prefs = doc.copilotPrefs;
      const nextPersona: CopilotPersona = isCopilotPersona(prefs?.persona)
        ? prefs.persona
        : 'companion';
      const nextCustom = { ...(prefs?.customRolePrompts || {}) };
      setPersona(nextPersona);
      setCustomRolePrompts(nextCustom);
      setRolePromptDraft(
        nextCustom[nextPersona]?.trim() || DEFAULT_COPILOT_PERSONAS[nextPersona].defaultPrompt,
      );
    };
    const cached = getUiStateCache();
    if (cached) {
      applyDoc(cached);
      return () => {
        cancelled = true;
      };
    }
    void api
      .getUiState()
      .then((doc) => {
        if (cancelled || prefSeqRef.current > 0) return;
        setUiStateCache(doc);
        applyDoc(doc);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  /** 超出最近 16 条有效问答的旧消息：仍在本机可见，但不会随下一轮发送 */
  const outOfWindowIds = useMemo(() => {
    const eligible = messages.filter((m) => m.role !== 'error');
    const start = Math.max(0, eligible.length - COPILOT_HISTORY_WINDOW);
    return new Set(eligible.slice(0, start).map((m) => m.id));
  }, [messages]);

  const pushErrorNotice = useCallback(
    (title: string, detail: unknown) => {
      onNotice?.({
        id: `ntc_copilot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        level: 'error',
        stage: '灵感助手',
        title,
        detail: detail instanceof Error ? detail.message : String(detail),
        createdAt: Date.now(),
      });
    },
    [onNotice],
  );

  const loadMessages = useCallback(
    async (topicId: string) => {
      const seq = ++seqRef.current;
      setLoadingMessages(true);
      try {
        const res = await api.listCopilotMessages(saveId, topicId);
        if (seqRef.current !== seq || saveIdRef.current !== saveId || activeTopicIdRef.current !== topicId) {
          return;
        }
        setMessages(res.messages);
        setTopics((prev) => prev.map((t) => (t.id === res.topic.id ? res.topic : t)));
      } catch (err) {
        if (seqRef.current === seq) pushErrorNotice('加载话题消息失败', err);
      } finally {
        if (seqRef.current === seq) setLoadingMessages(false);
      }
    },
    [saveId, pushErrorNotice],
  );

  useEffect(() => {
    let cancelled = false;
    setTopics([]);
    setActiveTopicId(null);
    setMessages([]);
    setStreamText('');
    setStreamThinking('');
    setThinkingStartedAt(null);
    thinkingStartedAtRef.current = null;
    setTopicPopoverOpen(false);
    setSettingsOpen(false);
    setLoadingTopics(true);
    void (async () => {
      try {
        const res = await api.listCopilotTopics(saveId);
        if (cancelled || saveIdRef.current !== saveId) return;
        setTopics(res.topics);
        setActiveTopicId(res.topics[0]?.id ?? null);
      } catch (err) {
        if (!cancelled) pushErrorNotice('加载灵感助手话题失败', err);
      } finally {
        if (!cancelled) setLoadingTopics(false);
      }
    })();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [saveId, timelineRevision, pushErrorNotice]);

  useEffect(() => {
    if (!activeTopicId) {
      setMessages([]);
      setLoadingMessages(false);
      return;
    }
    if (skipNextTopicLoadRef.current === activeTopicId) {
      skipNextTopicLoadRef.current = null;
      setLoadingMessages(false);
      return;
    }
    setMessages([]);
    setStreamText('');
    setStreamThinking('');
    setThinkingStartedAt(null);
    thinkingStartedAtRef.current = null;
    setEditingId(null);
    setConfirmEditId(null);
    setDeleteTopicConfirm(false);
    setClearConfirm(false);
    setTopicRenaming(false);
    setTopicPopoverOpen(false);
    setSettingsOpen(false);
    void loadMessages(activeTopicId);
    return () => {
      abortRef.current?.abort();
    };
  }, [activeTopicId, loadMessages]);

  useEffect(() => {
    if (!sending || !startedAt) return;
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [sending, startedAt]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(128, Math.max(38, el.scrollHeight))}px`;
  }, [input]);

  useEffect(() => {
    if (!sending && !streamText && !streamThinking) return;
    const box = boxRef.current;
    if (!box) return;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 140;
    if (nearBottom) {
      endRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [messages.length, streamText, streamThinking, sending]);

  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const options: CopilotChatOptions = {
    persona,
    unlockHiddenLore,
    deepPass0,
    ...(currentCustomPrompt ? { customPersonaPrompt: currentCustomPrompt } : {}),
  };

  const applyStreamEvent = useCallback(
    (ev: CopilotSSEEvent, requestTopicId: string) => {
      if (saveIdRef.current !== saveId || activeTopicIdRef.current !== requestTopicId) return;
      switch (ev.event) {
        case 'status':
          setStreamPhase(ev.data.stage);
          setStatus(STATUS_LABEL[ev.data.stage] || '');
          if (ev.data.stage === 'thinking' && !thinkingStartedAtRef.current) {
            const now = Date.now();
            thinkingStartedAtRef.current = now;
            setThinkingStartedAt(now);
          }
          break;
        case 'user':
          setMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === ev.data.message.id);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = ev.data.message;
              return next;
            }
            return [...prev, ev.data.message];
          });
          break;
        case 'thinking_delta':
          if (!thinkingStartedAtRef.current) {
            const now = Date.now();
            thinkingStartedAtRef.current = now;
            setThinkingStartedAt(now);
          }
          setStreamPhase('thinking');
          setStatus(STATUS_LABEL.thinking);
          setStreamThinking((prev) => prev + ev.data.text);
          break;
        case 'delta':
          setStreamPhase('streaming');
          setStatus(STATUS_LABEL.streaming);
          setStreamText((prev) => prev + ev.data.text);
          break;
        case 'usage':
          break;
        case 'done':
          setMessages((prev) => [...prev.filter((m) => m.id !== ev.data.message.id), ev.data.message]);
          setStreamText('');
          setStreamThinking('');
          setThinkingStartedAt(null);
          thinkingStartedAtRef.current = null;
          setTopics((prev) =>
            prev
              .map((t) => (t.id === ev.data.topic.id ? ev.data.topic : t))
              .sort((a, b) => b.updatedAt - a.updatedAt),
          );
          break;
        case 'error':
          if (ev.data.errorMessage) {
            setMessages((prev) => [...prev, ev.data.errorMessage!]);
          }
          if (ev.data.code === 'REVISION_CONFLICT') {
            onRevisionConflict?.();
          }
          pushErrorNotice(`${getCopilotPersonaProfile(persona).displayName}回复失败`, ev.data.message);
          break;
      }
    },
    [saveId, persona, pushErrorNotice, onRevisionConflict],
  );

  const runRequest = useCallback(
    async (
      requestTopicId: string,
      runner: (onEvent: (ev: CopilotSSEEvent) => void, signal: AbortSignal) => Promise<void>,
      before?: () => void,
    ) => {
      if (sending) return;
      before?.();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setSending(true);
      setStreamText('');
      setStreamThinking('');
      setThinkingStartedAt(null);
      thinkingStartedAtRef.current = null;
      setStreamPhase('waiting_aftermath');
      setStatus(STATUS_LABEL.waiting_aftermath);
      setStartedAt(Date.now());
      setElapsedSec(0);
      try {
        await runner((ev) => applyStreamEvent(ev, requestTopicId), ctrl.signal);
      } catch (err) {
        if ((err as { code?: string })?.code === 'REVISION_CONFLICT') {
          onRevisionConflict?.();
        }
        if (!ctrl.signal.aborted) pushErrorNotice('灵感助手请求失败', err);
      } finally {
        if (abortRef.current === ctrl) abortRef.current = null;
        setSending(false);
        setStatus('');
        setStartedAt(null);
        setStreamText('');
        setStreamThinking('');
        setThinkingStartedAt(null);
        thinkingStartedAtRef.current = null;
      }
    },
    [sending, applyStreamEvent, pushErrorNotice, onRevisionConflict],
  );

  const sendQuestion = useCallback(
    async (rawQuestion: string) => {
      const question = rawQuestion.trim();
      if (!question || sending) return;
      let topicId = activeTopicId;
      if (!topicId) {
        try {
          const created = await api.createCopilotTopic(saveId);
          if (saveIdRef.current !== saveId) return;
          skipNextTopicLoadRef.current = created.topic.id;
          setTopics((prev) => [created.topic, ...prev]);
          setActiveTopicId(created.topic.id);
          activeTopicIdRef.current = created.topic.id;
          topicId = created.topic.id;
        } catch (err) {
          pushErrorNotice('新建话题失败', err);
          return;
        }
      }
      setInput('');
      await runRequest(topicId, (onEvent, signal) =>
        streamCopilotChat(
          saveId,
          { topicId, question, expectedRevision: timelineRevision, ...options },
          onEvent,
          signal,
        ),
      );
    },
    [sending, activeTopicId, saveId, timelineRevision, options, runRequest, pushErrorNotice],
  );

  const handleSend = useCallback(() => {
    void sendQuestion(input);
  }, [input, sendQuestion]);

  const handleAbort = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSending(false);
    setStatus('');
    setStreamText('');
    setStreamThinking('');
    setThinkingStartedAt(null);
    thinkingStartedAtRef.current = null;
    setStartedAt(null);
    if (activeTopicId) {
      window.setTimeout(() => {
        void loadMessages(activeTopicId);
      }, 350);
    }
  }, [activeTopicId, loadMessages]);

  const handleNewTopic = useCallback(async () => {
    if (sending) return;
    try {
      const created = await api.createCopilotTopic(saveId);
      if (saveIdRef.current !== saveId) return;
      setTopics((prev) => [created.topic, ...prev]);
      setActiveTopicId(created.topic.id);
      setTopicPopoverOpen(false);
    } catch (err) {
      pushErrorNotice('新建话题失败', err);
    }
  }, [sending, saveId, pushErrorNotice]);

  const handleRenameTopic = useCallback(async () => {
    if (!activeTopicId || !renameDraft.trim()) {
      setTopicRenaming(false);
      return;
    }
    try {
      const { topic } = await api.renameCopilotTopic(saveId, activeTopicId, renameDraft.trim());
      setTopics((prev) => prev.map((t) => (t.id === topic.id ? topic : t)));
      setTopicRenaming(false);
    } catch (err) {
      pushErrorNotice('重命名话题失败', err);
    }
  }, [activeTopicId, renameDraft, saveId, pushErrorNotice]);

  const handleDeleteTopic = useCallback(async () => {
    if (!activeTopicId) return;
    try {
      await api.deleteCopilotTopic(saveId, activeTopicId);
      const next = topics.filter((t) => t.id !== activeTopicId);
      setTopics(next);
      setActiveTopicId(next[0]?.id ?? null);
      setDeleteTopicConfirm(false);
      setTopicPopoverOpen(false);
    } catch (err) {
      pushErrorNotice('删除话题失败', err);
    }
  }, [activeTopicId, topics, saveId, pushErrorNotice]);

  const handleClearMessages = useCallback(async () => {
    if (!activeTopicId) return;
    try {
      await api.clearCopilotMessages(saveId, activeTopicId);
      setMessages([]);
      setClearConfirm(false);
      setTopicPopoverOpen(false);
    } catch (err) {
      pushErrorNotice('清空话题失败', err);
    }
  }, [activeTopicId, saveId, pushErrorNotice]);

  const handleDeleteMessage = useCallback(
    async (msg: CopilotMessageRecord) => {
      if (sending) return;
      try {
        await api.deleteCopilotMessage(saveId, msg.id);
        setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      } catch (err) {
        pushErrorNotice('删除消息失败', err);
      }
    },
    [sending, saveId, pushErrorNotice],
  );

  const handleRetry = useCallback(
    async (msg: CopilotMessageRecord) => {
      if (sending) return;
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      await runRequest(msg.topicId, (onEvent, signal) =>
        retryCopilotMessage(
          saveId,
          msg.id,
          { ...options, expectedRevision: timelineRevision },
          onEvent,
          signal,
        ),
      );
    },
    [sending, saveId, timelineRevision, options, runRequest],
  );

  const handleEditResend = useCallback(
    async (msg: CopilotMessageRecord, question: string) => {
      if (sending) return;
      setMessages((prev) => {
        const idx = prev.findIndex((m) => m.id === msg.id);
        return idx >= 0 ? prev.slice(0, idx + 1) : prev;
      });
      setEditingId(null);
      setConfirmEditId(null);
      await runRequest(msg.topicId, (onEvent, signal) =>
        editResendCopilotMessage(
          saveId,
          msg.id,
          { question, expectedRevision: timelineRevision, ...options },
          onEvent,
          signal,
        ),
      );
    },
    [sending, saveId, timelineRevision, options, runRequest],
  );

  const copyText = useCallback(async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(msgId);
      window.setTimeout(() => setCopiedId((cur) => (cur === msgId ? null : cur)), 1500);
    } catch {
      // 非安全上下文静默降级
    }
  }, []);

  const fillDirectorNote = useCallback(
    (msgId: string, text: string) => {
      const clean = markdownToPlainText(text).slice(0, 2000);
      if (!clean) return;
      onFillDirectorNote(clean);
      setFilledId(msgId);
      window.setTimeout(() => setFilledId((cur) => (cur === msgId ? null : cur)), 1500);
    },
    [onFillDirectorNote],
  );

  const fillActionText = useCallback(
    (key: string, text: string) => {
      const clean = markdownToPlainText(text).trim().slice(0, 20000);
      if (!clean) return;
      onFillActionText(clean);
      setFilledActionKey(key);
      window.setTimeout(() => {
        setFilledActionKey((cur) => (cur === key ? null : cur));
      }, 1500);
    },
    [onFillActionText],
  );

  const persistCopilotPrefs = useCallback(
    async (patch: CopilotUiPrefsPatch) => {
      const seq = ++prefSeqRef.current;
      try {
        const doc = await api.patchUiState({ copilotPrefs: patch });
        if (seq !== prefSeqRef.current) return;
        setUiStateCache(doc);
        setCustomRolePrompts({ ...(doc.copilotPrefs?.customRolePrompts || {}) });
        if (isCopilotPersona(doc.copilotPrefs?.persona)) setPersona(doc.copilotPrefs.persona);
      } catch (err) {
        if (seq === prefSeqRef.current) pushErrorNotice('保存灵感助手偏好失败', err);
      }
    },
    [pushErrorNotice],
  );

  const handleSelectPersona = useCallback(
    (next: CopilotPersona) => {
      if (next === persona) return;
      setPersona(next);
      setRolePromptDraft(
        customRolePrompts[next]?.trim() || DEFAULT_COPILOT_PERSONAS[next].defaultPrompt,
      );
      void persistCopilotPrefs({ persona: next });
    },
    [persona, customRolePrompts, persistCopilotPrefs],
  );

  const handleSaveRolePrompt = useCallback(async () => {
    if (savingRolePrompt) return;
    const targetPersona = persona;
    const trimmed = rolePromptDraft.trim();
    const nextValue =
      trimmed === DEFAULT_COPILOT_PERSONAS[targetPersona].defaultPrompt ? null : trimmed || null;
    const seq = ++prefSeqRef.current;
    setSavingRolePrompt(true);
    try {
      const doc = await api.patchUiState({
        copilotPrefs: { customRolePrompts: { [targetPersona]: nextValue } },
      });
      if (seq !== prefSeqRef.current) return;
      setUiStateCache(doc);
      const nextCustom = { ...(doc.copilotPrefs?.customRolePrompts || {}) };
      setCustomRolePrompts(nextCustom);
      if (targetPersona === personaRef.current) {
        setRolePromptDraft(
          nextCustom[targetPersona]?.trim() || DEFAULT_COPILOT_PERSONAS[targetPersona].defaultPrompt,
        );
      }
    } catch (err) {
      if (seq === prefSeqRef.current) pushErrorNotice('保存人格提示词失败', err);
    } finally {
      setSavingRolePrompt(false);
    }
  }, [savingRolePrompt, persona, rolePromptDraft, pushErrorNotice]);

  const handleResetRolePrompt = useCallback(() => {
    const targetPersona = persona;
    setRolePromptDraft(DEFAULT_COPILOT_PERSONAS[targetPersona].defaultPrompt);
    setCustomRolePrompts((prev) => {
      const next = { ...prev };
      delete next[targetPersona];
      return next;
    });
    void persistCopilotPrefs({ customRolePrompts: { [targetPersona]: null } });
  }, [persona, persistCopilotPrefs]);

  const writeArcDraft = async (messageId: string, arc: StoryArcCompass) => {
    if (writingArc) return;
    setWritingArc(true);
    try {
      if (onApplyStateEvents) await onApplyStateEvents([{ type: 'STORY_ARC_UPDATED', arcCompass: arc }]);
      else await api.postStateEvents(saveId, [{ type: 'STORY_ARC_UPDATED', arcCompass: arc }]);
      setWrittenArcId(messageId);
    } catch (err) {
      pushErrorNotice('写入篇章指南针失败', err);
    } finally {
      setWritingArc(false);
    }
  };

  const anchorHint =
    activeTopic &&
    activeTopic.anchorTurnIndex !== null &&
    totalTurns > activeTopic.anchorTurnIndex
      ? `已同步至第 ${totalTurns} 回（建于第 ${activeTopic.anchorTurnIndex} 回）`
      : null;

  const renderMetaDetails = (msg: CopilotMessageRecord) => {
    const meta = msg.meta;
    if (!meta || expandedMetaId !== msg.id) return null;
    return (
      <div
        className="df-fade-in mt-2 space-y-0.5 border-l-2 pl-3 text-[10.5px] leading-relaxed"
        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
      >
        <div>
          模式：{meta.unlockHiddenLore ? '考据天眼已开' : '默认防剧透'}
          {meta.deepPass0 === false ? ' · 浅检索' : ' · 深度考据'}
          {meta.persona ? ` · ${getCopilotPersonaProfile(meta.persona).displayName}` : ''}
        </div>
        {meta.context && (
          <div>
            检索阶段：已调取 {meta.context.activatedEntities} 条设定 · 召回{' '}
            {meta.context.recalledMemories} 条记忆 · 伏笔待办 {meta.context.openLoops} 项 ·{' '}
            {meta.context.pass0Ms}ms · {meta.context.memoryMethod}
          </div>
        )}
        {meta.context && meta.context.deepProbeHops !== undefined && (
          <div>
            多跳取证：{meta.context.deepProbeHops} 跳 · 补查{' '}
            {meta.context.deepProbeRecovered ?? 0} 条 ·{' '}
            {meta.context.deepProbeMs ?? 0}ms
            {meta.context.deepProbeDegraded ? ' · 已降级' : ''}
          </div>
        )}
        {meta.layerSummary && (
          <div>
            上下文：常驻前缀 ~{formatTokens(meta.layerSummary.l0EstTokens)} / 卷宗 ~
            {formatTokens(meta.layerSummary.volumesEstTokens)} / 近期窗口{' '}
            {meta.layerSummary.windowTurns} 回合 ~{formatTokens(meta.layerSummary.windowEstTokens)} /
            证据 ~{formatTokens(meta.layerSummary.evidenceEstTokens)} · 总估算用量 ~
            {formatTokens(meta.layerSummary.totalEstTokens)}
          </div>
        )}
        {meta.usage && (
          <div>
            用量明细：输入 {meta.usage.inputTokens.toLocaleString()} · 输出{' '}
            {meta.usage.outputTokens.toLocaleString()} · 缓存命中{' '}
            {meta.usage.cacheReadTokens.toLocaleString()} · 缓存写入{' '}
            {meta.usage.cacheCreateTokens.toLocaleString()}
          </div>
        )}
        {(meta.latencyMs !== undefined || meta.firstTextMs !== undefined || msg.thinkingMs) && (
          <div>
            耗时：
            {msg.thinkingMs ? `思考 ${(msg.thinkingMs / 1000).toFixed(1)}s · ` : ''}
            {meta.firstTextMs ? `首字 ${(meta.firstTextMs / 1000).toFixed(1)}s · ` : ''}
            {meta.latencyMs !== undefined ? `总 ${(meta.latencyMs / 1000).toFixed(1)}s` : ''}
          </div>
        )}
        {meta.model && <div>模型：{meta.model}</div>}
        {meta.error && <div style={{ color: 'var(--accent-danger)' }}>错误：{meta.error}</div>}
      </div>
    );
  };

  const fullScreenMode = isMobile || isCompactViewport;
  const drawerWidthClass = fullScreenMode
    ? isMobile
      ? 'fixed inset-0 z-50'
      : 'inset-0 z-40'
    : wideMode
      ? 'inset-y-0 right-0 z-40 w-[min(600px,calc(100vw-60px))]'
      : 'inset-y-0 right-0 z-40 w-[460px]';

  const lastMessageId = messages[messages.length - 1]?.id;

  return (
    <aside
      className={`df-copilot-drawer df-fade-in flex flex-col ${isMobile ? '' : 'absolute'} ${drawerWidthClass}`}
      style={{
        background: 'var(--bg-page)',
        borderLeft: fullScreenMode ? 'none' : '1px solid var(--border-subtle)',
        boxShadow: fullScreenMode ? 'none' : 'var(--page-shadow)',
      }}
    >
      {/* 极简单行顶栏：无框话题选择器 + 极简动作图标 */}
      <header
        className="flex h-12 shrink-0 items-center justify-between gap-2 border-b px-3.5 sm:px-4"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="relative flex min-w-0 flex-1 items-center">
          <button
            type="button"
            disabled={sending}
            onClick={() => setTopicPopoverOpen((v) => !v)}
            className="inline-flex h-8 max-w-full items-center gap-2 rounded-lg px-2 text-left transition-colors hover:bg-[var(--bg-elevated)] disabled:opacity-60"
            title={scopeText || '切换或管理灵感助手话题'}
          >
            <Brain className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
            <span className="truncate text-[13px] font-semibold" style={{ color: 'var(--text-main)' }}>
              {activeTopic ? activeTopic.title : '灵感助手'}
            </span>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 transition-transform ${topicPopoverOpen ? 'rotate-180' : ''}`}
              style={{ color: 'var(--text-muted)' }}
            />
          </button>

          {topicPopoverOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setTopicPopoverOpen(false)} />
              <div
                className="df-popover df-popover-in absolute left-0 top-full z-50 mt-1.5 w-[min(320px,calc(100vw-2rem))] p-2"
              >
                <div className="px-2 pb-1.5 text-[10.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                  <div className="truncate font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {scopeText || '当前存档独立话题'}
                  </div>
                  {anchorHint && <div className="mt-0.5">{anchorHint}</div>}
                </div>

                {topicRenaming ? (
                  <div className="my-1 flex items-center gap-1.5 px-1">
                    <input
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleRenameTopic();
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setTopicRenaming(false);
                        }
                      }}
                      autoFocus
                      maxLength={60}
                      className="df-input h-7 min-w-0 flex-1 px-2 text-[11.5px]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRenameTopic()}
                      className="df-btn h-7 px-2.5 text-[11px]"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      保存
                    </button>
                  </div>
                ) : null}

                <div className="max-h-56 space-y-0.5 overflow-y-auto py-1">
                  {topics.length === 0 ? (
                    <div className="px-2 py-3 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      暂无话题
                    </div>
                  ) : (
                    topics.map((t) => {
                      const selected = t.id === activeTopicId;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setActiveTopicId(t.id);
                            setTopicPopoverOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:bg-[var(--bg-hover)]"
                          style={{
                            background: selected ? 'var(--accent-primary-soft)' : 'transparent',
                            color: selected ? 'var(--accent-primary)' : 'var(--text-main)',
                          }}
                        >
                          <span className="min-w-0 flex-1 truncate font-medium">{t.title}</span>
                          {selected && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>

                {activeTopic && (
                  <div
                    className="mt-1 flex items-center justify-between gap-1 border-t pt-1.5 text-[11px]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setRenameDraft(activeTopic.title);
                        setTopicRenaming(true);
                      }}
                      className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
                    >
                      <Edit3 className="h-3 w-3" />
                      <span>重命名</span>
                    </button>
                    <button
                      type="button"
                      disabled={messages.length === 0}
                      onClick={() => setClearConfirm(true)}
                      className="df-btn-ghost h-7 gap-1 px-2 text-[11px] disabled:opacity-40"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>清空</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTopicConfirm(true)}
                      className="df-btn-ghost h-7 gap-1 px-2 text-[11px]"
                      style={{ color: 'var(--accent-danger)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>删除</span>
                    </button>
                  </div>
                )}

                {(clearConfirm || deleteTopicConfirm) && (
                  <div
                    className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[10.5px]"
                    style={{ borderColor: 'var(--accent-danger)', color: 'var(--text-secondary)' }}
                  >
                    <span>{deleteTopicConfirm ? '删除该话题及全部记录？' : '清空当前对话？'}</span>
                    <span className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setClearConfirm(false);
                          setDeleteTopicConfirm(false);
                        }}
                        className="df-btn-ghost h-6 px-2 text-[10.5px]"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => void (deleteTopicConfirm ? handleDeleteTopic() : handleClearMessages())}
                        className="df-btn h-6 px-2 text-[10.5px]"
                        style={{ color: 'var(--accent-danger)' }}
                      >
                        确认
                      </button>
                    </span>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => void handleNewTopic()}
            disabled={sending}
            className="df-btn-ghost h-8 w-8 p-0"
            title="新建话题"
          >
            <Plus className="h-4 w-4" />
          </button>
          {!fullScreenMode && (
            <button
              type="button"
              onClick={() => setWideMode((v) => !v)}
              className="df-btn-ghost h-8 w-8 p-0"
              title={wideMode ? '收窄面板' : '加宽阅读'}
            >
              {wideMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="df-btn-ghost h-8 w-8 p-0"
            title="关闭灵感助手"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* 对话消息流 */}
      <div ref={boxRef} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-5 sm:py-5">
        {loadingTopics || loadingMessages ? (
          <div className="flex items-center justify-center py-10 text-xs" style={{ color: 'var(--text-muted)' }}>
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            加载中…
          </div>
        ) : (!activeTopic || (messages.length === 0 && !sending)) ? (
          <div className="mx-auto flex max-w-[380px] flex-col items-center py-8 text-center">
            <div
              className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl"
              style={{ background: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }}
            >
              <Brain className="h-5 w-5" />
            </div>
            <div className="text-[13px] font-medium" style={{ color: 'var(--text-main)' }}>
              {activePersonaDef.displayName} · 对主线只读
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              {activePersonaDef.subtitle}。共享同一条记忆真源，随时复盘剧情、推演走向或戏外试演。
            </p>
            <div className="mt-5 flex w-full flex-col gap-2">
              {activePersonaDef.quickStarters.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void sendQuestion(q)}
                  className="df-surface-interactive flex items-center justify-between gap-2 px-3.5 py-2.5 text-left text-[12px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span>{q}</span>
                  <Send className="h-3 w-3 shrink-0 opacity-50" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'user') {
              const editing = editingId === msg.id;
              return (
                <div key={msg.id} className="group flex justify-end">
                  <div className="max-w-[86%]">
                    {outOfWindowIds.has(msg.id) && (
                      <div className="mb-1 text-right text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        未随本回合发送
                      </div>
                    )}
                    <div
                      className="df-copilot-user-bubble px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap"
                    >
                      {editing ? (
                        <textarea
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          rows={3}
                          className="df-input w-full resize-none p-2 text-[12.5px]"
                          autoFocus
                        />
                      ) : (
                        msg.content
                      )}
                    </div>
                    {editing ? (
                      <div className="mt-1 flex justify-end gap-1.5">
                        <button type="button" onClick={() => setEditingId(null)} className="df-btn-ghost h-6 px-2 text-[10.5px]">
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={!editDraft.trim()}
                          onClick={() => setConfirmEditId(msg.id)}
                          className="df-btn h-6 px-2 text-[10.5px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          保存并重发
                        </button>
                      </div>
                    ) : (
                      <div className="mt-1 flex justify-end gap-1 transition-opacity duration-150 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => {
                            setEditingId(msg.id);
                            setEditDraft(msg.content);
                            setConfirmEditId(null);
                          }}
                          className="df-btn-ghost h-6 px-1.5 text-[10.5px]"
                        >
                          编辑重发
                        </button>
                        <button
                          type="button"
                          disabled={sending}
                          onClick={() => void handleDeleteMessage(msg)}
                          className="df-btn-ghost h-6 px-1.5 text-[10.5px]"
                        >
                          删除
                        </button>
                      </div>
                    )}
                    {confirmEditId === msg.id && (
                      <div
                        className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[10.5px]"
                        style={{ borderColor: 'var(--accent-danger)', color: 'var(--text-secondary)' }}
                      >
                        <span>将删除此条之后的对话并重发，确认？</span>
                        <span className="flex shrink-0 gap-1.5">
                          <button type="button" onClick={() => setConfirmEditId(null)} className="df-btn-ghost h-6 px-2 text-[10.5px]">
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleEditResend(msg, editDraft.trim())}
                            className="df-btn h-6 px-2 text-[10.5px]"
                            style={{ color: 'var(--accent-danger)' }}
                          >
                            确认
                          </button>
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            if (msg.role === 'error') {
              return (
                <div key={msg.id} className="flex justify-start">
                  <div
                    className="max-w-[94%] rounded-2xl border px-3.5 py-2.5 text-[12px] leading-relaxed"
                    style={{
                      borderColor: 'var(--accent-danger)',
                      color: 'var(--text-secondary)',
                      background: 'var(--bg-elevated)',
                    }}
                  >
                    <div className="mb-1 font-semibold" style={{ color: 'var(--accent-danger)' }}>
                      本回合回复失败
                    </div>
                    <div className="whitespace-pre-wrap">{msg.meta?.error || '未知错误'}</div>
                    <div className="mt-2 flex gap-1.5">
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => void handleRetry(msg)}
                        className="df-btn h-6 gap-1 px-2.5 text-[10.5px]"
                        style={{ color: 'var(--accent-primary)' }}
                      >
                        <RefreshCw className="h-3 w-3" />
                        重试
                      </button>
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => void handleDeleteMessage(msg)}
                        className="df-btn-ghost h-6 px-2 text-[10.5px]"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              );
            }

            const parsed = extractDirectorNote(msg.content);
            const metaBadge = formatCompactMetaBadge(msg);
            const isLatest = msg.id === lastMessageId;

            return (
              <div key={msg.id} className="group w-full">
                {outOfWindowIds.has(msg.id) && (
                  <div className="mb-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    未随本回合发送
                  </div>
                )}

                {msg.thinkingText && (
                  <ThinkingBlock
                    text={msg.thinkingText}
                    durationMs={msg.thinkingMs}
                    variant="copilot"
                    className="mb-2.5"
                  />
                )}

                <div className="text-[13.5px] leading-[1.75]" style={{ color: 'var(--text-main)' }}>
                  <CopilotMarkdown text={parsed.body} />
                </div>

                {parsed.actionDrafts.map((draft, index) => {
                  const actionKey = `${msg.id}:${index}`;
                  return (
                    <div
                      key={actionKey}
                      className="mt-2.5 rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed"
                      style={{
                        borderColor: 'var(--accent-primary)',
                        background: 'var(--accent-primary-soft)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>
                          行动草案 · {draft.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => fillActionText(actionKey, draft.text)}
                          className="df-btn h-6 px-2 text-[10.5px]"
                          style={{ color: 'var(--accent-primary)' }}
                        >
                          {filledActionKey === actionKey ? '已填入' : '填入行动框'}
                        </button>
                      </div>
                      <div className="whitespace-pre-wrap">{draft.text}</div>
                    </div>
                  );
                })}

                {parsed.note && (
                  <div
                    className="mt-2.5 rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed"
                    style={{
                      borderColor: 'var(--accent-secondary)',
                      background: 'var(--accent-secondary-soft)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1 font-semibold" style={{ color: 'var(--accent-secondary)' }}>
                        <StickyNote className="h-3 w-3" />
                        提炼的导演纸条
                      </span>
                      <button
                        type="button"
                        onClick={() => fillDirectorNote(msg.id, parsed.note!)}
                        className="df-btn h-6 px-2 text-[10.5px]"
                        style={{ color: 'var(--accent-secondary)' }}
                      >
                        {filledId === msg.id ? '已写入' : '写入下回合纠偏'}
                      </button>
                    </div>
                    <CopilotMarkdown text={parsed.note} />
                  </div>
                )}

                {parsed.arcDraft && (
                  <div
                    className="mt-2.5 rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed"
                    style={{ borderColor: 'var(--accent-primary)', background: 'var(--accent-primary-soft)', color: 'var(--text-secondary)' }}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="font-semibold" style={{ color: 'var(--accent-primary)' }}>篇章指南针草案 · {parsed.arcDraft.title}</span>
                      <button
                        type="button"
                        disabled={writingArc}
                        onClick={() => void writeArcDraft(msg.id, parsed.arcDraft!)}
                        className="df-btn h-6 px-2 text-[10.5px] disabled:opacity-40"
                      >
                        {writtenArcId === msg.id ? '已写入篇章指南针' : writingArc ? '写入中…' : '确认写入篇章指南针'}
                      </button>
                    </div>
                    <div>目标：{parsed.arcDraft.goal}</div>
                    <div>瓶颈：{parsed.arcDraft.bottleneck}</div>
                    <div className="mt-1">里程碑：{parsed.arcDraft.milestones.map((milestone) => `[${milestone.done ? '√' : ' '}] ${milestone.text}`).join('；')}</div>
                    {parsed.arcDraft.costs.length > 0 && <div className="mt-1">因果代价：{parsed.arcDraft.costs.join('；')}</div>}
                  </div>
                )}

                <div
                  className={`mt-2 flex flex-wrap items-center justify-between gap-1.5 transition-opacity duration-150 ${
                    isLatest ? 'opacity-75 group-hover:opacity-100' : 'opacity-45 group-hover:opacity-100'
                  }`}
                >
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void copyText(msg.id, msg.content)}
                      className="df-btn-ghost h-6 gap-1 px-1.5 text-[10.5px]"
                    >
                      {copiedId === msg.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedId === msg.id ? '已复制' : '复制'}</span>
                    </button>
                    {!parsed.note && (
                      <button
                        type="button"
                        onClick={() => fillDirectorNote(msg.id, parsed.body)}
                        className="df-btn-ghost h-6 gap-1 px-1.5 text-[10.5px]"
                        style={{ color: 'var(--accent-primary)' }}
                        title="填入游玩台导演纸条草稿（已有草稿会换行追加）"
                      >
                        {filledId === msg.id ? <Check className="h-3 w-3" /> : <StickyNote className="h-3 w-3" />}
                        <span>{filledId === msg.id ? '已填入' : '填入纸条'}</span>
                      </button>
                    )}
                    {parsed.body.trim() && (
                      <button
                        type="button"
                        onClick={() => fillActionText(`${msg.id}:body`, parsed.body)}
                        className="df-btn-ghost h-6 gap-1 px-1.5 text-[10.5px]"
                        style={{ color: 'var(--accent-primary)' }}
                        title="填入行动框（换行追加到主输入框，不自动发送，不展开导演纸条）"
                      >
                        {filledActionKey === `${msg.id}:body` ? (
                          <Check className="h-3 w-3" />
                        ) : (
                          <Sparkles className="h-3 w-3" />
                        )}
                        <span>{filledActionKey === `${msg.id}:body` ? '已填入' : '填入行动框'}</span>
                      </button>
                    )}
                    {!sending && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteMessage(msg)}
                        className="df-btn-ghost h-6 px-1.5 text-[10.5px]"
                        title="删除这条回复"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>

                  {metaBadge && (
                    <button
                      type="button"
                      onClick={() => setExpandedMetaId(expandedMetaId === msg.id ? null : msg.id)}
                      className="df-tabular df-btn-ghost h-6 px-1.5 font-mono text-[10px]"
                      style={{ color: 'var(--text-muted)' }}
                      title="查看只读上下文与缓存明细"
                    >
                      {metaBadge}
                    </button>
                  )}
                </div>

                {renderMetaDetails(msg)}
              </div>
            );
          })
        )}

        {sending && (
          <div className="w-full space-y-2.5">
            {(streamThinking || streamPhase === 'thinking') && (
              <ThinkingBlock
                text={streamThinking}
                streaming
                isThinking={!stripStreamingNote(streamText)}
                thinkingStartedAt={thinkingStartedAt}
                variant="copilot"
              />
            )}
            <div className="text-[13.5px] leading-[1.75]" style={{ color: 'var(--text-main)' }}>
              {stripStreamingNote(streamText) ? (
                <CopilotMarkdown text={stripStreamingNote(streamText)} streaming />
              ) : !streamThinking && streamPhase !== 'thinking' ? (
                <span className="inline-flex items-center gap-1.5 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {status || '思考中…'}
                </span>
              ) : null}
            </div>
          </div>
        )}
        <div ref={endRef} className="h-1" />
      </div>

      {/* 极简呼吸感底部输入卡（无硬割线） */}
      <div
        className="shrink-0 px-3.5 pt-1.5 sm:px-4"
        style={{
          paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
        }}
      >
        <div
          className="rounded-2xl border px-3 pb-2 pt-2 transition-colors"
          style={{
            background: 'var(--bg-elevated)',
            borderColor: settingsOpen ? 'var(--border-strong)' : 'var(--border-subtle)',
            boxShadow: 'var(--page-shadow)',
          }}
        >
          {sending && (
            <div
              className="flex items-center justify-between gap-2 px-0.5 pb-1 text-[10.5px]"
              style={{ color: 'var(--text-muted)' }}
            >
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span
                  className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full"
                  style={{ background: 'var(--accent-primary)' }}
                />
                <span className="truncate">{status || '思考中…'}</span>
              </span>
              <span className="df-tabular shrink-0 font-mono">{formatElapsed(elapsedSec)}</span>
            </div>
          )}
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              const native = e.nativeEvent as KeyboardEvent & { isComposing?: boolean };
              if (native.isComposing || e.keyCode === 229) return;
              if (e.key !== 'Enter') return;
              if (enterToSend) {
                if (e.shiftKey) return;
                e.preventDefault();
                handleSend();
                return;
              }
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            rows={1}
            placeholder="问点戏外的事…"
            title={enterToSend ? 'Enter 发送 · Shift+Enter 换行' : 'Ctrl/Cmd+Enter 发送'}
            disabled={sending}
            className="w-full resize-none bg-transparent px-0.5 py-1 text-[13px] leading-relaxed outline-none"
            style={{ color: 'var(--text-main)', minHeight: 38 }}
          />
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="relative">
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                className="inline-flex h-7 max-w-[220px] items-center gap-1.5 rounded-full px-2 text-[11px] font-medium transition-colors"
                style={{
                  background: settingsOpen ? 'var(--accent-primary-soft)' : 'transparent',
                  color: settingsOpen ? 'var(--accent-primary)' : 'var(--text-secondary)',
                }}
                title="切换视角与考据开关"
              >
                <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--accent-primary)' }} />
                <span className="truncate">{activePersonaDef.displayName}</span>
                {unlockHiddenLore && (
                  <Eye className="h-3 w-3 shrink-0" style={{ color: 'var(--accent-secondary)' }} />
                )}
                {!deepPass0 && (
                  <span
                    className="shrink-0 rounded-full px-1 text-[10.5px]"
                    style={{ background: 'var(--bg-page)', color: 'var(--text-muted)' }}
                  >
                    浅
                  </span>
                )}
                <ChevronDown
                  className={`h-3 w-3 shrink-0 transition-transform ${settingsOpen ? 'rotate-180' : ''}`}
                  style={{ color: 'var(--text-muted)' }}
                />
              </button>

              {settingsOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setSettingsOpen(false)} />
                  <div
                    className="df-popover df-popover-in absolute bottom-full left-0 z-50 mb-2 max-h-[72vh] w-[min(340px,calc(100vw-2rem))] overflow-y-auto p-3"
                  >
                    <div className="space-y-2.5">
                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                            人格
                          </span>
                          <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            切换后自动保存
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {COPILOT_PERSONA_IDS.map((id) => {
                            const def = DEFAULT_COPILOT_PERSONAS[id];
                            const active = persona === id;
                            return (
                              <button
                                key={id}
                                type="button"
                                data-active={active ? 'true' : 'false'}
                                onClick={() => handleSelectPersona(id)}
                                className="df-segmented-item flex h-11 flex-col items-center justify-center px-1.5 text-[10.5px] leading-tight"
                                style={{
                                  color: active ? 'var(--text-main)' : 'var(--text-muted)',
                                  fontWeight: active ? 600 : 400,
                                }}
                                title={`${def.displayName} · ${def.subtitle}`}
                              >
                                <span>{def.displayName}</span>
                                <span
                                  className="mt-0.5 block max-w-full truncate text-[9px]"
                                  style={{ color: 'var(--text-muted)', fontWeight: 400 }}
                                >
                                  {def.subtitle}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="border-t pt-2" style={{ borderColor: 'var(--border-subtle)' }}>
                        <button
                          type="button"
                          onClick={() => setRolePromptOpen((v) => !v)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-0.5 py-1 text-left"
                        >
                          <span className="text-[11px] font-medium" style={{ color: 'var(--text-secondary)' }}>
                            查看 / 自定义人格提示词
                          </span>
                          <span className="flex items-center gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {isCustomRolePrompt ? '自定义' : '内置默认'}
                            <ChevronDown
                              className={`h-3 w-3 transition-transform ${rolePromptOpen ? 'rotate-180' : ''}`}
                            />
                          </span>
                        </button>
                        {rolePromptOpen && (
                          <div className="mt-1.5 space-y-1.5">
                            <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                              {activePersonaDef.displayName} · {activePersonaDef.subtitle}
                            </div>
                            <textarea
                              value={rolePromptDraft}
                              onChange={(e) => setRolePromptDraft(e.target.value)}
                              rows={7}
                              maxLength={2000}
                              aria-label="当前人格提示词"
                              className="df-input w-full resize-y p-2 text-[11px] leading-relaxed"
                            />
                            <div className="flex items-center justify-between gap-1.5">
                              <button
                                type="button"
                                onClick={handleResetRolePrompt}
                                className="df-btn-ghost h-7 px-2 text-[10.5px]"
                              >
                                恢复默认
                              </button>
                              <button
                                type="button"
                                disabled={savingRolePrompt}
                                onClick={() => void handleSaveRolePrompt()}
                                className="df-btn h-7 px-2.5 text-[10.5px] font-medium"
                                style={{ color: 'var(--accent-primary)' }}
                              >
                                {savingRolePrompt ? '保存中…' : '保存提示词'}
                              </button>
                            </div>
                            <div className="text-[10px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                              留空保存即恢复默认；自定义只替换人格口吻，核心事实与设定边界始终生效。
                            </div>
                          </div>
                        )}
                      </div>
                      <div className="h-px" style={{ background: 'var(--border-subtle)' }} />
                      <button
                        type="button"
                        onClick={() => setUnlockHiddenLore((v) => !v)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-0.5 py-1 text-left"
                        title="默认关闭防剧透；开启后放开未解锁设定与原著旧轨，并强制标注"
                      >
                        <span className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          <Eye className="h-3.5 w-3.5" />
                          考据天眼
                        </span>
                        <span
                          className="df-pill h-5 shrink-0 px-2 text-[11px]"
                          style={{
                            background: unlockHiddenLore ? 'var(--accent-secondary-soft)' : 'var(--bg-page)',
                            color: unlockHiddenLore ? 'var(--accent-secondary)' : 'var(--text-muted)',
                          }}
                        >
                          {unlockHiddenLore ? '已开启' : '关闭'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeepPass0((v) => !v)}
                        className="flex w-full items-center justify-between gap-2 rounded-lg px-0.5 py-1 text-left"
                        title="深度考据：强制完整召回链路；关闭后可走快速检索闸门"
                      >
                        <span className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          <Sparkles className="h-3.5 w-3.5" />
                          深度考据
                        </span>
                        <span
                          className="df-pill h-5 shrink-0 px-2 text-[11px]"
                          style={{
                            background: deepPass0 ? 'var(--accent-primary-soft)' : 'var(--bg-page)',
                            color: deepPass0 ? 'var(--accent-primary)' : 'var(--text-muted)',
                          }}
                        >
                          {deepPass0 ? '开启' : '关闭'}
                        </span>
                      </button>
                      <div className="text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                        天眼会放开未解锁设定并强制标注；深度考据强制完整召回，关闭可走快速闸门。
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {sending ? (
                <button
                  type="button"
                  onClick={handleAbort}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-medium"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    background: 'var(--bg-page)',
                    color: 'var(--accent-danger)',
                  }}
                  title="中止本次回复"
                >
                  <Square className="h-3 w-3 fill-current" />
                  中止
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!input.trim()}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-opacity disabled:opacity-40"
                  style={{
                    background: 'var(--accent-primary)',
                    color: 'var(--accent-primary-contrast)',
                  }}
                  title={enterToSend ? '发送（Enter）' : '发送（Ctrl/Cmd+Enter）'}
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};
