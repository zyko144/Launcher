import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/space-grotesk/latin-500.css';
import '@fontsource/space-grotesk/latin-700.css';
import './styles.css';
import App from './App.jsx';

class Guard extends React.Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { try { window.pulse && window.pulse.logError && window.pulse.logError(String(err && err.stack || err) + '\n' + (info && info.componentStack || '')); } catch {} }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="crash"><div className="glass">
        <h2 style={{ marginTop: 0 }}>Oups, un écran a planté</h2>
        <p style={{ color: 'var(--muted)' }}>Envoie ce message à Claude pour qu'il corrige :</p>
        <pre>{String(this.state.err && (this.state.err.stack || this.state.err.message) || this.state.err)}</pre>
        <button className="btn-play" onClick={() => this.setState({ err: null })}>Revenir</button>
      </div></div>
    );
  }
}

createRoot(document.getElementById('root')).render(<Guard><App /></Guard>);
