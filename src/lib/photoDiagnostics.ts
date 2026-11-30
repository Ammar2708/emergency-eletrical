import { osVersion } from 'expo-device';
import { Platform } from 'react-native';
import { APP_VERSION } from '@/config/company';
import { photoFailureStep, type PhotoFailureRecord } from '@/lib/photoStatus';

export function photoDiagnostics(error: PhotoFailureRecord) {
  return {
    step: photoFailureStep(error.step),
    code: error.code,
    httpStatus: error.httpStatus ?? null,
    time: error.time,
    appVersion: APP_VERSION,
    androidVersion: Platform.OS === 'android' ? osVersion : null,
  };
}

export function logPhotoFailure(error: PhotoFailureRecord) {
  if (__DEV__) console.info('task_photo_failure', photoDiagnostics(error));
}
