import { Component, type ErrorInfo, type ReactNode } from 'react'

/** Catches a crash in any screen, so one bad page or bad link never leaves a blank app. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('Bahi screen crashed', error, info.componentStack) }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="crash">
        <div className="crash-card">
          <div className="crash-icon" aria-hidden>!</div>
          <h1>That screen hit a problem</h1>
          <p>Your bills and stock are safe: everything is saved on this device. Go back home and try again. If it keeps happening, tell us what you were doing.</p>
          <div className="row gap wrap">
            <button className="btn primary" onClick={() => { this.setState({ error: null }); location.hash = '#/' }}>Back to home</button>
            <button className="btn" onClick={() => location.reload()}>Reload the app</button>
          </div>
          <details><summary>Technical details</summary><pre>{String(this.state.error?.stack ?? this.state.error)}</pre></details>
        </div>
      </div>
    )
  }
}
