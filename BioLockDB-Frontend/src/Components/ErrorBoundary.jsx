import { Component } from "react";

/** Catches rendering errors so one broken view does not blank the whole application. */
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(previous) {
    if (previous.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <div className="alert alert--danger" role="alert">
          <div>
            <strong className="alert-title">This page failed to display</strong>
            <p>Reload the page to try again. If the problem continues, contact your administrator.</p>
            <button className="btn btn-secondary btn-sm" style={{ marginTop: 12 }} onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
