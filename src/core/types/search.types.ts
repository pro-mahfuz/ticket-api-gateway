import { z } from "zod";

const airportCode = z.string().trim().length(3).regex(/^[A-Za-z]{3}$/).transform((v) => v.toUpperCase());
const currencyCode = z.string().trim().length(3).regex(/^[A-Za-z]{3}$/).transform((v) => v.toUpperCase());
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine(
  (value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)),
  "Invalid date",
);

export const searchRequestSchema = z.object({
  slices: z.array(z.object({
    origin: airportCode,
    destination: airportCode,
    departureDate: dateOnly,
  }).refine((slice) => slice.origin !== slice.destination, {
    message: "Origin and destination must differ",
  })).min(1).max(6),
  passengers: z.object({
    adults: z.number().int().min(1).max(9),
    children: z.number().int().min(0).max(8).default(0),
    infants: z.number().int().min(0).max(4).default(0),
  }).refine((p) => p.infants <= p.adults, {
    message: "Infants cannot exceed adults",
    path: ["infants"],
  }).refine((p) => p.adults + p.children <= 9, {
    message: "A maximum of 9 seated passengers is supported",
  }),
  cabinClass: z.enum(["ECONOMY", "PREMIUM_ECONOMY", "BUSINESS", "FIRST"]).default("ECONOMY"),
  currency: currencyCode.default("USD"),
  directOnly: z.boolean().default(false),
  maxResults: z.number().int().min(1).max(200).optional(),
});

export type SearchRequest = z.infer<typeof searchRequestSchema>;
