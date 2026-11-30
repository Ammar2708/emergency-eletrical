import type { PhotoCaptureMetadata, PhotoType } from '@/types/tasks';
import type { PhotoFailureRecord } from './photoStatus';

export const PHOTO_QUEUE_LIMIT = 20;

export type QueuedPhoto = {
  id?: string;
  employeeId?: string;
  taskId: string;
  type: PhotoType;
  capture: PhotoCaptureMetadata;
  order: number;
  state?: 'pending' | 'uploading' | 'failed' | 'uploaded';
  attempts?: number;
  failure?: PhotoFailureRecord;
  transferred?: boolean;
  registered?: boolean;
  native?: {
    phase: 'shutter' | 'review' | 'preparing' | 'ready';
    filePath?: string;
    cacheFile?: string;
    width?: number;
    height?: number;
    cacheBaseline?: string[];
    ticketPending?: boolean;
    needsTicket?: boolean;
    accepted?: boolean;
    resumePreparation?: boolean;
    maxBytes?: number;
  };
};

export const queuePhotoId = (photo: QueuedPhoto) => photo.id ?? photo.capture.capture_id;

export type PhotoQueueStorage = {
  list: (employeeId: string) => Promise<QueuedPhoto[]>;
  put: (employeeId: string, photo: QueuedPhoto, source: ArrayBuffer | string) => Promise<QueuedPhoto>;
  update: (employeeId: string, photo: QueuedPhoto) => Promise<void>;
  read: (employeeId: string, id: string) => Promise<ArrayBuffer | string | null>;
  remove: (employeeId: string, id: string) => Promise<void>;
  watch?: (employeeId: string, change: () => void) => () => void;
  exclusive?: (employeeId: string, action: () => Promise<void>) => Promise<void>;
  beginCapture?: (employeeId: string, photo: QueuedPhoto) => Promise<QueuedPhoto>;
  saveCapture?: (employeeId: string, id: string, uri: string) => Promise<string>;
  recoverCaptures?: (employeeId: string) => Promise<QueuedPhoto[]>;
  recoverCapture?: (employeeId: string, photo: QueuedPhoto) => Promise<QueuedPhoto>;
};

