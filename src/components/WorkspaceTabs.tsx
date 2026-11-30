import { router, usePathname, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors } from '@/config/theme';

export function WorkspaceTabs({ items }: { items: { title: string; path: string; selected: (pathname: string) => boolean }[] }) {
  const pathname = usePathname();
  return <View style={styles.bar}><View style={styles.inner}><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
    {items.map(({ title, path, selected }) => <Pressable key={path} accessibilityRole="tab" accessibilityState={{ selected: selected(pathname) }} aria-selected={selected(pathname)}
      onPress={() => router.navigate(path as Href)} style={[styles.tab, selected(pathname) && styles.selected]}>
      <Text style={[styles.text, selected(pathname) && styles.selectedText]}>{title}</Text>
    </Pressable>)}
  </ScrollView></View></View>;
}
const styles = StyleSheet.create({
  bar: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  inner: { width:'100%',maxWidth:1040,alignSelf:'center' },
  tabs: { flexDirection: 'row', paddingHorizontal: 20, gap: 24 },
  tab: { minHeight: 48, justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: 'transparent' },
  selected: { borderBottomColor: colors.accent },
  text: { fontSize: 16, color: colors.muted, fontWeight: '600' },
  selectedText: { color: colors.primary },
});
