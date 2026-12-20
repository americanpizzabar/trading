import { Component, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode; label?: string }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override render() {
    if (this.state.error) {
      return (
        <div className="empty">
          <div>{this.props.label ?? 'パネル'}の表示中にエラーが発生しました。</div>
          <div className="dim" style={{ margin: '6px 0', fontSize: 11 }}>
            {this.state.error.message}
          </div>
          <button className="btn" onClick={() => this.setState({ error: null })}>
            再試行
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
