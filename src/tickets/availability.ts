import type { EventRow } from '../events/repository.js';

/** R05: capacity minus occupied seats (pending + confirmed); zero for a cancelled event. */
export function availableSeats(event: Pick<EventRow, 'status' | 'capacity' | 'occupied_seats'>): number {
  if (event.status === 'cancelled') return 0;
  return Math.max(0, event.capacity - event.occupied_seats);
}
