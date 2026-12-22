import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { api, ApiHttpError } from '../api.js';

export interface AuthGateRenderProps {
  authRequired: boolean;
  onLogout: () => void;
}

interface AuthGateProps {
  children: (props: AuthGateRenderProps) => React.ReactNode;
}

type AuthPhase = 'checking' | 'locked' | 'unlocked' | 'error';

function isRetryAfterPayload(data: Record<string, unknown> | undefined): number {
  const raw = data?.retryAfterSeconds;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.ceil(raw) : 60;
}

export const AuthGate: React.FC<AuthGateProps> = ({ children }) => {
  const [phase, setPhase] = useState<AuthPhase>('checking');
  const [authRequired, setAuthRequired] = useState(false);
  const [token, setToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const cooldownTimerRef = useRef<number | null>(null);
  const phaseRef = useRef<AuthPhase>(phase);
  phaseRef.current = phase;

  const clearCooldown = useCallback(() => {
    if (cooldownTimerRef.current !== null) {
      window.clearInterval(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
    setCooldown(0);
  }, []);

  const checkSession = useCallback(async () => {
    setPhase('checking');
    setError('');
    try {
      const session = await api.getAuthSession();
      setAuthRequired(session.authRequired);
      const nextPhase: AuthPhase = session.authRequired && !session.authenticated ? 'locked' : 'unlocked';
      phaseRef.current = nextPhase;
      setPhase(nextPhase);
      if (nextPhase === 'unlocked') {
        window.dispatchEvent(new Event('df:auth-unlocked'));
      }
    } catch {
      setPhase('error');
      setError('无法连接服务端，请确认造梦工坊引擎已启动。');
    }
  }, []);

  useEffect(() => {
    void checkSession();
    return () => {
      if (cooldownTimerRef.current !== null) {
        window.clearInterval(cooldownTimerRef.current);
        cooldownTimerRef.current = null;
      }
    };
  }, [checkSession]);

  useEffect(() => {
    const onAuthRequired = () => {
      if (phaseRef.current === 'locked') return;
      phaseRef.current = 'locked';
      setAuthRequired(true);
      setPhase('locked');
      setToken('');
      clearCooldown();
      setError('登录会话已失效，请重新输入访问口令');
    };
    window.addEventListener('df:auth-required', onAuthRequired);
    return () => window.removeEventListener('df:auth-required', onAuthRequired);
  }, [clearCooldown]);

  useEffect(() => {
    if (phase !== 'locked') return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const startCooldown = useCallback((seconds: number) => {
    if (cooldownTimerRef.current !== null) {
      window.clearInterval(cooldownTimerRef.current);
    }
    setCooldown(seconds);
    cooldownTimerRef.current = window.setInterval(() => {
      setCooldown((prev) => {
        if (prev <= 1) {
          if (cooldownTimerRef.current !== null) {
            window.clearInterval(cooldownTimerRef.current);
            cooldownTimerRef.current = null;
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting || cooldown > 0) return;
    const value = token.trim();
    if (!value) {
      setError('请输入访问口令');
      inputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await api.loginAuthSession(value);
      setAuthRequired(res.authRequired);
      setToken('');
      phaseRef.current = 'unlocked';
      setPhase('unlocked');
      window.dispatchEvent(new Event('df:auth-unlocked'));
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.status === 429) {
          const retryAfter = isRetryAfterPayload(err.data);
          setError('');
          startCooldown(retryAfter);
        } else if (err.status === 401) {
          setError('访问口令不正确');
        } else if (err.status === 400) {
          setError(err.message || '请求格式不正确');
        } else {
          setError(err.message || '解锁失败，请稍后重试');
        }
      } else {
        setError('无法连接服务端，请确认造梦工坊引擎已启动。');
      }
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = useCallback(() => {
    void (async () => {
      try {
        await api.logoutAuthSession();
      } catch {
        // 即使网络失败也退回解锁界面
      }
      phaseRef.current = 'locked';
      setAuthRequired(true);
      setPhase('locked');
      setToken('');
      setError('');
      clearCooldown();
      window.dispatchEvent(new Event('df:auth-required'));
    })();
  }, [clearCooldown]);

  if (phase === 'checking') return null;

  if (phase === 'unlocked') {
    return <>{children({ authRequired, onLogout: handleLogout })}</>;
  }

  if (phase === 'error') {
    return (
      <div
        style={{
          minHeight: '100dvh',
          width: '100%',
          boxSizing: 'border-box',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px 16px',
          background: 'var(--bg-app, #0f1116)',
          color: 'var(--text-main, #eaeef5)',
        }}
      >
        <div
          role="alert"
          style={{
            width: '100%',
            maxWidth: 420,
            boxSizing: 'border-box',
            padding: '24px',
            borderRadius: 'var(--card-radius, 14px)',
            border: '1px solid var(--border-subtle, rgba(226, 232, 244, 0.075))',
            background: 'var(--bg-panel, #12151c)',
            textAlign: 'center',
          }}
        >
          <p style={{ margin: '0 0 14px', fontSize: 13, lineHeight: 1.6, color: 'var(--text-secondary, #b6bfd0)' }}>
            {error || '无法连接服务端'}
          </p>
          <button
            type="button"
            onClick={() => void checkSession()}
            style={{
              height: 38,
              padding: '0 18px',
              borderRadius: 10,
              border: '1px solid var(--border-strong, rgba(124, 150, 245, 0.34))',
              background: 'var(--accent-primary-soft, rgba(124, 150, 245, 0.13))',
              color: 'var(--accent-primary, #7c96f5)',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            重新连接
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        minHeight: '100dvh',
        width: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px 16px',
        background: 'var(--bg-app, #0f1116)',
        color: 'var(--text-main, #eaeef5)',
      }}
    >
      <form
        onSubmit={(event) => void handleSubmit(event)}
        style={{
          width: '100%',
          maxWidth: 420,
          boxSizing: 'border-box',
          padding: '28px 24px',
          borderRadius: 'var(--card-radius, 14px)',
          border: '1px solid var(--border-strong, rgba(124, 150, 245, 0.34))',
          background: 'var(--bg-panel, #12151c)',
          boxShadow: 'var(--popover-shadow, 0 14px 36px rgba(0, 0, 0, 0.48))',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, marginBottom: 20 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'var(--accent-primary-soft, rgba(124, 150, 245, 0.13))',
              color: 'var(--accent-primary, #7c96f5)',
            }}
          >
            <Lock size={20} />
          </div>
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>造梦工坊 · 访问验证</h1>
          <p
            style={{
              margin: 0,
              fontSize: 13,
              lineHeight: 1.65,
              textAlign: 'center',
              color: 'var(--text-secondary, #b6bfd0)',
            }}
          >
            此设备访问局域网内的造梦工坊需要输入访问口令。
          </p>
        </div>

        <label
          htmlFor="df-auth-token"
          style={{ display: 'block', fontSize: 12, marginBottom: 6, color: 'var(--text-secondary, #b6bfd0)' }}
        >
          访问口令
        </label>
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <input
            id="df-auth-token"
            ref={inputRef}
            type={showToken ? 'text' : 'password'}
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="current-password"
            placeholder="请输入访问口令"
            readOnly={submitting}
            aria-invalid={Boolean(error || cooldown > 0)}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              height: 42,
              padding: '0 44px 0 12px',
              borderRadius: 10,
              border: `1px solid ${error || cooldown > 0 ? 'var(--accent-danger, #e06c75)' : 'var(--border-subtle, rgba(226, 232, 244, 0.075))'}`,
              background: 'var(--bg-input, #13161e)',
              color: 'var(--text-main, #eaeef5)',
              fontSize: 14,
              opacity: submitting ? 0.72 : 1,
              outline: 'none',
            }}
          />
          <button
            type="button"
            aria-label={showToken ? '隐藏口令' : '显示口令'}
            onClick={() => setShowToken((prev) => !prev)}
            style={{
              position: 'absolute',
              right: 8,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 30,
              height: 30,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: 'none',
              background: 'transparent',
              color: 'var(--text-muted, #788296)',
              cursor: 'pointer',
            }}
          >
            {showToken ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
        </div>

        {cooldown > 0 ? (
          <div
            role="alert"
            style={{ marginTop: 10, fontSize: 12, lineHeight: 1.5, color: 'var(--accent-danger, #e06c75)' }}
          >
            {`尝试次数过多，请 ${cooldown} 秒后重试`}
          </div>
        ) : error ? (
          <div
            role="alert"
            style={{ marginTop: 10, fontSize: 12, lineHeight: 1.5, color: 'var(--accent-danger, #e06c75)' }}
          >
            {error}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting || cooldown > 0}
          style={{
            marginTop: 16,
            width: '100%',
            height: 42,
            borderRadius: 10,
            border: 'none',
            background:
              submitting || cooldown > 0
                ? 'var(--bg-elevated, #1d212c)'
                : 'var(--accent-primary, #7c96f5)',
            color:
              submitting || cooldown > 0
                ? 'var(--text-muted, #788296)'
                : 'var(--accent-primary-contrast, #0b0e17)',
            fontSize: 14,
            fontWeight: 600,
            cursor: submitting || cooldown > 0 ? 'not-allowed' : 'pointer',
          }}
        >
          {submitting ? '正在验证…' : cooldown > 0 ? `请等待 ${cooldown}s` : '解锁进入'}
        </button>
      </form>
    </div>
  );
};
