import { ownerEndpoint } from '../_shared/auth.ts';
import { resetEmployeePassword } from '../_shared/employees.ts';
Deno.serve(ownerEndpoint(resetEmployeePassword));
