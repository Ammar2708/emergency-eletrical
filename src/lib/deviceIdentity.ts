import { randomUUID } from 'expo-crypto';
import { modelName } from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

type DeviceIdentity = { p_device_id: string; p_device_name: string; p_platform: 'android' | 'ios' | 'web' };
const STORAGE_KEY = 'workforce-device-id';
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let identity: Promise<DeviceIdentity> | undefined;

function browserId() {
  for (const storage of ['localStorage', 'sessionStorage'] as const) {
    try {
      const store = window[storage];
      const existing = store.getItem(STORAGE_KEY);
      if (existing && uuidV4.test(existing)) return existing;
    } catch { /* Try the other browser store. */ }
  }
  const id = randomUUID();
  for (const storage of ['localStorage', 'sessionStorage'] as const) {
    try {
      const store = window[storage];
      store.setItem(STORAGE_KEY, id);
      if (store.getItem(STORAGE_KEY) === id) return id;
    } catch { /* Try the other browser store. */ }
  }
  throw new Error('device_storage_unavailable');
}

function browserName() {
  const agent = navigator.userAgent;
  const browser = /Edg(?:A|iOS)?\//i.test(agent) ? 'Edge'
    : /OPR\/|OPiOS\//i.test(agent) ? 'Opera'
    : /SamsungBrowser\//i.test(agent) ? 'Samsung Internet'
    : /Firefox\/|FxiOS\//i.test(agent) ? 'Firefox'
    : /Chrome\/|CriOS\//i.test(agent) ? 'Chrome'
    : /Safari\//i.test(agent) ? 'Safari' : 'Web browser';
  const system = /iPhone/i.test(agent) ? 'iPhone' : /iPad/i.test(agent) ? 'iPad'
    : /Android/i.test(agent) ? 'Android' : /Windows/i.test(agent) ? 'Windows'
    : /Macintosh/i.test(agent) ? 'Mac' : /CrOS/i.test(agent) ? 'ChromeOS' : /Linux/i.test(agent) ? 'Linux' : null;
  return system ? `${browser} on ${system}` : browser;
}

async function readIdentity(): Promise<DeviceIdentity> {
  const platform = Platform.OS;
  if (platform === 'web') return { p_device_id: browserId(), p_device_name: browserName(), p_platform: platform };
  if (platform !== 'android' && platform !== 'ios') throw new Error('device_platform_unsupported');
  let id = await SecureStore.getItemAsync(STORAGE_KEY);
  if (!id || !uuidV4.test(id)) {
    id = randomUUID();
    await SecureStore.setItemAsync(STORAGE_KEY, id);
  }
  // modelName is a hardware label. A user-assigned device name can contain personal data.
  const model = modelName?.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim();
  const os = platform === 'ios' ? 'iOS' : 'Android';
  return { p_device_id: id, p_device_name: model ? `${os} · ${model}`.slice(0, 80) : os, p_platform: platform };
}

export function getDeviceIdentity() {
  identity ??= readIdentity().catch((error) => {
    identity = undefined;
    throw error;
  });
  return identity;
}
