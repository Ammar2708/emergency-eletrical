import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { colors } from '@/config/theme';
import { photoCaptureTime } from '@/lib/photoStamp';
import { logPhotoStatus, PhotoError, PHOTO_UPDATE_MESSAGE, photoErrorText } from '@/lib/photoStatus';
import { loadTaskPhotoPreview } from '@/lib/taskPhotoPreview';
import { PHOTO_LINK_SECONDS, signedPhotoUrl } from '@/lib/taskPhotos';
import { useForeground } from '@/lib/useForeground';
import type { TaskPhoto } from '@/types/tasks';

export function PhotoThumbnail({ photo, number, onOpen, full = false }: { photo: TaskPhoto; number?: string; onOpen?: () => void; full?: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<{ uri: string; expires: number } | PhotoError | null>(null);
  const foreground = useForeground();
  const { height } = useWindowDimensions();
  useEffect(() => {
    const controller = new AbortController();
    let dispose = () => {};
    const expires = Date.now() + PHOTO_LINK_SECONDS * 1000;
    void signedPhotoUrl(photo.storage_path).then((url) => {
      controller.signal.throwIfAborted();
      return loadTaskPhotoPreview(url, controller.signal);
    }).then(
      (result) => {
        if (controller.signal.aborted) { result.dispose(); return; }
        dispose = result.dispose;
        setPreview({ uri: result.uri, expires });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const issue = error instanceof PhotoError ? error : new PhotoError('Saved', 'PREVIEW_URL', 'The preview could not be opened.');
        logPhotoStatus('Saved', 'failed', issue.code);
        setPreview(issue);
      },
    );
    return () => { controller.abort(); dispose(); };
  }, [photo.storage_path, attempt]);
  useEffect(() => {
    if (!preview || preview instanceof PhotoError || !foreground) return;
    const timer = setTimeout(() => setAttempt((value) => value + 1), Math.max(0, preview.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [foreground, preview]);

  const type = photo.type.toUpperCase();
  const image = preview && !(preview instanceof PhotoError) ? <Image key={preview.uri} source={{ uri: preview.uri }}
    accessibilityLabel={`${type} task photo`} style={full ? [styles.photo, { height: height * 0.65, aspectRatio: undefined }] : styles.photo}
    resizeMode={full ? 'contain' : 'cover'} onError={() => {
      logPhotoStatus('Saved', 'failed', 'PREVIEW_IMAGE');
      setPreview((current) => current === preview ? new PhotoError('Saved', 'PREVIEW_IMAGE', 'The preview image could not be opened.') : current);
    }} /> : null;
  return <View style={{ gap: 6 }}>
    {preview instanceof PhotoError ? <>
      <Feedback message={preview.message === PHOTO_UPDATE_MESSAGE ? photoErrorText(preview) :
        `Saved: The ${type} photo preview could not be loaded. (${preview.code})`} />
      <Button compact secondary label={`Retry ${type} photo preview`} onPress={() => { setPreview(null); setAttempt((value) => value + 1); }} />
    </> : image ? onOpen ? <Pressable accessibilityRole="button" accessibilityLabel={`Open ${number}`} onPress={onOpen}>{image}</Pressable> : image
      : <Text role="status" style={ownerStyles.subtitle}>Loading {type} photo…</Text>}
    {number && <Text style={ownerStyles.subtitle}>{number}</Text>}
    <Text style={ownerStyles.subtitle}>{photo.capture_id && photo.captured_at
      ? `Captured ${photoCaptureTime(photo.captured_at)}${photo.capture_time_estimated ? ' (estimated)' : ''} · Source: camera` : 'Legacy photo: capture time was not recorded.'}</Text>
  </View>;
}

const styles = StyleSheet.create({
  photo: { width: '100%', aspectRatio: 1.25, backgroundColor: colors.mutedSurface, borderRadius: 12 },
});
