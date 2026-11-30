import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { RecoverableBoundary } from '@/components/RecoverableBoundary';

export function DeferredFeature<P extends object>({ load, featureProps, fallback, pending }: {
  load: () => Promise<{ default: ComponentType<P> }>;
  featureProps: P;
  fallback: (retry: () => void) => ReactNode;
  pending?: ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ Feature?: ComponentType<P>; failed?: boolean }>({});
  useEffect(() => {
    let active = true;
    void load().then(({ default: Feature }) => { if (active) setLoaded({ Feature }); })
      .catch(() => { if (active) setLoaded({ failed: true }); });
    return () => { active = false; };
  }, [load, attempt]);
  const retry = () => { setLoaded({}); setAttempt((value) => value + 1); };
  if (loaded.failed) return fallback(retry);
  const Feature = loaded.Feature;
  if (!Feature) return pending ?? <View style={{ padding: 24 }}><ActivityIndicator accessibilityLabel="Loading feature" /></View>;
  return <RecoverableBoundary key={attempt} fallback={() => fallback(retry)}>
    <Feature {...featureProps} />
  </RecoverableBoundary>;
}
