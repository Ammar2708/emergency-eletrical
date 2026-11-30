import { ownerEndpoint } from '../_shared/auth.ts';
import { getTravelTime } from '../_shared/travel.ts';
Deno.serve(ownerEndpoint(getTravelTime));
