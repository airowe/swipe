import { Component, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { SwipeImpl } from './types';

type BoundaryProps = {
  onError: (error: Error) => void;
  children: ReactNode;
};

type BoundaryState = { failed: boolean };

class ProbeBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    this.props.onError(error);
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

function ProbeRunner({
  impl,
  props,
}: {
  impl: SwipeImpl;
  props: Record<string, unknown>;
}): ReactNode {
  return impl(props) as ReactNode;
}

// Reports on its second commit. Effects run after the first one, so a version
// that throws in an effect, or in the render an effect asks for, has reached the
// error boundary by then.
function ProbeSettled({ onSettled }: { onSettled: () => void }): ReactNode {
  const [effectsRan, setEffectsRan] = useState(false);
  useEffect(() => {
    if (effectsRan) onSettled();
    else setEffectsRan(true);
  }, [effectsRan, onSettled]);
  return null;
}

type VersionProbeProps = {
  impl: SwipeImpl;
  props: Record<string, unknown>;
  onResult: (ok: boolean) => void;
};

// Renders a candidate version offscreen through an error boundary so a version
// that throws is dropped before it reaches the live component.
export function VersionProbe({ impl, props, onResult }: VersionProbeProps) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.hidden}
    >
      <ProbeBoundary onError={() => onResult(false)}>
        <ProbeRunner impl={impl} props={props} />
      </ProbeBoundary>
      <ProbeSettled onSettled={() => onResult(true)} />
    </View>
  );
}

const styles = StyleSheet.create({
  hidden: {
    position: 'absolute',
    width: 0,
    height: 0,
    overflow: 'hidden',
    opacity: 0,
    left: -10000,
    top: -10000,
  },
});
