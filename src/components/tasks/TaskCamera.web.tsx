import { useEffect, useRef, useState } from 'react';
import { Image, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { PhotoFailure } from '@/components/tasks/PhotoFailure';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { colors } from '@/config/theme';
import { usePhotoQueue } from '@/lib/PhotoQueueProvider';
import { photoCaptureMetadata, type PreparedPhoto } from '@/lib/photoCapture';
import { photoDimensions, photoStampLines } from '@/lib/photoStamp';
import { COMPANY_LOGO_DATA_URI } from '@/config/companyLogoData';
import { logPhotoFailure } from '@/lib/photoDiagnostics';
import { logPhotoStatus, PhotoError, photoDeadline, type PhotoStep } from '@/lib/photoStatus';
import type { TaskCameraProps } from './TaskCamera.types';

const CAMERA_HELP = 'Allow Camera for this site in Safari website settings or Chrome Site settings, then try again.';
const CAMERA_STEPS: PhotoStep[] = ['Camera permission', 'Camera started', 'Photo captured', 'Capture ticket', 'Uploading', 'Saved'];
let cameraReserved = false;
let activeCamera: { media: MediaStream; unlock?: () => void } | null = null;

function releaseStream(media: MediaStream) {
  media.getTracks().forEach((track) => track.stop());
  if (activeCamera?.media === media) {
    activeCamera.unlock?.();
    activeCamera = null;
    cameraReserved = false;
  }
}

const cameraBusy = () => new PhotoError('Camera permission', 'CAMERA_BUSY',
  'Close the other camera or respond to the open permission prompt, then try again.');

function reserveAcrossTabs() {
  if (!navigator.locks) return Promise.resolve(undefined);
  return new Promise<() => void>((resolve, reject) => {
    void navigator.locks.request('workforce-task-camera', { ifAvailable: true }, (lock) => {
      if (!lock) { reject(cameraBusy()); return; }
      return new Promise<void>((release) => resolve(release));
    }).catch(reject);
  });
}

async function requestStream(signal: AbortSignal) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new PhotoError('Camera permission', 'CAMERA_UNAVAILABLE', `Open this app on http://localhost or HTTPS. ${CAMERA_HELP}`);
  }
  if (cameraReserved) throw cameraBusy();
  cameraReserved = true;
  let unlock: (() => void) | undefined;
  try {
    unlock = await reserveAcrossTabs();
    if (signal.aborted) throw new PhotoError('Camera permission', 'CANCELLED', 'Camera access was cancelled.');
    const media = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 2400 }, height: { ideal: 1800 } }, audio: false,
    });
    if (signal.aborted) releaseStream(media);
    else activeCamera = { media, unlock };
    return media;
  } finally {
    if (!activeCamera) { unlock?.(); cameraReserved = false; }
  }
}

async function showVideo(video: HTMLVideoElement, media: MediaStream, signal: AbortSignal) {
  video.playsInline = true;
  video.muted = true;
  video.srcObject = media;
  await new Promise<void>((resolve, reject) => {
    const events = ['loadeddata', 'playing', 'resize'];
    let playing = false;
    const clean = () => {
      events.forEach((event) => video.removeEventListener(event, ready));
      video.removeEventListener('error', failed);
      signal.removeEventListener('abort', failed);
    };
    const ready = () => {
      if (!playing || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
      clean();
      resolve();
    };
    const failed = () => {
      clean();
      reject(new PhotoError('Camera started', 'VIDEO_PLAYBACK', 'The camera opened, but the preview could not play. Try again.'));
    };
    events.forEach((event) => video.addEventListener(event, ready));
    video.addEventListener('error', failed);
    signal.addEventListener('abort', failed, { once: true });
    try { void video.play().then(() => { playing = true; ready(); }, failed); }
    catch { failed(); }
  });
}

async function paintStamp(canvas: HTMLCanvasElement, lines: string[]) {
  const context = canvas.getContext('2d');
  if (!context) throw new PhotoError('Processing', 'CANVAS_UNAVAILABLE', 'The photo stamp could not be drawn. Retake the photo.');
  const fontSize = Math.max(12, Math.round(canvas.width * 0.018));
  const padding = Math.max(8, Math.round(canvas.width * 0.012));
  const lineHeight = Math.round(fontSize * 1.3);
  const footerHeight = lineHeight * lines.length + padding * 2;
  const top = Math.max(0, canvas.height - footerHeight);
  const logo = new window.Image();
  logo.src = COMPANY_LOGO_DATA_URI;
  const logoLoaded = await logo.decode().then(() => true, () => false);
  const logoSize = logoLoaded ? lineHeight * 3 : 0;
  const textWidth = canvas.width - padding * (logoLoaded ? 3 : 2) - logoSize;
  context.fillStyle = 'rgba(18, 33, 58, 0.90)'; context.fillRect(0, top, canvas.width, footerHeight);
  if (logoLoaded) context.drawImage(logo, canvas.width - padding - logoSize, top + (footerHeight - logoSize) / 2, logoSize, logoSize);
  context.textBaseline = 'top';
  lines.forEach((line, index) => {
    let size = fontSize;
    const font = () => `${index === 0 ? 'bold ' : ''}${size}px sans-serif`;
    context.font = font();
    while (context.measureText(line).width > textWidth && size > 8) { size--; context.font = font(); }
    context.fillStyle = index === 0 ? '#F5B82E' : '#FFFFFF';
    context.fillText(line, padding, top + padding + index * lineHeight, textWidth);
  });
}

async function jpeg(canvas: HTMLCanvasElement, maxBytes: number): Promise<Blob> {
  for (const quality of [0.82, 0.65, 0.5]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.type !== 'image/jpeg') throw new PhotoError('Processing', 'JPEG_ENCODE', 'The photo could not be compressed. Retake it.');
    if (blob.size && blob.size <= maxBytes) return blob;
  }
  throw new PhotoError('Processing', 'TOO_LARGE', 'The captured photo is too large. Retake it with a simpler scene.');
}

export function TaskCamera({ taskId, employeeId, type, settings, onUse, onClose, canAddAnother, uploadStatus }: TaskCameraProps) {
  const queue = usePhotoQueue();
  const [phase, setPhase] = useState<'idle' | 'starting' | 'live' | 'processing' | 'review' | 'accepted'>('idle');
  const [using, setUsing] = useState(false);
  const [review, setReview] = useState<{ uri: string; width: number; height: number; capture?: PreparedPhoto['capture'] } | null>(null);
  const [error, setError] = useState<PhotoError | null>(null);
  const [status, setStatus] = useState({ step: 'Camera permission' as PhotoStep, message: 'Select Start camera and allow access.' });
  const [completed, setCompleted] = useState<PhotoStep[]>([]);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const selected = useRef<PreparedPhoto | null>(null);
  const alive = useRef(true);
  const epoch = useRef(0);
  const locked = useRef(false);
  const starting = useRef(false);
  const controller = useRef<AbortController | null>(null);

  function stopStream() {
    if (stream.current) releaseStream(stream.current);
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }
  function complete(step: PhotoStep) {
    setCompleted((current) => current.includes(step) ? current : [...current, step]);
    logPhotoStatus(step, 'done');
  }
  function report(step: PhotoStep, message: string, state: 'working' | 'done') {
    setStatus({ step, message });
    if (state === 'done') complete(step);
    else logPhotoStatus(step, state);
  }
  function reportFailure(failure: PhotoError) {
    setError(failure);
    logPhotoFailure(failure);
  }
  useEffect(() => {
    alive.current = true;
    const stop = () => {
      if (!starting.current && !stream.current) return;
      epoch.current++; controller.current?.abort(); stopStream(); locked.current = false; starting.current = false;
      if (alive.current) {
        setPhase('idle');
        reportFailure(new PhotoError('Camera started', 'CAMERA_PAUSED', 'The camera paused when this tab was hidden. Start it again.'));
      }
    };
    const visibility = () => { if (document.hidden) stop(); };
    window.addEventListener('pagehide', stop); document.addEventListener('visibilitychange', visibility);
    return () => {
      alive.current = false; controller.current?.abort(); stopStream();
      if (selected.current) URL.revokeObjectURL(selected.current.uri);
      window.removeEventListener('pagehide', stop); document.removeEventListener('visibilitychange', visibility);
    };
  }, []);

  async function start() {
    if (starting.current || (locked.current && !review)) return;
    const generation = ++epoch.current;
    controller.current?.abort();
    const action = new AbortController();
    controller.current = action;
    locked.current = true; starting.current = true; setError(null); setCompleted([]); setPhase('starting');
    if (selected.current) URL.revokeObjectURL(selected.current.uri);
    selected.current = null; setReview(null); stopStream();
    let step: PhotoStep = 'Camera permission';
    try {
      report(step, 'Waiting for browser camera access.', 'working');
      const media = await photoDeadline(requestStream, 20_000, new PhotoError(step, 'CAMERA_PERMISSION_TIMEOUT',
        `The browser did not answer the camera request. ${CAMERA_HELP}`), action.signal);
      if (!alive.current || generation !== epoch.current) { releaseStream(media); return; }
      stream.current = media;
      complete(step);
      step = 'Camera started';
      report(step, 'Waiting for the live preview.', 'working');
      const preview = video.current;
      if (!preview) throw new PhotoError(step, 'VIDEO_MISSING', 'The camera preview could not open. Try again.');
      const videoTrack = media.getVideoTracks()[0];
      if (videoTrack?.readyState !== 'live') throw new PhotoError(step, 'CAMERA_ENDED', 'The camera disconnected. Start it again.');
      videoTrack.addEventListener('ended', () => {
        if (!alive.current || stream.current !== media) return;
        epoch.current++; action.abort(); stopStream(); locked.current = false; starting.current = false;
        setPhase('idle');
        reportFailure(new PhotoError('Camera started', 'CAMERA_ENDED', 'The camera disconnected. Start it again.'));
      }, { once: true });
      await photoDeadline((signal) => showVideo(preview, media, signal), 8_000, new PhotoError(step, 'VIDEO_TIMEOUT',
        'The camera opened but did not produce a video frame. Close other camera apps and try again.'), action.signal);
      if (alive.current && generation === epoch.current) {
        setPhase('live');
        report(step, 'The live preview is ready.', 'done');
      }
    } catch (cause) {
      if (!alive.current || generation !== epoch.current) return;
      stopStream();
      setPhase('idle');
      const name = cause instanceof DOMException ? cause.name : '';
      reportFailure(cause instanceof PhotoError ? cause : name === 'NotAllowedError' || name === 'SecurityError'
        ? new PhotoError(step, 'CAMERA_DENIED', `Camera access was blocked. ${CAMERA_HELP}`)
        : new PhotoError(step, name === 'NotFoundError' ? 'CAMERA_NOT_FOUND' : 'CAMERA_START_FAILED',
          `The camera could not start. Connect a camera or close any other app using it. ${CAMERA_HELP}`));
    } finally {
      if (generation === epoch.current) { locked.current = false; starting.current = false; }
    }
  }

  async function capture() {
    if (locked.current || phase !== 'live') return;
    locked.current = true; setError(null); setPhase('processing');
    const generation = ++epoch.current;
    const action = new AbortController();
    controller.current = action;
    let step: PhotoStep = 'Photo captured';
    let hasPreview = false;
    try {
      report(step, 'Taking a frame from the camera.', 'working');
      const live = video.current;
      if (!live || live.readyState < 2 || !live.videoWidth || !live.videoHeight) {
        throw new PhotoError(step, 'FRAME_UNAVAILABLE', 'The camera frame was unavailable. Start the camera and try again.');
      }
      const size = photoDimensions(live.videoWidth, live.videoHeight);
      const canvas = document.createElement('canvas'); canvas.width = size.width; canvas.height = size.height;
      const context = canvas.getContext('2d');
      if (!context) throw new PhotoError(step, 'CANVAS_UNAVAILABLE', 'The camera image could not be captured. Try again.');
      context.drawImage(live, 0, 0, canvas.width, canvas.height);
      stopStream();
      setReview({ uri: canvas.toDataURL('image/jpeg'), width: canvas.width, height: canvas.height });
      hasPreview = true;
      setPhase('review');
      complete(step);
      step = 'Capture ticket';
      report(step, 'Confirming the capture time and checking GPS.', 'working');
      const details = await photoCaptureMetadata(taskId, type, employeeId, settings, action.signal);
      if (!alive.current || generation !== epoch.current) return;
      if (!details.offline) complete(step);
      step = 'Photo captured';
      report(step, 'Stamping and compressing the photo.', 'working');
      step = 'Processing';
      const [blob, bytes] = await photoDeadline(async () => {
        await paintStamp(canvas, photoStampLines(details));
        const blob = await jpeg(canvas, settings.max_bytes);
        return [blob, await blob.arrayBuffer()] as const;
      }, 10_000, new PhotoError(step, 'JPEG_TIMEOUT', 'Photo compression took too long. Retake the photo.'), action.signal);
      if (!alive.current || generation !== epoch.current) return;
      const prepared = { uri: URL.createObjectURL(blob), source: bytes, width: canvas.width, height: canvas.height, capture: details };
      selected.current = prepared; setReview(prepared); setPhase('review');
      report('Capture ticket', details.offline ? 'Prepared offline. Use photo to queue it.' : 'Ready. Select Use photo to upload.',
        details.offline ? 'working' : 'done');
    } catch (cause) {
      if (alive.current && generation === epoch.current) {
        stopStream();
        setPhase(hasPreview ? 'review' : 'idle');
        reportFailure(cause instanceof PhotoError ? cause : new PhotoError(step, 'PHOTO_CAPTURE_FAILED', 'The photo could not be prepared. Retake it.'));
      }
    } finally { if (generation === epoch.current) locked.current = false; }
  }

  async function accept() {
    if (locked.current || !selected.current) return;
    locked.current = true;
    setUsing(true);
    setError(null);
    report('Uploading', 'Saving the photo to the upload queue.', 'working');
    try {
      await onUse(selected.current);
      if (alive.current) setPhase('accepted');
    } catch (cause) {
      if (alive.current) reportFailure(cause instanceof PhotoError ? cause :
        new PhotoError('Uploading', 'QUEUE_WRITE', 'The photo could not be added to the upload queue. Try again.'));
    } finally {
      locked.current = false;
      if (alive.current) setUsing(false);
    }
  }

  function close() {
    epoch.current++; controller.current?.abort(); stopStream(); onClose();
  }

  const captureId = review?.capture?.capture_id;
  const saved = Boolean(phase === 'accepted' && captureId && queue?.finished.has(captureId));
  const progress = phase === 'accepted' && queue?.progress?.id === captureId ? queue?.progress : null;
  const queued = phase === 'accepted' ? queue?.entries.find((item) => item.capture.capture_id === captureId) : null;
  const current = phase === 'accepted' ? progress?.step === 'Registering' ? 'Saved' : progress?.step ?? 'Uploading' : status.step;
  const failedStep = error?.step ?? queued?.failure?.step;
  const failure = failedStep === 'Registering' ? 'Saved' : failedStep;

  return <Modal visible animationType="slide" onRequestClose={close}>
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View role="dialog" accessibilityLabel="Live task camera" style={styles.content}>
        <Text role="heading" style={ownerStyles.title}>Take {type.toUpperCase()} photo</Text>
        <Text style={ownerStyles.subtitle}>Use the live camera. Capture time comes from the server; GPS is requested when you press Capture photo.</Text>
        <View accessibilityLabel="Photo progress" style={styles.steps}>
          {CAMERA_STEPS.map((step) => {
            const done = completed.includes(step) || (step === 'Saved' && saved) ||
              (step === 'Uploading' && (saved || queued?.transferred || ((progress?.step === 'Saved' || progress?.step === 'Registering') && progress.percent === 100)));
            const state = failure === step ? 'Failed' : done ? 'Done' : !failure && current === step ? 'Current' : 'Waiting';
            return <Text key={step} style={state === 'Failed' ? ownerStyles.error : ownerStyles.subtitle}>{step} · {state}</Text>;
          })}
        </View>
        <video ref={video} aria-label="Live camera view" autoPlay playsInline muted disablePictureInPicture
          style={{ display: phase === 'live' || phase === 'starting' ? 'block' : 'none', width: '100%', maxHeight: '55vh', minHeight: 200, background: '#000', objectFit: 'contain' }} />
        {review && <Image accessibilityLabel="Captured photo preview" source={{ uri: review.uri }} style={{ width: '100%', aspectRatio: review.width / review.height }} resizeMode="contain"
          onError={() => reportFailure(new PhotoError('Processing', 'CAPTURE_PREVIEW', 'The photo preview could not be loaded. Retake the photo.'))} />}
        {review?.capture?.capture_lat === null && <Text role="alert" style={ownerStyles.error}>Location unavailable. The photo is flagged and can still be used.</Text>}
        {error ? <PhotoFailure error={error} /> : phase !== 'accepted' &&
          <Text role="status" style={ownerStyles.subtitle}>{status.step}: {status.message}</Text>}
        {(phase === 'idle' || phase === 'starting') && <Button label={error ? 'Try camera again' : 'Start camera'} loading={phase === 'starting'} onPress={() => void start()} />}
        {phase === 'live' && <Button label="Capture photo" onPress={() => void capture()} />}
        {review && phase === 'review' && <><Button secondary label="Retake" disabled={using} onPress={() => void start()} />
          <Button label="Use photo" loading={using} disabled={!review.capture} onPress={() => void accept()} /></>}
        {phase === 'accepted' && <>{uploadStatus(captureId)}<Button label="Add another photo" disabled={!canAddAnother} onPress={() => void start()} /></>}
        <Button secondary label={phase === 'accepted' ? 'Done' : 'Close camera'} onPress={close} />
      </View>
    </ScrollView>
  </Modal>;
}
const styles = StyleSheet.create({
  screen: { flexGrow: 1, backgroundColor: colors.background, padding: 20, paddingTop: 32, paddingBottom: 40 },
  content: { width: '100%', maxWidth: 720, alignSelf: 'center', gap: 16 },
  steps: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 4 },
});
