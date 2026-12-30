/**
 * Staging Pages Function entrypoint — delegates directly to the canonical
 * same-origin proxy in `functions/api/[[path]].js` (zero duplicated logic).
 */
export { onRequest } from '../../../functions/api/[[path]].js';
