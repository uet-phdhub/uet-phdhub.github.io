import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button, Panel } from '../shared/ui';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Đã xảy ra lỗi hiển thị ngoài ý muốn.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[AppErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="py-12 max-w-lg mx-auto">
          <Panel className="p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle size={20} className="text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <h2 className="font-display text-base font-semibold text-slate-900">Không thể hiển thị trang này</h2>
                <p className="text-xs text-slate-600 leading-relaxed">{this.state.message}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                leadingIcon={<RefreshCw size={13} />}
                onClick={() => window.location.reload()}
              >
                Tải lại trang
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  window.location.hash = '#/';
                }}
              >
                Về Tổng quan
              </Button>
            </div>
          </Panel>
        </div>
      );
    }
    return this.props.children;
  }
}
