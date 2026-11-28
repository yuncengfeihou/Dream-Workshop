import React, { useEffect, useRef, useState } from 'react';

interface Props {
  url: string | null;
  backdropBlur: number;
  backdropDim: number;
  className?: string;
}

/**
 * 共用背景图渲染器：双槽预加载 + 平滑交叉淡入淡出
 */
export const AmbientBackdrop: React.FC<Props> = React.memo(({
  url,
  backdropBlur,
  backdropDim,
  className = 'df-play-ambience',
}) => {
  const [bgSlots, setBgSlots] = useState<[string | null, string | null]>([null, null]);
  const [bgActive, setBgActive] = useState<0 | 1>(0);
  const bgActiveRef = useRef<0 | 1>(0);
  const bgUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if ((url || null) === bgUrlRef.current) return;
    if (!url) {
      bgUrlRef.current = null;
      setBgSlots([null, null]);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const next = bgActiveRef.current === 0 ? 1 : 0;
      bgActiveRef.current = next;
      setBgSlots((prev) => {
        const copy: [string | null, string | null] = [...prev];
        copy[next] = url;
        return copy;
      });
      setBgActive(next);
      bgUrlRef.current = url;
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!url) return null;

  const blurStyle = backdropBlur > 0 ? `blur(${backdropBlur}px)` : undefined;
  const scaleStyle = backdropBlur > 0 ? 'scale(1.04)' : undefined;

  return (
    <div className={className} aria-hidden>
      <div
        className="df-ambience-layer"
        style={{
          backgroundImage: bgSlots[0] ? `url("${bgSlots[0]}")` : 'none',
          opacity: bgActive === 0 && bgSlots[0] ? 1 : 0,
          filter: blurStyle,
          transform: scaleStyle,
        }}
      />
      <div
        className="df-ambience-layer"
        style={{
          backgroundImage: bgSlots[1] ? `url("${bgSlots[1]}")` : 'none',
          opacity: bgActive === 1 && bgSlots[1] ? 1 : 0,
          filter: blurStyle,
          transform: scaleStyle,
        }}
      />
      <div
        className="df-ambience-shade"
        style={{ background: `rgba(0, 0, 0, ${Math.max(0, Math.min(90, backdropDim)) / 100})` }}
      />
    </div>
  );
});
