import { useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { Linking, Pressable, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { FormField } from '@/components/owner/FormField';
import { OwnerPage, ownerStyles } from '@/components/owner/OwnerPage';
import { AssigneePicker } from '@/components/tasks/AssigneePicker';
import { AddressAutocomplete } from '@/components/tasks/AddressAutocomplete';
import { DestinationFallback } from '@/components/tasks/DestinationFallback';
import type { AddressSearchSuggestion } from '@/lib/adminApi';
import { validateTask } from '@/lib/taskForms';
import { createTask, taskError } from '@/lib/tasks';

export default function NewTask() {
  const [form, setForm] = useState({ title: '', description: '', assignedTo: '', address: '', destination: null as AddressSearchSuggestion | null });
  const [manual, setManual] = useState(false);
  const [clearCount, setClearCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const field = (name: keyof typeof form) => (value: string) => setForm((previous) => ({ ...previous, [name]: value }));
  const destination = form.destination;
  function changeAddress(address: string) {
    setForm((previous) => ({ ...previous, address, destination: null })); setError(null);
  }
  function selectAddress(selected: AddressSearchSuggestion) {
    setForm((previous) => ({ ...previous, address: selected.label, destination: selected })); setError(null);
  }
  async function submit() {
    if (locked.current) return;
    let input;
    try { input = validateTask(form); } catch (error) { setError(taskError(error)); return; }
    locked.current = true; setBusy(true); setError(null);
    try {
      const task = await createTask(input);
      router.replace(`/tasks/${task.id}?created=1` as Href);
    } catch (error) { setError(taskError(error)); }
    finally { locked.current = false; setBusy(false); }
  }
  return <OwnerPage title="Create task" subtitle="Give your employee the job details and destination." onBack={() => router.replace('/tasks' as Href)} backLabel="Tasks" busy={busy}>
    {error && <Feedback message={error} />}
    <View style={ownerStyles.card}>
      <FormField label="Task title" value={form.title} onChangeText={field('title')} maxLength={200} editable={!busy} />
      <FormField label="Description" value={form.description} onChangeText={field('description')} multiline numberOfLines={4} style={{ minHeight: 120, textAlignVertical: 'top' }} maxLength={5000} editable={!busy} />
    </View>
    <View style={ownerStyles.card}>
      <Text role="heading" style={ownerStyles.sectionTitle}>Destination (optional)</Text>
      <Text style={ownerStyles.subtitle}>Start typing and choose a suggested address. Its location is filled automatically.</Text>
      {manual
        ? <DestinationFallback key={clearCount} value={form.address} selected={destination} disabled={busy} onChangeText={changeAddress} onSelect={selectAddress} />
        : <AddressAutocomplete value={form.address} selected={destination} disabled={busy} onChangeText={changeAddress} onSelect={selectAddress} />}
      {destination && <View style={{ gap: 8 }}>
        <Text role="status" style={ownerStyles.subtitle}>Location selected</Text>
        <View style={ownerStyles.row}>
          <Pressable accessibilityRole="link" accessibilityLabel="Open selected location in Google Maps" disabled={busy} style={{ minHeight: 48, justifyContent: 'center' }}
            onPress={() => { void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${destination.lat},${destination.lng}`).catch(() => setError('Could not open Google Maps. Please try again.')); }}>
            <Text style={ownerStyles.backText}>Open in Google Maps</Text>
          </Pressable>
          <Button secondary label="Clear" disabled={busy} onPress={() => { changeAddress(''); setClearCount((count) => count + 1); }} />
        </View>
      </View>}
      <Button secondary label={manual ? 'Search for an address' : 'Use a Google Maps link or coordinates'} disabled={busy} onPress={() => {
        setManual((value) => !value); changeAddress('');
      }} />
    </View>
    <View style={ownerStyles.card}><AssigneePicker selected={form.assignedTo} onSelect={field('assignedTo')} lat={destination?.lat ?? null} lng={destination?.lng ?? null} disabled={busy} /></View>
    <Button label="Create task" loading={busy} loadingLabel="Creating task…" onPress={() => void submit()} />
  </OwnerPage>;
}
