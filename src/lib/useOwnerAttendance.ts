import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { getOwnerAttendance } from '@/lib/attendance';
import { supabase } from '@/lib/supabase';
import { useOwnerResource } from '@/lib/useOwnerResource';
import { useForeground } from '@/lib/useForeground';

export function useOwnerAttendance() {
  const resource = useOwnerResource('owner-attendance', getOwnerAttendance);
  const reload = resource.reload;
  const foreground = useForeground();
  const [live, setLive] = useState(false);
  useFocusEffect(useCallback(() => {
    if (!supabase || !foreground) return;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(debounce); debounce = setTimeout(() => { void reload(true); }, 250); };
    const channel = supabase.channel('owner-live-attendance')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employee_locations' }, refresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, refresh)
      .subscribe((status) => { setLive(status === 'SUBSCRIBED'); if (status === 'SUBSCRIBED') refresh(); });
    void reload(true);
    const poll = setInterval(refresh, 30000);
    return () => { clearTimeout(debounce); clearInterval(poll); setLive(false); void supabase?.removeChannel(channel); };
  }, [foreground, reload]));
  return { ...resource, live: live && foreground };
}
