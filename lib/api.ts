import Constants from 'expo-constants';
import { NativeModules, Platform } from 'react-native';

const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'http://127.0.0.1:3000';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1']);

function hostnameFrom(value?: string | null): string | null {
  if (!value) return null;
  try {
    const withProtocol = value.includes('://') ? value : `http://${value}`;
    const hostname = new URL(withProtocol).hostname;
    if (!hostname || LOOPBACK.has(hostname)) return null;
    if (hostname.endsWith('.exp.direct') || hostname.endsWith('.exp.host')) return null;
    return hostname;
  } catch {
    return null;
  }
}

function getDevHost(): string | null {
  const extras = Constants.expoConfig?.extra as { debuggerHost?: string } | undefined;
  const scriptURL = (NativeModules.SourceCode as { scriptURL?: string } | undefined)?.scriptURL;

  return (
    hostnameFrom(Constants.expoGoConfig?.debuggerHost) ??
    hostnameFrom(Constants.expoConfig?.hostUri) ??
    hostnameFrom(extras?.debuggerHost) ??
    hostnameFrom(scriptURL)
  );
}

function normalizeUrl(url: URL) {
  return url.toString().replace(/\/$/, '');
}

export function getApiBaseUrl() {
  const url = new URL(configuredApiUrl);

  if (Platform.OS === 'web') {
    if (LOOPBACK.has(url.hostname)) {
      url.hostname = '127.0.0.1';
    }
    return normalizeUrl(url);
  }

  if (!LOOPBACK.has(url.hostname)) {
    return normalizeUrl(url);
  }

  const devHost = getDevHost();
  if (devHost) {
    url.hostname = devHost;
    return normalizeUrl(url);
  }

  if (Platform.OS === 'android') {
    url.hostname = '10.0.2.2';
  } else {
    url.hostname = '127.0.0.1';
  }

  return normalizeUrl(url);
}

type ApiOptions = {
  method?: string;
  body?: unknown;
  token?: string | null;
};

export async function api<T = unknown>(path: string, options: ApiOptions = {}): Promise<T> {
  const API_URL = getApiBaseUrl();
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body == null ? undefined : JSON.stringify(options.body),
    });
  } catch (error) {
    const detail = error instanceof Error ? ` (${error.message})` : '';
    throw new Error(
      `No se pudo conectar con la API en ${API_URL}. Comprueba que el servidor esté iniciado y que el móvil y el ordenador estén en la misma red. En Expo, arranca con npx expo start --lan (no uses tunnel).${detail}`,
    );
  }

  if (response.status === 204) {
    return null as T;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error ?? `Error ${response.status}`);
  }
  return data as T;
}

export const API_URL = getApiBaseUrl();
