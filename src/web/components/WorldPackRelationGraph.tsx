import React, { useMemo } from 'react';
import type { WorldPackRelation } from '../../shared/types.js';

interface Props {
  focusName: string;
  relations: WorldPackRelation[];
  onFocusNameChange: (name: string) => void;
  onEditRelation: (relation: WorldPackRelation) => void;
  getShortHook: (name: string) => string;
}

const CENTER = { x: 360, y: 250 };
const RADIUS = 178;
const MAX_NODES = 16;

function truncateLabel(value: string, max = 9): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export const WorldPackRelationGraph: React.FC<Props> = ({
  focusName,
  relations,
  onFocusNameChange,
  onEditRelation,
  getShortHook,
}) => {
  const model = useMemo(() => {
    const linked = relations.filter((relation) => relation.fromName === focusName || relation.toName === focusName);
    const neighbors: string[] = [];
    for (const relation of linked) {
      const other = relation.fromName === focusName ? relation.toName : relation.fromName;
      if (other && other !== focusName && !neighbors.includes(other)) neighbors.push(other);
    }
    const visibleNeighbors = neighbors.slice(0, MAX_NODES);
    const positions = new Map<string, { x: number; y: number }>();
    visibleNeighbors.forEach((name, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / Math.max(1, visibleNeighbors.length);
      positions.set(name, {
        x: CENTER.x + Math.cos(angle) * RADIUS,
        y: CENTER.y + Math.sin(angle) * RADIUS,
      });
    });
    return { linked, neighbors, visibleNeighbors, positions };
  }, [focusName, relations]);

  return (
    <div className="df-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
        <div>
          <div className="font-semibold" style={{ color: 'var(--text-main)' }}>
            {focusName} 的关联关系图
          </div>
          <div className="mt-0.5 text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            实线表示出场时自动拉起对方档案；虚线表示仅提供关系说明。点击外圈人物可切换圆心。
          </div>
        </div>
        <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
          {model.neighbors.length} 位关联人物
          {model.neighbors.length > MAX_NODES ? ` · 星图显示前 ${MAX_NODES} 位，其余请切列表` : ''}
        </div>
      </div>
      {model.linked.length > 32 && (
        <div className="border-b px-4 py-2 text-[11px]" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
          共 {model.linked.length} 条关系，图中显示前 32 条；完整列表可在下方编辑。
        </div>
      )}
      <svg viewBox="0 0 720 500" className="max-h-[460px] h-auto w-full" role="img" aria-label={`${focusName} 的人物关联关系图`}>
        <defs>
          <marker
            id="relation-arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--accent-primary)" />
          </marker>
          <filter id="node-shadow" x="-50%" y="-50%" width="200%" height="200%">
            <feDropShadow dx="0" dy="3" stdDeviation="4" floodOpacity="0.16" />
          </filter>
        </defs>

        {model.linked.slice(0, 32).map((relation, index) => {
          const other = relation.fromName === focusName ? relation.toName : relation.fromName;
          const target = model.positions.get(other);
          if (!target) return null;
          const forward = relation.fromName === focusName;
          const startCenter = forward ? CENTER : target;
          const endCenter = forward ? target : CENTER;
          const dx = endCenter.x - startCenter.x;
          const dy = endCenter.y - startCenter.y;
          const dist = Math.hypot(dx, dy) || 1;
          const ux = dx / dist;
          const uy = dy / dist;
          const startRadius = forward ? 42 : 30;
          const endRadius = forward ? 30 : 42;
          const start = {
            x: startCenter.x + ux * startRadius,
            y: startCenter.y + uy * startRadius,
          };
          const end = {
            x: endCenter.x - ux * (endRadius + 4),
            y: endCenter.y - uy * (endRadius + 4),
          };
          const midX = (start.x + end.x) / 2;
          const midY = (start.y + end.y) / 2;
          const laneOffset = (index % 3 - 1) * 13;
          const label = truncateLabel(relation.relationType || '关联', 8);
          const labelWidth = Math.max(44, label.length * 12 + 16);
          return (
            <g key={relation.id}>
              <line
                x1={start.x}
                y1={start.y}
                x2={end.x}
                y2={end.y}
                stroke={relation.autoPull ? 'var(--accent-primary)' : 'var(--border-strong)'}
                strokeWidth={relation.autoPull ? 2.4 : 1.6}
                strokeDasharray={relation.autoPull ? undefined : '6 5'}
                markerEnd={relation.autoPull ? 'url(#relation-arrow)' : undefined}
                className="cursor-pointer"
                onClick={() => onEditRelation(relation)}
              >
                <title>{`${relation.fromName} ──[${relation.relationType}]──▶ ${relation.toName}，点击编辑`}</title>
              </line>
              <g
                transform={`translate(${midX}, ${midY + laneOffset})`}
                className="cursor-pointer"
                onClick={() => onEditRelation(relation)}
              >
                <rect
                  x={-labelWidth / 2}
                  y={-11}
                  width={labelWidth}
                  height={22}
                  rx={11}
                  fill="var(--bg-panel)"
                  stroke={relation.autoPull ? 'var(--accent-primary)' : 'var(--border-subtle)'}
                />
                <text textAnchor="middle" dominantBaseline="central" fontSize="10.5" fill="var(--text-secondary)">
                  {label}
                </text>
              </g>
            </g>
          );
        })}

        <g filter="url(#node-shadow)">
          <circle cx={CENTER.x} cy={CENTER.y} r={42} fill="var(--accent-primary)" />
          <text x={CENTER.x} y={CENTER.y - 2} textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--accent-primary-contrast)">
            {truncateLabel(focusName, 7)}
          </text>
          <text x={CENTER.x} y={CENTER.y + 16} textAnchor="middle" fontSize="10" fill="rgba(255,255,255,.82)">
            当前人物
          </text>
        </g>

        {model.visibleNeighbors.map((name) => {
          const position = model.positions.get(name)!;
          const hasAuto = model.linked.some(
            (relation) => relation.autoPull && (relation.fromName === name || relation.toName === name),
          );
          return (
            <g
              key={name}
              transform={`translate(${position.x}, ${position.y})`}
              className="cursor-pointer"
              onClick={() => onFocusNameChange(name)}
            >
              <title>{`${name}：${getShortHook(name) || '暂无简介'}，点击切换为圆心`}</title>
              <circle r={30} fill="var(--bg-panel)" stroke={hasAuto ? 'var(--accent-primary)' : 'var(--border-strong)'} strokeWidth={hasAuto ? 2.5 : 1.5} filter="url(#node-shadow)" />
              <text textAnchor="middle" y={4} fontSize="11.5" fontWeight="600" fill="var(--text-main)">
                {truncateLabel(name, 7)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};
