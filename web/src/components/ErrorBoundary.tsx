import { Component, type ReactNode } from "react";

/** One broken component never blanks the whole page: show a calm recovery card instead. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error("[ui]", error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="app"><main className="wrap main narrow">
        <div className="state state-danger" role="alert">
          <div><b>Something went wrong on this page.</b><div className="muted">Your request, if any, is safe on the server.</div>
            <div className="state-act"><button className="btn btn-primary btn-sm" onClick={() => location.reload()}>Reload</button><a className="btn btn-ghost btn-sm" href="/">Home</a></div></div>
        </div>
      </main></div>
    );
  }
}
