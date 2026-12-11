// Sabre is the system of record. Avoid duplicating passenger PII locally.
export const databasePolicy = {
  storesPassengerData: false,
  systemOfRecord: "SABRE",
} as const;
