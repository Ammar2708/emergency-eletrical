// The shared contract contains types only; no Edge runtime or admin client is
// imported into the Expo bundle. Functions deploy with their complete contract.
export type * from '../../supabase/functions/_shared/contracts';
