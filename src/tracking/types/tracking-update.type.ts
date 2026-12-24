export interface TrackingUpdate {
  orderId: string;
  riderId: string;
  latitude: number;
  longitude: number;
  heading: number | null;
  speed: number | null;
  distanceKm: number;
  etaMinutes: number;
  recordedAt: number;
}