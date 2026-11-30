import type { ReactNode } from 'react';
import type { CaptureSettings, PreparedPhoto } from '@/lib/photoCapture';
import type { PhotoType } from '@/types/tasks';
export type TaskCameraProps = {
  taskId: string; employeeId: string; type: PhotoType; settings: CaptureSettings;
  onUse: (photo: PreparedPhoto) => Promise<void>; onClose: () => void;
  canAddAnother: boolean; uploadStatus: (captureId?: string) => ReactNode;
  resumeId?: string;
};
