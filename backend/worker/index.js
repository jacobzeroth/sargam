// Cloudflare Worker entry: serves the shared edge handler in backend/edge/.
import { handleRequest } from '../edge/handler.js';

export default { fetch: handleRequest };
