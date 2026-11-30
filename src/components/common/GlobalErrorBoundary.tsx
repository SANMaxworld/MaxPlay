import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Home, Copy, Check, ChevronDown, ChevronUp } from 'lucide-react';

interface Props {
  children: ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
  isSubView?: boolean;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  showDetails: boolean;
  copied: boolean;
}

export class GlobalErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
  }

  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
    showDetails: false,
    copied: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[GlobalErrorBoundary] Uncaught render error in view:', error, errorInfo);
    this.setState({ errorInfo });
    try {
      sessionStorage.setItem(
        'MAXPLAY_LAST_VIEW_ERROR',
        JSON.stringify({
          message: error.message,
          stack: error.stack,
          componentStack: errorInfo.componentStack,
          time: new Date().toISOString(),
        })
      );
    } catch (_) {}
  }

  private handleReload = () => {
    try {
      if (this.props.onReset) {
        this.props.onReset();
      }
      this.setState({ hasError: false, error: null, errorInfo: null, showDetails: false });
    } catch (_) {}
    if (!this.props.isSubView) {
      window.location.reload();
    }
  };

  private handleResetToGuest = () => {
    try {
      localStorage.removeItem('maxplay_auth_user');
      sessionStorage.clear();
      this.setState({ hasError: false, error: null, errorInfo: null, showDetails: false });
    } catch (_) {}
    window.location.reload();
  };

  private handleCopyDiagnostic = () => {
    const errorText = `[MaxPlay Diagnostic Error]\nTitle: ${this.props.fallbackTitle || 'MaxPlay View Error'}\nMessage: ${this.state.error?.message || 'Unknown'}\nStack: ${this.state.error?.stack || ''}\nComponentStack: ${this.state.errorInfo?.componentStack || ''}`;
    try {
      navigator.clipboard.writeText(errorText);
      this.setState({ copied: true });
      setTimeout(() => this.setState({ copied: false }), 2500);
    } catch (_) {}
  };

  public render() {
    if (this.state.hasError) {
      const errorMessage = this.state.error?.message || 'An unexpected rendering error occurred.';
      const containerClass = this.props.isSubView
        ? 'flex h-full w-full flex-col items-center justify-center bg-[#0A0A0E] text-white p-4 select-none overflow-y-auto'
        : 'fixed inset-0 z-[999999] flex flex-col items-center justify-center bg-[#0A0A0E] text-white p-4 sm:p-6 select-none overflow-y-auto';

      return (
        <div className={containerClass}>
          <div className="relative flex w-full max-w-sm sm:max-w-md flex-col items-center rounded-3xl bg-[#14141B] p-5 sm:p-6 border border-purple-500/30 shadow-[0_10px_40px_rgba(0,0,0,0.85)] text-center my-auto">
            {/* Alert Icon */}
            <div className="flex h-13 w-13 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400 border border-amber-500/30 shadow-lg mb-3.5">
              <AlertTriangle className="h-6 w-6 stroke-[2.2]" />
            </div>

            <h2 className="text-lg sm:text-xl font-black text-white tracking-tight">
              {this.props.fallbackTitle || 'MaxPlay View Error'}
            </h2>
            <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed max-w-[300px]">
              MaxPlay encountered a temporary glitch while loading this view. Tap below to reload safely.
            </p>

            {/* Error Detail Pill - Full un-truncated display */}
            <div className="mt-3.5 w-full rounded-2xl bg-black/60 p-3 border border-white/10 text-left">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">
                  Diagnostic Error:
                </span>
                <button
                  type="button"
                  onClick={this.handleCopyDiagnostic}
                  className="flex items-center gap-1 text-[10px] font-bold text-zinc-400 hover:text-white transition cursor-pointer"
                >
                  {this.state.copied ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      <span className="text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] text-zinc-200 font-mono break-words whitespace-pre-wrap select-all leading-snug">
                {errorMessage}
              </p>

              {/* Collapsible Tech Stack */}
              {(this.state.error?.stack || this.state.errorInfo?.componentStack) && (
                <div className="mt-2 pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => this.setState((prev) => ({ showDetails: !prev.showDetails }))}
                    className="flex items-center gap-1 text-[10px] font-semibold text-purple-400 hover:text-purple-300 transition cursor-pointer"
                  >
                    <span>{this.state.showDetails ? 'Hide Stack' : 'Show Technical Stack'}</span>
                    {this.state.showDetails ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  </button>
                  {this.state.showDetails && (
                    <div className="mt-1.5 max-h-36 overflow-y-auto text-[9.5px] text-zinc-400 font-mono break-all whitespace-pre-wrap bg-black/40 p-2 rounded-lg border border-white/5 select-all">
                      {this.state.error?.stack}
                      {this.state.errorInfo?.componentStack}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="mt-4 flex w-full flex-col gap-2">
              <button
                type="button"
                onClick={this.handleReload}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#7C3AED] via-[#9333EA] to-[#C084FC] text-xs font-bold text-white shadow-lg shadow-purple-600/30 transition hover:brightness-110 active:scale-95 cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" />
                <span>Reload View</span>
              </button>

              <button
                type="button"
                onClick={this.handleResetToGuest}
                className="flex h-9 w-full items-center justify-center gap-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-300 border border-white/10 transition active:scale-95 cursor-pointer"
              >
                <Home className="h-3.5 w-3.5 text-zinc-400" />
                <span>Reset Session & Return Home</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
