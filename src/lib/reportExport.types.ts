export type ReportExport = { print: (html:string) => Promise<void>; cancel: () => void };
