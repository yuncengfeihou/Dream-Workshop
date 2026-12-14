import type { ComponentType } from 'react';
import {
  BookMarked,
  Building2,
  CalendarDays,
  LockKeyhole,
  MapPin,
  Package,
  Scale,
  UserRound,
} from 'lucide-react';
import type { ActivationPolicy, DirectoryVisibility, EntityCategory } from '../../shared/types.js';

export const CATEGORY_LABELS: Record<EntityCategory, string> = {
  character: '人物',
  institution: '机构',
  scene_geo: '地理',
  item: '物件',
  event: '事件',
  secret: '秘密',
  rule: '规则',
  culture: '文化',
};

export const POLICY_LABELS: Record<
  ActivationPolicy,
  { label: string; color: string; bg: string; description: string }
> = {
  always: {
    label: '常驻',
    color: 'var(--accent-primary)',
    bg: 'rgba(59, 130, 246, 0.14)',
    description: '每回固定发给 AI，建议只保留 3–5 条核心底卡',
  },
  auto: {
    label: '自动',
    color: 'var(--accent-primary)',
    bg: 'rgba(139, 92, 246, 0.14)',
    description: '到达指定地点或满足条件时自动触发',
  },
  semantic: {
    label: '按需',
    color: 'var(--accent-secondary)',
    bg: 'rgba(16, 185, 129, 0.14)',
    description: '剧情提到或内容相关时按需召回',
  },
};

export const CATEGORY_ICONS: Record<EntityCategory, ComponentType<{ className?: string }>> = {
  character: UserRound,
  institution: Building2,
  scene_geo: MapPin,
  item: Package,
  event: CalendarDays,
  secret: LockKeyhole,
  rule: Scale,
  culture: BookMarked,
};

export const VISIBILITY_LABELS: Record<DirectoryVisibility, string> = {
  auto: '按大区显隐',
  always: '始终显示',
  hidden: '隐藏秘密',
};

export const TIER_LABELS: Record<string, string> = {
  core: '核心',
  vip: '重要',
  promoted: '帮手',
  minor: '龙套',
};
