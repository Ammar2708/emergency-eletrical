import { ownerEndpoint } from '../_shared/auth.ts';
import { createEmployee } from '../_shared/employees.ts';
Deno.serve(ownerEndpoint(createEmployee));
