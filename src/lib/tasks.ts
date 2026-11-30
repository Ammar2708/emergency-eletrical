import { SafeError } from '@/lib/SafeError';
import { logPhotoStatus, PhotoError, photoErrorText, photoRequest, photoServerError } from '@/lib/photoStatus';
import { supabase } from '@/lib/supabase';
import { formatDubai } from '@/lib/dubaiTime';
import type { Assignee, TaskDetails, TaskInput, TaskRecord, TaskStatus } from '@/types/tasks';

export function taskClient() {
  if (!supabase) throw new SafeError('The app is not configured.');
  return supabase;
}
const TASK_FIELDS = '*, assignee:profiles!tasks_assigned_to_fkey(id, full_name, active)' as const;
export function taskError(error: unknown) {
  if (error instanceof PhotoError) return photoErrorText(error);
  const detail = error as { code?: string; message?: string } | null;
  if (detail?.code === '42501') return 'You no longer have permission for this task. Refresh the list or contact your owner.';
  if (detail?.code === '23514') return 'The task cannot be changed. Check the assignment and follow Start → BEFORE photo → AFTER photo → Complete.';
  if (detail?.code === '23505') return 'This photo is already saved. Refresh the task.';
  if (detail?.code === 'PT409') return 'This photo set is full. Remove a photo before adding another.';
  if (detail?.code === 'PT410') return 'The offline capture expired. Take another photo when connected.';
  if (error instanceof SafeError && !detail?.code) return error.message;
  return 'The request could not be saved. Check your connection and refresh before trying again.';
}
export async function getTasks(signal: AbortSignal): Promise<TaskRecord[]> {
  const tasks: TaskRecord[] = [];
  for (let offset = 0;; offset += 100) {
    const { data, error } = await taskClient().from('tasks').select(TASK_FIELDS).order('created_at', { ascending: false }).order('id').range(offset, offset + 99).abortSignal(signal);
    if (error) throw new SafeError('Tasks could not be loaded. Please refresh and try again.');
    tasks.push(...data);
    if (data.length < 100) return tasks;
  }
}
export async function getAssignees(signal: AbortSignal): Promise<Assignee[]> {
  const employees: Assignee[] = [];
  for (let offset = 0;; offset += 100) {
    const { data, error } = await taskClient().from('profiles').select('id, full_name, active').eq('role', 'employee').eq('active', true).order('full_name').order('id').range(offset, offset + 99).abortSignal(signal);
    if (error) throw new SafeError('Active employees could not be loaded. Please refresh.');
    employees.push(...data);
    if (data.length < 100) return employees;
  }
}
export async function createTask(input: TaskInput) {
  const { data, error } = await taskClient().from('tasks').insert(input).select(TASK_FIELDS).single();
  if (error) throw new SafeError(taskError(error));
  return data;
}
export async function updateTask(id: string, expected: TaskStatus, update: { status?: TaskStatus; assigned_to?: string }) {
  const { data, error } = await taskClient().from('tasks').update(update).eq('id', id).eq('status', expected).select(TASK_FIELDS).maybeSingle();
  if (error) throw new SafeError(taskError(error));
  if (!data) throw new SafeError('This task has changed or is no longer assigned to you. Refresh and try again.');
  return data;
}
export async function getTask(id: string, signal: AbortSignal): Promise<TaskDetails> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new SafeError('This task could not be found.');
  const { data: task, error } = await taskClient().from('tasks').select(TASK_FIELDS).eq('id', id).abortSignal(signal).maybeSingle();
  if (error) throw new SafeError('The task could not be loaded. Please refresh.');
  if (!task) throw new SafeError('This task could not be found or is no longer assigned to you.');
  try { return { task, photos: await getTaskPhotos(id, signal) }; }
  catch (error) {
    if (error instanceof PhotoError) throw new SafeError(photoErrorText(error));
    throw error;
  }
}

export async function getTaskPhotos(id: string, signal: AbortSignal) {
  const photos = [];
  for (let offset = 0;; offset += 100) {
    const { data, error, status } = await photoRequest('Saved', (requestSignal) => taskClient().from('task_photos')
      .select('*').eq('task_id', id).order('type').order('position').range(offset, offset + 99).abortSignal(requestSignal), signal);
    if (error) {
      const failure = photoServerError('Saved', error, status, 'The photo list could not be refreshed. Try again.');
      if (!signal.aborted) logPhotoStatus(failure.step, 'failed', failure.code);
      throw failure;
    }
    photos.push(...data);
    if (data.length < 100) break;
  }
  return photos;
}
export function taskTime(time: string | null) {
  return formatDubai(time, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }, 'en-US');
}
