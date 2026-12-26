import React from 'react';
import {StyleSheet, View} from 'react-native';
import {captureException} from '../../core/observability/observability';
import {colors, spacing} from '../../design/tokens';
import {TerminalState} from './LifecycleStates';

/** A screen that throws while drawing would leave a blank app; this shows a way back instead. */
export class AppErrorBoundary extends React.Component<
  {children: React.ReactNode},
  {failed: boolean}
> {
  state = {failed: false};

  static getDerivedStateFromError() {
    return {failed: true};
  }

  componentDidCatch(error: unknown) {
    captureException(error, 'render_error');
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }
    return (
      <View style={styles.root}>
        <TerminalState
          title="Something went wrong"
          description="This screen could not be shown. Try again; if it keeps happening, close the app and open it again."
          actionLabel="Try again"
          onAction={() => this.setState({failed: false})}
        />
      </View>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
    backgroundColor: colors.cream,
  },
});
