import { createContext, useContext, type PropsWithChildren } from 'react';
import { useAttendanceController } from '@/lib/useAttendance';

const AttendanceContext = createContext<ReturnType<typeof useAttendanceController> | null>(null);
export function AttendanceProvider({ children }: PropsWithChildren) {
  const attendance = useAttendanceController();
  return <AttendanceContext.Provider value={attendance}>{children}</AttendanceContext.Provider>;
}
export function useAttendance() {
  const value = useContext(AttendanceContext);
  if (!value) throw new Error('AttendanceProvider is required.');
  return value;
}
