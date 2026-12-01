export class GeoError extends Error {
  constructor(
    public reason: 'insecure' | 'unsupported' | 'denied' | 'unavailable' | 'timeout',
    message: string,
  ) {
    super(message);
  }
}

const MESSAGES: Record<GeoError['reason'], string> = {
  insecure: 'Your browser only shares your location over a secure (https) connection. Drop the pin on the map instead, or open the site with https.',
  unsupported: 'This browser cannot share your location. Drop the pin on the map instead.',
  denied: 'Location permission is blocked. Allow location for this site in your browser settings, or drop the pin on the map instead.',
  unavailable: 'Your device could not find your location right now. Drop the pin on the map instead.',
  timeout: 'Finding your location took too long. Try again outdoors, or drop the pin on the map instead.',
};

function once(opts: PositionOptions) {
  return new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, opts));
}

export async function getDevicePosition(): Promise<GeolocationPosition> {
  if (typeof window !== 'undefined' && !window.isSecureContext) throw new GeoError('insecure', MESSAGES.insecure);
  if (!('geolocation' in navigator)) throw new GeoError('unsupported', MESSAGES.unsupported);
  try {
    return await once({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  } catch (e) {
    const err = e as GeolocationPositionError;
    if (err.code === err.PERMISSION_DENIED) throw new GeoError('denied', MESSAGES.denied);
    try {
      return await once({ enableHighAccuracy: false, timeout: 10000, maximumAge: 120000 });
    } catch (e2) {
      const err2 = e2 as GeolocationPositionError;
      if (err2.code === err2.PERMISSION_DENIED) throw new GeoError('denied', MESSAGES.denied);
      if (err2.code === err2.TIMEOUT) throw new GeoError('timeout', MESSAGES.timeout);
      throw new GeoError('unavailable', MESSAGES.unavailable);
    }
  }
}

export const geoMessage = (e: unknown) => (e instanceof GeoError ? e.message : MESSAGES.unavailable);
