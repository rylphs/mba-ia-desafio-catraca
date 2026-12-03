import path from 'node:path';
import ejs from 'ejs';
import type { FastifyRequest } from 'fastify';
import type { Db, Tx } from '../db/database.js';
import { VIEWS_DIR } from '../web/views.js';
import { fmt } from '../web/format.js';
import type { EventRow } from './repository.js';

export interface SectionContext {
  db: Db;
  request: FastifyRequest;
  event: EventRow;
}

/**
 * A block of HTML that a later feature adds to an event page.
 * `template` is a path under src/views; it is rendered with
 * `{ event, user, fmt, ...await load(ctx), ...extraData[id] }`.
 */
export interface PageSection {
  id: string;
  order: number;
  template: string;
  load?: (ctx: SectionContext) => Promise<Record<string, unknown>>;
}

export type ManagementSection = PageSection;
export type PublicEventSection = PageSection;

/** Runs inside the cancellation transaction, after the event row is marked `cancelled` (R11). */
export type CancellationHook = (trx: Tx, event: EventRow) => Promise<void>;

export interface EventExtensions {
  /** Sections of /organizer/events/{id} (check-in F05, dashboard F07). */
  managementSections: ManagementSection[];
  /** Sections of /events/{id} (purchase F03). */
  publicEventSections: PublicEventSection[];
  /** Ticket settlement on cancellation (F06). */
  cancellationHooks: CancellationHook[];
}

export function createEventExtensions(): EventExtensions {
  return { managementSections: [], publicEventSections: [], cancellationHooks: [] };
}

/** Renders the sections in `order`, returning their HTML. */
export async function renderSections(
  sections: PageSection[],
  ctx: SectionContext,
  extraData: Record<string, Record<string, unknown>> = {},
): Promise<string[]> {
  const sorted = [...sections].sort((a, b) => a.order - b.order);
  const html: string[] = [];
  for (const section of sorted) {
    const data = section.load ? await section.load(ctx) : {};
    html.push(
      await ejs.renderFile(path.join(VIEWS_DIR, section.template), {
        event: ctx.event,
        user: ctx.request.user,
        fmt,
        ...data,
        ...(extraData[section.id] ?? {}),
      }),
    );
  }
  return html;
}
