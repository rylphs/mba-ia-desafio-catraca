import type { Db } from '../db/database.js';
import type { EventExtensions } from '../events/extensions.js';
import { loadEventMetrics } from './service.js';

export const DASHBOARD_SECTION_ID = 'dashboard';

/** "Painel" section of /organizer/events/{id} (R12), above the check-in section. */
export function registerDashboard(db: Db, ext: EventExtensions): void {
  if (ext.managementSections.some((s) => s.id === DASHBOARD_SECTION_ID)) return;
  ext.managementSections.push({
    id: DASHBOARD_SECTION_ID,
    order: 5,
    template: 'dashboard/section.ejs',
    load: async ({ event }) => ({ metrics: await loadEventMetrics(db, event.id) }),
  });
}
