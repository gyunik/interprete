const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export const RTC_CONFIG: RTCConfiguration = {
  iceServers: DEFAULT_ICE_SERVERS,
};

let cachedConfigPromise: Promise<RTCConfiguration> | null = null;

/**
 * Loads ICE/TURN servers from `/api/ice-servers` once per session,
 * falling back to public Google STUN servers if unavailable.
 */
export async function getRtcConfig(): Promise<RTCConfiguration> {
  if (!cachedConfigPromise) {
    cachedConfigPromise = fetch('/api/ice-servers')
      .then(async (res) => {
        if (!res.ok) return RTC_CONFIG;
        const data = (await res.json()) as { iceServers?: RTCIceServer[] };
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          return { iceServers: data.iceServers };
        }
        return RTC_CONFIG;
      })
      .catch(() => RTC_CONFIG);
  }
  return cachedConfigPromise;
}
