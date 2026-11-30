import { ownerEndpoint } from '../_shared/auth.ts';
import { signoutDevice } from '../_shared/employees.ts';
Deno.serve(ownerEndpoint(signoutDevice));
