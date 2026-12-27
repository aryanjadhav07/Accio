export const EARTH_RADIUS_KM = 6371;
// Average urban delivery speed in km/h (accounts for city traffic signals).
export const DELIVERY_SPEED_KMH = 20;
// Minimum travel time in minutes even for very short distances (pickup + handoff).
export const MIN_TRAVEL_MINUTES = 5;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((EARTH_RADIUS_KM * c).toFixed(2));
}

export function calculateTravelMinutes(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new Error('Distance must be a non-negative finite number.');
  }
  const minutes = Math.ceil((distanceKm / DELIVERY_SPEED_KMH) * 60);
  return Math.max(MIN_TRAVEL_MINUTES, minutes);
}

export function calculateEtaMinutes(
  prepMinutes: number,
  distanceKm: number
): number {
  return prepMinutes + calculateTravelMinutes(distanceKm);
}
