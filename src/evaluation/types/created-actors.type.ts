export interface CreatedRider {
  id: string;
  userId: string;
  token: string;
  capacity: number;
  lat: number;
  lng: number;
}

export interface CreatedRestaurant {
  id: string;
  userId: string;
  token: string;
}

export interface CreatedCustomer {
  id: string;
  userId: string;
  token: string;
}

export interface CreatedActors {
  riders: CreatedRider[];
  restaurants: CreatedRestaurant[];
  customers: CreatedCustomer[];
}