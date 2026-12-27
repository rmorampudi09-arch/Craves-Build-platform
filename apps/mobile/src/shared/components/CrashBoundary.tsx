import React from 'react';
import {captureException} from '../../core/observability/observability';

type Props = {children: React.ReactNode; fallback: (retry: () => void) => React.ReactNode};

/** A render crash below this shows `fallback` instead of closing the app; its retry draws the screens again from scratch. */
export class CrashBoundary extends React.Component<Props, {crashed: boolean}> {
  state = {crashed: false};

  static getDerivedStateFromError() {
    return {crashed: true};
  }

  componentDidCatch(error: Error) {
    captureException(error, 'render_crash');
  }

  render() {
    return this.state.crashed ? this.props.fallback(() => this.setState({crashed: false})) : this.props.children;
  }
}
