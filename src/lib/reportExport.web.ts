import { SafeError } from '@/lib/SafeError';
import type { ReportExport } from './reportExport.types';

// Reserve the window synchronously in the tap handler before fetching fresh data.
// This also works with Safari's user-gesture requirement for pop-ups.
export function prepareReportExport():ReportExport {
  const popup=window.open('','_blank');
  if (!popup) throw new SafeError('Allow pop-ups for this website, then tap Export PDF again.');
  popup.opener=null;
  popup.document.write('<!doctype html><html><head><title>Preparing report</title></head><body><p>Preparing report…</p></body></html>');
  popup.document.close();
  return {
    async print(html) {
      if (popup.closed) throw new SafeError('The report window was closed. Tap Export PDF to try again.');
      popup.document.open(); popup.document.write(html); popup.document.close();
      const controls=popup.document.createElement('div'); controls.className='print-controls';
      const button=popup.document.createElement('button'); button.textContent='Print / Save as PDF';
      button.addEventListener('click',()=>popup.print()); controls.appendChild(button); popup.document.body.prepend(controls);
      await popup.document.fonts.ready;
      await Promise.allSettled(Array.from(popup.document.images, (image) => image.decode()));
      if (!popup.closed) { popup.focus(); popup.print(); }
    },
    cancel() { if (!popup.closed) popup.close(); },
  };
}
