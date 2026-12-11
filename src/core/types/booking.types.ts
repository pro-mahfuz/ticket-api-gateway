import { z } from "zod";
import type { ContentSource } from "./offer.types";

const optionalUpper = z.string().trim().min(1).transform((v) => v.toUpperCase()).optional();

export const passengerSchema = z.object({
  typeCode: z.enum(["ADT", "CNN", "INF"]),
  givenName: z.string().trim().min(1).max(50).transform((v) => v.toUpperCase()),
  surname: z.string().trim().min(1).max(50).transform((v) => v.toUpperCase()),
  birthdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  genderCode: z.enum(["M", "F", "X", "U"]).optional(),
  title: optionalUpper,
  loyaltyProgram: z.object({
    carrierCode: z.string().trim().length(2).transform((v) => v.toUpperCase()),
    accountNumber: z.string().trim().min(1),
  }).optional(),
  identityDocument: z.object({
    documentNumber: z.string().trim().min(1),
    documentTypeCode: z.enum(["PT", "V", "R", "K"]),
    issuingCountryCode: z.string().trim().length(2).transform((v) => v.toUpperCase()),
    citizenshipCountryCode: optionalUpper,
    expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).optional(),
});

export const createBookingSchema = z.object({
  offerId: z.string().uuid(),
  passengers: z.array(passengerSchema).min(1).max(9),
  contact: z.object({
    phone: z.string().trim().min(6).max(30),
    email: z.string().email().optional(),
  }),
});

export type Passenger = z.infer<typeof passengerSchema>;
export type CreateBookingRequest = z.infer<typeof createBookingSchema>;

export interface BookingReference {
  provider: "SABRE";
  contentSource: ContentSource;
  pnr?: string;
  orderId?: string;
  providerBookingId: string;
}
