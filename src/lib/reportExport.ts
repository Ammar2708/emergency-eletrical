import { COMPANY_NAME } from '@/config/company';
import type { ReportExport } from './reportExport.types';

export function prepareReportExport():ReportExport {
  return {
    async print(html) {
      const [Print, Sharing] = await Promise.all([import('expo-print'), import('expo-sharing')]);
      if (!await Sharing.isAvailableAsync()) { await Print.printAsync({html}); return; }
      const {uri}=await Print.printToFileAsync({html});
      await Sharing.shareAsync(uri,{mimeType:'application/pdf',UTI:'.pdf',dialogTitle:`${COMPANY_NAME} report`});
    },
    cancel() {},
  };
}
