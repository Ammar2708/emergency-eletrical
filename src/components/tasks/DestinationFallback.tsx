import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { FormField } from '@/components/owner/FormField';
import { ownerStyles } from '@/components/owner/OwnerPage';
import { DestinationPicker } from '@/components/tasks/DestinationPicker';
import { coordinates, extractMapsCoordinates } from '@/lib/taskForms';
import { taskError } from '@/lib/tasks';
import type { AddressSearchSuggestion } from '@/lib/adminApi';

type Props = {
  value: string;
  selected: AddressSearchSuggestion | null;
  disabled: boolean;
  onChangeText: (text: string) => void;
  onSelect: (location: AddressSearchSuggestion) => void;
};

export function DestinationFallback({ value, selected, disabled, onChangeText, onSelect }: Props) {
  const [lat, setLat] = useState(selected ? String(selected.lat) : '');
  const [lng, setLng] = useState(selected ? String(selected.lng) : '');
  const [mapsLink, setMapsLink] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  function pick(lat: number, lng: number) {
    setLat(String(lat)); setLng(String(lng)); setError(null); setNotice(null);
    onSelect({ label: value.trim() || `${lat}, ${lng}`, lat, lng });
  }
  function extract() {
    try {
      const point = extractMapsCoordinates(mapsLink);
      setLat(String(point.lat)); setLng(String(point.lng)); setError(null);
      if (point.approximate) {
        onChangeText(value);
        setNotice('This link contains a map view. Verify the destination coordinates, then choose Use coordinates.');
      } else pick(point.lat, point.lng);
    } catch (error) { setError(taskError(error)); }
  }
  return <View style={{ gap: 14 }}>
    <Text style={ownerStyles.subtitle}>Paste a full Google Maps link with a pin, or enter coordinates. Short links must be opened and expanded first.</Text>
    <FormField label="Site address (optional)" value={value} maxLength={1000} editable={!disabled} onChangeText={onChangeText} />
    <FormField label="Google Maps link" value={mapsLink} editable={!disabled} autoCapitalize="none" autoCorrect={false} onChangeText={(text) => {
      setMapsLink(text); onChangeText(value); setNotice(null); setError(null);
    }} />
    <Button secondary label="Extract coordinates" disabled={disabled || !mapsLink.trim()} onPress={extract} />
    <FormField label="Latitude" value={lat} editable={!disabled} inputMode="decimal" onChangeText={(text) => { setLat(text); onChangeText(value); setError(null); }} />
    <FormField label="Longitude" value={lng} editable={!disabled} inputMode="decimal" onChangeText={(text) => { setLng(text); onChangeText(value); setError(null); }} />
    {notice && <Text role="status" style={ownerStyles.subtitle}>{notice}</Text>}
    {error && <Text role="alert" style={ownerStyles.error}>{error}</Text>}
    <Button secondary label="Use coordinates" disabled={disabled || !lat.trim() || !lng.trim()} onPress={() => {
      try { const point = coordinates(lat, lng); pick(point.lat, point.lng); } catch (error) { setError(taskError(error)); }
    }} />
    <DestinationPicker lat={selected?.lat ?? null} lng={selected?.lng ?? null} onPick={pick} disabled={disabled} />
  </View>;
}
