import { Platform } from 'react-native';
import { fetch } from 'expo/fetch';
import { digestStringAsync, CryptoDigestAlgorithm, CryptoEncoding, getRandomBytesAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { CloudClient, savedIdentity, type LoginVault, type Vault } from './client';

const key = 'app.wmind.mobile.refresh.v1';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const vault: Vault = {
  async read() {
    const data = await SecureStore.getItemAsync(key, options);
    return data ? savedIdentity(JSON.parse(data)) : null;
  },
  async write(value) {
    if (value) await SecureStore.setItemAsync(key, JSON.stringify(value), options);
    else await SecureStore.deleteItemAsync(key, options);
  },
};
const loginKey = 'app.wmind.mobile.login.v1';
const logins: LoginVault = {
  async read() {
    const data = await SecureStore.getItemAsync(loginKey, options);
    return data === null ? null : JSON.parse(data);
  },
  async write(value) {
    if (value) await SecureStore.setItemAsync(loginKey, JSON.stringify(value), options);
    else await SecureStore.deleteItemAsync(loginKey, options);
  },
};
export function nativeClient(changed: () => void) {
  return new CloudClient({
    send: (url, init) => fetch(url, init),
    oauthDigest: async value => (await digestStringAsync(CryptoDigestAlgorithm.SHA256, value, { encoding: CryptoEncoding.BASE64 })).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'),
    random: getRandomBytesAsync, platform: Platform.OS === 'ios' ? 'iOS' : 'Android',
  }, vault, changed, logins);
}
