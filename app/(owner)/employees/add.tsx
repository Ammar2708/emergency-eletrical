import { useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { Feedback } from '@/components/owner/Feedback';
import { FormField } from '@/components/owner/FormField';
import { OwnerPage, ownerStyles } from '@/components/owner/OwnerPage';
import { PasswordField } from '@/components/owner/PasswordField';
import { colors } from '@/config/theme';
import { createEmployee } from '@/lib/adminApi';
import { adminErrorMessage, validateEmployee, type EmployeeFormErrors } from '@/lib/employeeForms';
import type { CreateEmployeeInput } from '@/types/adminApi';

const emptyForm: CreateEmployeeInput = { full_name: '', phone: '', email: '', password: '' };
export default function AddEmployee() {
  const router = useRouter();
  const [values, setValues] = useState<CreateEmployeeInput>(emptyForm);
  const [errors, setErrors] = useState<EmployeeFormErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [success, setSuccess] = useState<{ id: string; email: string } | null>(null);
  const inFlight = useRef(false);
  const busy = saving || generating;
  function change(field: keyof CreateEmployeeInput, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
    setErrors((previous) => ({ ...previous, [field]: undefined }));
    setError(null);
  }
  async function submit() {
    if (inFlight.current || generating) return;
    const validation = validateEmployee(values);
    setErrors(validation);
    setError(null);
    if (Object.keys(validation).length) return;
    inFlight.current = true;
    setSaving(true);
    try {
      const email = values.email.trim().toLowerCase();
      const result = await createEmployee({ ...values, email, full_name: values.full_name.trim(), phone: values.phone.trim() });
      setSuccess({ id: result.employee_id, email });
    } catch (failure) {
      setError(adminErrorMessage(failure));
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }
  return <OwnerPage title={success ? 'Employee added' : 'Add employee'} subtitle={success ? 'Their account is ready to use.' : 'Create a staff login for a new team member.'}
    onBack={() => router.replace('/(owner)/owner')} busy={busy}>
    <View style={styles.form}>
      {success ? <View style={ownerStyles.card}>
        <Feedback success message={`Employee added successfully: ${success.email}`} />
        <Text style={ownerStyles.subtitle}>Share the email and password securely with the employee. The password is only available on this screen and is not saved here.</Text>
        <Text selectable style={styles.email}>{success.email}</Text>
        <PasswordField key={success.id} label="New employee password" value={values.password} onChangeText={() => {}} readOnly />
        <Button label="View employee" onPress={() => router.replace({ pathname: '/(owner)/employees/[employeeId]', params: { employeeId: success.id } })} />
        <Button secondary label="Add another employee" onPress={() => { setSuccess(null); setValues(emptyForm); setErrors({}); setError(null); }} />
      </View> : <View style={ownerStyles.card}>
        <FormField label="Full name" value={values.full_name} onChangeText={(value) => change('full_name', value)} editable={!busy} autoComplete="name" textContentType="name" maxLength={200} error={errors.full_name} />
        <FormField label="Phone" value={values.phone} onChangeText={(value) => change('phone', value)} editable={!busy} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={50} error={errors.phone} />
        <FormField label="Email" value={values.email} onChangeText={(value) => change('email', value)} editable={!busy} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress" maxLength={254} error={errors.email} />
        <PasswordField value={values.password} onChangeText={(value) => change('password', value)} disabled={saving} error={errors.password} onGeneratingChange={setGenerating} />
        <Text style={ownerStyles.subtitle}>Use at least 8 characters, or generate a strong password. Share login details securely.</Text>
        {error && <Feedback message={error} />}
        <Button label="Create employee" loadingLabel="Creating employee…" loading={saving} disabled={generating} onPress={() => void submit()} />
        <Button secondary label="Cancel" disabled={busy} onPress={() => router.replace('/(owner)/owner')} />
      </View>}
    </View>
  </OwnerPage>;
}
const styles = StyleSheet.create({
  form: { width: '100%', maxWidth: 620, alignSelf: 'center' },
  email: { color: colors.text, fontSize: 17, fontWeight: '600' },
});
