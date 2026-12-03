import path from 'node:path';

/** Templates live in src/views (copied as-is into the runtime image). */
export const VIEWS_DIR = path.resolve(import.meta.dirname, '..', '..', 'src', 'views');
