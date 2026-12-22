import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import 'lxgw-wenkai-screen-webfont/lxgwwenkaiscreen.css';
import { App } from './App.js';
import { AuthGate } from './components/AuthGate.js';
import { clientLog, installClientLogger } from './logger.js';
import './styles.css';

installClientLogger();

class RootErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    clientLog('error', 'react.render_crash', error.message, {
      stack: error.stack,
      componentStack: info.componentStack,
    });
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 24, fontFamily: 'sans-serif', color: '#e06c75', background: '#0f1116', height: '100%' }}>
        <h3>界面渲染崩溃（已写入日志 logs/）</h3>
        <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{this.state.error.message}</pre>
        <button type="button" onClick={() => location.reload()} style={{ padding: '6px 14px' }}>
          重新加载
        </button>
      </div>
    );
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RootErrorBoundary>
      <AuthGate>
        {({ authRequired, onLogout }) => <App authRequired={authRequired} onLogout={onLogout} />}
      </AuthGate>
    </RootErrorBoundary>
  </React.StrictMode>,
);
