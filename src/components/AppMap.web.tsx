import { StyleSheet, Text, View, type ViewProps } from 'react-native';

import { colors } from '@/config/theme';

export default function AppMap({ style, accessibilityLabel }: ViewProps) {
  return (
    <View accessibilityLabel={accessibilityLabel ?? 'Map unavailable on web'} style={[styles.container, style]}>
      <Text style={styles.text}>Map preview is available in the Android app.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { minHeight: 180, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, padding: 24, borderRadius: 12 },
  text: { color: colors.muted, textAlign: 'center', fontSize: 15 },
});
