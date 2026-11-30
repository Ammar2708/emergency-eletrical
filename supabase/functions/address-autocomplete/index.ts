import { ownerEndpoint } from '../_shared/auth.ts';
import { addressAutocomplete } from '../_shared/addresses.ts';

Deno.serve(ownerEndpoint(addressAutocomplete));
