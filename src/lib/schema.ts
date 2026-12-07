import { z } from "zod";

const Name = z.string().trim().min(1).max(24);

export const MAX_CREW = 6;

export const CreateCrawlInput = z.object({
  team_name: z.string().trim().min(1).max(40),
  captain_name: Name,
  crew: z.array(Name).max(MAX_CREW - 1).default([]), // everyone besides the Captain
  direction: z.enum(["CLOCKWISE", "COUNTER_CLOCKWISE"]),
});

export const CheckInInput = z.object({
  id: z.string().uuid(),
  venue_id: z.string().min(1).max(64),
  drink_name: z.string().trim().min(1).max(80),
  drinkers: z.array(Name).min(1).max(MAX_CREW),
  rating: z.number().int().min(1).max(5).nullable().optional(),
  price_cents: z.number().int().min(0).max(100_000).nullable().optional(),
  notes: z.string().trim().max(280).nullable().optional(),
  checked_in_at: z.string().datetime().optional(), // when it was logged on the device (may be queued offline)
});

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const CODE_RE = /^[A-Z0-9]{4}$/;
