export type Pharmacy = {
  id: string;
  name: string;
  /** E.164 number patients call. */
  voice_line: string | null;
  /** E.164 WhatsApp sender. */
  whatsapp_line: string | null;
  opening_hours: string | null;
  /** Free text the assistant may answer everyday questions from: address, services, payment, deliveries. */
  info?: string | null;
};

export const PHARMACY_COLUMNS = "id, name, voice_line, whatsapp_line, opening_hours, info";

/** What the assistant knows about the pharmacy itself. It answers everyday questions from this and nothing else. */
export function pharmacyInfo(pharmacy: Pick<Pharmacy, "opening_hours" | "info">): string {
  return [`Opening hours: ${pharmacy.opening_hours ?? "not on file"}.`, pharmacy.info?.trim() || "Nothing else is on file."].join("\n");
}
