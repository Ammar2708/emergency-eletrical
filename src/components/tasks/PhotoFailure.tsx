import { useState } from 'react';
import { setStringAsync } from 'expo-clipboard';
import { Text } from 'react-native';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { photoDiagnostics } from '@/lib/photoDiagnostics';
import { photoErrorText, type PhotoFailureRecord } from '@/lib/photoStatus';

export function PhotoFailure({ error }: { error: PhotoFailureRecord }) {
  const [copy, setCopy] = useState<{ error: PhotoFailureRecord; ok: boolean }>();
  return <>
    <Feedback message={photoErrorText(error)} />
    <Button compact secondary label="Copy details" onPress={() => {
      void setStringAsync(JSON.stringify(photoDiagnostics(error), null, 2))
        .then((ok) => setCopy({ error, ok }), () => setCopy({ error, ok: false }));
    }} />
    {copy?.error === error && <Text role="status" style={ownerStyles.subtitle}>
      {copy.ok ? 'Details copied.' : 'Could not copy details. Try again.'}
    </Text>}
  </>;
}
