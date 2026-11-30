import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';

import { Button } from '@/components/Button';
import { AppVersion } from '@/components/AppVersion';
import { Screen } from '@/components/Screen';
import { COMPANY_NAME } from '@/config/company';
import { colors } from '@/config/theme';
import { supabase, supabaseConfigurationError } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { PASSWORD_HELP,validPassword } from '@/lib/passwordPolicy';

export default function SignIn() {
  const {notice}=useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn() {
    if (!supabase || loading) return;
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    if(!validPassword(password)) {setError(PASSWORD_HELP);return;}
    setLoading(true);
    setError(null);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (signInError) setError('Sign in failed. Check your email and password and try again.');
      // The auth provider reads profiles.role and the router opens the correct section.
    } catch {
      setError('Could not sign in. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Screen title={COMPANY_NAME} description="Staff login">
      {notice && <Text role="status" style={{color:colors.primary,lineHeight:22}}>{notice}</Text>}
      <View style={styles.field}>
        <Text style={styles.label} nativeID="email-label">Email</Text>
        <TextInput
          accessibilityLabel="Email"
          accessibilityLabelledBy="email-label"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          editable={!loading}
          value={email}
          onChangeText={setEmail}
          placeholder="you@company.com"
          placeholderTextColor={colors.muted}
          style={styles.input}
        />
      </View>
      <View style={styles.field}>
        <Text style={styles.label} nativeID="password-label">Password</Text>
        <TextInput
          accessibilityLabel="Password"
          accessibilityLabelledBy="password-label"
          autoCapitalize="none"
          autoComplete="current-password"
          autoCorrect={false}
          textContentType="password"
          secureTextEntry
          editable={!loading}
          value={password}
          onChangeText={setPassword}
          onSubmitEditing={() => void handleSignIn()}
          returnKeyType="go"
          style={styles.input}
        />
      </View>
      {supabaseConfigurationError && <Text role="alert" style={styles.error}>App setup is incomplete. Contact your administrator.</Text>}
      {error && <Text role="alert" style={styles.error}>{error}</Text>}
      <Button label="Sign in" loading={loading} disabled={Boolean(supabaseConfigurationError)} onPress={() => void handleSignIn()} />
      <AppVersion />
    </Screen>
  );
}

const styles = StyleSheet.create({
  field: { gap: 8 },
  label: { fontSize: 14, fontWeight: '600', color: colors.text },
  input: { minHeight: 50, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: colors.text, backgroundColor: colors.surface },
  error: { color: colors.error, fontSize: 14, lineHeight: 21 },
});
