import data from "../../public/data/venues.json";

export type Venue = { id: string; name: string; pavilion: string; type: string; lat: number; lng: number };

/** The 11 countries that count toward completion (bonus stops like the Refreshment Outpost don't). */
export const PAVILION_IDS: ReadonlySet<string> = new Set(data.pavilions.map((p) => p.id));
export const PAVILION_COUNT = PAVILION_IDS.size;
export const VENUES: ReadonlyMap<string, Venue> = new Map((data.venues as Venue[]).map((v) => [v.id, v]));
