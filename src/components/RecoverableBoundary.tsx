import { Component, type PropsWithChildren, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { StartupErrorScreen } from '@/components/StartupErrorScreen';

type ErrorUtils = { getGlobalHandler: () => (error: Error, fatal?: boolean) => void; setGlobalHandler: (handler: (error: Error, fatal?: boolean) => void) => void };
type Props = PropsWithChildren<{ global?: boolean; fallback?: (retry: () => void) => ReactNode }>;

// Raw exceptions are deliberately neither displayed nor logged here.
export class RecoverableBoundary extends Component<Props, { failed: boolean; generation: number }> {
  state = { failed: false, generation: 0 };
  private cleanup?: () => void;
  static getDerivedStateFromError() { return { failed: true }; }
  private fail = () => { this.setState({ failed: true }); };
  private retry = () => { this.setState(({ generation }) => ({ failed: false, generation: generation + 1 })); };
  componentDidMount() {
    if (!this.props.global) return;
    const utils = Platform.OS === 'web' ? undefined : (globalThis as typeof globalThis & { ErrorUtils?: ErrorUtils }).ErrorUtils;
    const previous = utils?.getGlobalHandler();
    utils?.setGlobalHandler(this.fail);
    const onError = (event: ErrorEvent) => {
      if (!event.error) return;
      event.preventDefault(); this.fail();
    };
    const onRejection = (event: PromiseRejectionEvent) => { event.preventDefault(); this.fail(); };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('error', onError);
      window.addEventListener('unhandledrejection', onRejection);
    }
    this.cleanup = () => {
      if (previous) utils?.setGlobalHandler(previous);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('error', onError);
        window.removeEventListener('unhandledrejection', onRejection);
      }
    };
  }
  componentWillUnmount() { this.cleanup?.(); }
  render() {
    if (this.state.failed) return this.props.fallback?.(this.retry) ?? <StartupErrorScreen onRetry={this.retry} />;
    return <Remount key={this.state.generation}>{this.props.children}</Remount>;
  }
}
function Remount({ children }: PropsWithChildren) { return children; }
