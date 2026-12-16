// 8.5: one code base, two apps. VITE_EDITION=onenote builds "Marginalia OneNote" (own id, name, red logo, OneNote tools);
// without it everything is exactly the classic Marginalia.
// VITE_EDITION=tradermath builds "Tradermath Course": the classic app with its own id, name, green logo, and live
// simulators inside Tradermath workbook PDFs.
const ED = import.meta.env?.VITE_EDITION
export const EDITION = ED === 'onenote' ? 'onenote' : ED === 'tradermath' ? 'tradermath' : 'classic'
export const ONENOTE = EDITION === 'onenote'
export const TRADERMATH = EDITION === 'tradermath'
export const APP_NAME = ONENOTE ? 'Marginalia OneNote' : TRADERMATH ? 'Marginalia Trader' : 'Marginalia'
