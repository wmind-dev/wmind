import { fetch } from 'expo/fetch';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { LocalAI } from './standalone';

const key = 'app.wmind.mobile.ai-profile.v1';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
export const localAI = new LocalAI({
  read: () => SecureStore.getItemAsync(key, options),
  write: value => value === null
    ? SecureStore.deleteItemAsync(key, options)
    : SecureStore.setItemAsync(key, value, options),
}, (url, init) => fetch(url, init), randomUUID);
// Expo SDK 58 native fetch stops redirects before forwarding the request:
// Android NativeRequest disables OkHttp's followRedirects and followSslRedirects;
// iOS NativeResponse's redirect delegate passes nil unless mode is "follow".
