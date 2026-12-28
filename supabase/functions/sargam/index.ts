// Supabase Edge Function entry (optional alternative to the Cloudflare
// Worker in backend/worker). The implementation is shared: it only uses the
// standard fetch/Request/Response APIs available in both runtimes.
// Deploy: supabase functions deploy sargam  (then set the app's backend
// URL field / ?backend= link to the function URL).
import { handleRequest } from '../../../backend/edge/handler.js';

Deno.serve((req: Request) => handleRequest(req));
