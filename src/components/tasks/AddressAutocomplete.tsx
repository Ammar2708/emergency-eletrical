import { useEffect, useRef, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { FormField } from '@/components/owner/FormField';
import { colors } from '@/config/theme';
import { AdminApiError, resolveAddress, searchAddress, type AddressSearchSuggestion, type GoogleAddressPrediction } from '@/lib/adminApi';

type Suggestion = AddressSearchSuggestion | GoogleAddressPrediction;
const SESSION_IDLE_MS = 5 * 60_000;

type Props = {
  value: string;
  selected: AddressSearchSuggestion | null;
  onChangeText: (value: string) => void;
  onSelect: (suggestion: AddressSearchSuggestion) => void;
  disabled?: boolean;
};

function searchError(error: unknown): string {
  if (error instanceof AdminApiError) {
    if (error.code === 'provider_down') return 'Address search is temporarily unavailable. Please try again.';
    if (error.code === 'rate_limited' || error.status === 429) return 'The address search rate limit has been reached. Please try again later.';
    if (error.code === 'not_configured') {
      if (error.reason === 'provider_key_missing') return 'Address search is not configured. The address provider key is missing.';
      if (error.reason === 'provider_access_denied') return 'The address provider denied access. Check the configured key and provider access.';
      return 'Address search setup is incomplete. Please contact your administrator.';
    }
    if (error.status === 403) return 'Active owner access is required to search addresses.';
    if (error.code === 'unauthorized' || error.status === 401) return 'Sign in again to search addresses.';
    if (error.code === 'bad_request' || error.status === 400) return 'Check the address and try again. Enter a street, building or city.';
    if (error.status === 404) return 'Address suggestions have not been enabled yet. Please contact your administrator.';
    if (['address_search_configuration', 'authorization_failed'].includes(error.code ?? '')) {
      return 'Address search setup is incomplete. Please contact your administrator.';
    }
    if (error.status !== undefined && error.status >= 500) return 'Address search could not be completed. Please try again.';
  }
  return 'Address suggestions could not be reached. Try again, or ask your administrator to check address search setup.';
}

export function AddressAttribution() {
  const source = (label: string, url: string) => <Text key={label} accessibilityRole="link"
    style={styles.source} onPress={() => { void Linking.openURL(url).catch(() => {}); }}>{label}</Text>;
  return <View style={styles.field}>
    <Text style={styles.attribution}>Address data © {source('OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright')}</Text>
  </View>;
}

export function GoogleMapsAttribution() {
  return <Text numberOfLines={1} style={styles.googleAttribution}>
    {Platform.OS === 'web' ? <span translate="no">Google Maps</span> : 'Google Maps'}
  </Text>;
}

export function AddressAutocomplete({ value, selected, onChangeText, onSelect, disabled = false }: Props) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [googleResults, setGoogleResults] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [highlighted, setHighlighted] = useState(-1);
  const active = useRef<AbortController | null>(null);
  const session = useRef<{ id: string; usedAt: number } | null>(null);
  const generation = useRef(0);
  const selectedLabel = selected?.label === value ? selected.label : undefined;
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    const id = ++generation.current;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const query = value.trim();
    if (disabled || selectedLabel || [...query].length < 3 || [...query].length > 200) {
      return () => controller.abort();
    }
    const timer = setTimeout(async () => {
      if (controller.signal.aborted || generation.current !== id) return;
      setSuggestions([]); setError(null); setEmpty(false); setHighlighted(-1); setResolving(false); setLoading(true);
      try {
        const now = Date.now();
        const sessionId = session.current && now - session.current.usedAt < SESSION_IDLE_MS ? session.current.id : randomUUID();
        session.current = { id: sessionId, usedAt: now };
        const result = await searchAddress(query, controller.signal, sessionId);
        if (controller.signal.aborted || generation.current !== id) return;
        const rows = result.suggestions.slice(0, 6);
        setSuggestions(rows); setEmpty(rows.length === 0); setGoogleResults(result.provider === 'google');
      } catch (error) {
        if (!controller.signal.aborted && generation.current === id) setError(searchError(error));
      } finally {
        if (!controller.signal.aborted && generation.current === id) setLoading(false);
      }
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [value, selectedLabel, disabled, attempt]);

  function cancel() {
    generation.current++;
    active.current?.abort();
    setSuggestions([]); setLoading(false); setResolving(false); setError(null); setEmpty(false); setHighlighted(-1);
  }
  async function choose(suggestion: Suggestion) {
    if (disabled) return;
    if (!('place_id' in suggestion)) {
      session.current = null;
      cancel(); onSelect(suggestion);
      return;
    }
    const sessionId = session.current?.id;
    if (!sessionId) return;
    session.current = null;
    cancel();
    const id = generation.current;
    const controller = new AbortController();
    active.current = controller;
    setResolving(true);
    try {
      const result = await resolveAddress(value, suggestion, sessionId, controller.signal);
      if (controller.signal.aborted || generation.current !== id) return;
      if (result.provider === 'google') onSelect({ ...result.resolved, source: 'google' });
      else {
        setGoogleResults(false);
        setSuggestions(result.suggestions.slice(0, 6));
        setEmpty(!result.suggestions.length);
      }
    } catch (error) {
      if (!controller.signal.aborted && generation.current === id) setError(searchError(error));
    } finally {
      if (!controller.signal.aborted && generation.current === id) setResolving(false);
    }
  }
  return <View style={styles.field}>
    <FormField label="Site address" value={value} editable={!disabled} maxLength={selectedLabel ? 1000 : 200}
      placeholder="Start typing a street, building or city"
      autoCorrect={false} autoComplete="off"
      accessibilityHint="Type at least three characters, then choose an address suggestion."
      onChangeText={(text) => { if (!text.trim()) session.current = null; cancel(); onChangeText(text); }}
      onKeyPress={(event) => {
        const key = event.nativeEvent.key;
        if ((key === 'ArrowDown' || key === 'ArrowUp') && suggestions.length) {
          event.preventDefault();
          setHighlighted((index) => key === 'ArrowDown' ? (index + 1) % suggestions.length : (index <= 0 ? suggestions.length - 1 : index - 1));
        } else if (key === 'Enter' && highlighted >= 0 && suggestions[highlighted]) {
          event.preventDefault(); void choose(suggestions[highlighted]);
        } else if (key === 'Escape') { session.current = null; cancel(); }
      }} />
    {!selectedLabel && !disabled && <>
      {[...value.trim()].length < 3 && <Text style={styles.help}>Type at least 3 characters to find an address.</Text>}
      {[...value.trim()].length > 200 && <Text role="alert" style={styles.error}>Use a shorter search, up to 200 characters.</Text>}
      {loading && <Text role="status" style={styles.help}>Searching...</Text>}
      {resolving && <Text role="status" style={styles.help}>Confirming address...</Text>}
      {empty && <Text role="status" style={styles.help}>No results found. Add a building, street or city and try again.</Text>}
      {error && <View style={styles.field}><Text role="alert" style={styles.error}>{error}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Retry address search" onPress={() => { cancel(); setAttempt((value) => value + 1); }} style={styles.retry}>
          <Text style={styles.source}>Try again</Text>
        </Pressable>
      </View>}
      {suggestions.length > 0 && <View accessibilityRole="list" accessibilityLabel="Address suggestions" style={styles.suggestions}>
        {suggestions.map((suggestion, index) => <Pressable key={'place_id' in suggestion ? suggestion.place_id : `${suggestion.label}:${suggestion.lat}:${suggestion.lng}`} accessibilityRole="button"
          accessibilityLabel={`Use address ${suggestion.label}`} accessibilityState={{ selected: highlighted === index }}
          disabled={disabled} onPress={() => { void choose(suggestion); }} style={[styles.suggestion, highlighted === index && styles.highlighted]}>
          <Text style={styles.address}>{suggestion.label}</Text>
        </Pressable>)}
        {googleResults && <View style={styles.googleCredit}><GoogleMapsAttribution /></View>}
      </View>}
      {(suggestions.length > 0 || empty) && !googleResults && <AddressAttribution />}
    </>}
    {selectedLabel && (selected?.source === 'google' ? <GoogleMapsAttribution /> : <AddressAttribution />)}
  </View>;
}

const styles = StyleSheet.create({
  field: { gap: 8 },
  help: { color: colors.muted, fontSize: 14, lineHeight: 21 },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
  suggestions: { borderWidth: 1, borderColor: colors.border, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.surface },
  suggestion: { minHeight: 48, padding: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  highlighted: { backgroundColor: colors.accentSurface },
  address: { color: colors.text, fontSize: 16, lineHeight: 23 },
  retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  attribution: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  source: { color: colors.muted, textDecorationLine: 'underline' },
  googleAttribution: { color: colors.text, fontSize: 13, fontWeight: '400' },
  googleCredit: { paddingHorizontal: 14, paddingVertical: 8 },
});
