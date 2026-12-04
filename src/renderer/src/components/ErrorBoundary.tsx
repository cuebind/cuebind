import { Component, type ErrorInfo, type ReactNode } from 'react'

/** Last line of defence: a bug in the UI shows a friendly screen instead of a blank window. Jobs keep running in the main process. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('UI error', error, info.componentStack) }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="crash">
        <h1>Something went wrong</h1>
        <p className="muted">Cuebind hit an unexpected problem. Any jobs already in the queue keep running.</p>
        <button className="btn primary" onClick={() => window.location.reload()}>Reload Cuebind</button>
        <details>
          <summary className="muted small">Technical details</summary>
          <pre className="mono block">{this.state.error.stack ?? this.state.error.message}</pre>
        </details>
      </div>
    )
  }
}
