import type { ConfigContext, ExpoConfig } from 'expo/config';

// Preserve the config entry point without enabling or configuring native Maps.
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: config.name!,
  slug: config.slug!,
});
