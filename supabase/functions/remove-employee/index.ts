import { ownerEndpoint } from '../_shared/auth.ts';
import { removeEmployee } from '../_shared/employees.ts';
Deno.serve(ownerEndpoint(removeEmployee));
