export interface NearbyRider {
  riderId: string;
  distanceKm: number;
  latitude: number;
  longitude: number;
  activeOrders: number;
  capacity: number;
}