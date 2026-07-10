// AUTOMATICALLY GENERATED TYPES - DO NOT EDIT

export type LookupValue = { key: string; label: string };
export type GeoLocation = { lat: number; long: number; info?: string };

export type AttachmentType = 'file' | 'note' | 'url' | 'json';
export interface Attachment {
  id: string;
  type: AttachmentType;
  label: string | null;
  value: string | null;
  active: boolean;
  createdat?: string | null;
  updatedat?: string | null;
}

export interface AttachmentInput {
  type: AttachmentType;
  label?: string;
  value: string;
  active?: boolean;
}

export interface Mitarbeiter {
  record_id: string;
  createdat: string;
  updatedat: string | null;
  fields: {
    vorname?: string;
    nachname?: string;
    abteilung?: string;
    telefon?: string;
    email?: string;
  };
}

export interface Auftraege {
  record_id: string;
  createdat: string;
  updatedat: string | null;
  fields: {
    titel?: string;
    beschreibung?: string;
    prioritaet?: LookupValue;
    status?: LookupValue;
    faelligkeitsdatum?: string; // Format: YYYY-MM-DD oder ISO String
    standort?: GeoLocation; // { lat, long, info }
    mitarbeiter?: string; // applookup -> URL zu 'Mitarbeiter' Record
    notizen?: string;
    dokumente?: string;
  };
}

export const APP_IDS = {
  MITARBEITER: '6a50eaa3fc86886dd1105858',
  AUFTRAEGE: '6a50eaa80f86deb47aa0b8fb',
} as const;


export const LOOKUP_OPTIONS: Record<string, Record<string, {key: string, label: string}[]>> = {
  'auftraege': {
    prioritaet: [{ key: "niedrig", label: "Niedrig" }, { key: "mittel", label: "Mittel" }, { key: "hoch", label: "Hoch" }, { key: "dringend", label: "Dringend" }],
    status: [{ key: "offen", label: "Offen" }, { key: "in_bearbeitung", label: "In Bearbeitung" }, { key: "abgeschlossen", label: "Abgeschlossen" }, { key: "storniert", label: "Storniert" }],
  },
};

export const FIELD_TYPES: Record<string, Record<string, string>> = {
  'mitarbeiter': {
    'vorname': 'string/text',
    'nachname': 'string/text',
    'abteilung': 'string/text',
    'telefon': 'string/tel',
    'email': 'string/email',
  },
  'auftraege': {
    'titel': 'string/text',
    'beschreibung': 'string/textarea',
    'prioritaet': 'lookup/select',
    'status': 'lookup/select',
    'faelligkeitsdatum': 'date/datetimeminute',
    'standort': 'geo',
    'mitarbeiter': 'applookup/select',
    'notizen': 'string/textarea',
    'dokumente': 'file',
  },
};

export const HUB_TOPOLOGY: Record<string, { field: string; entity: string }[]> = {
};

type StripLookup<T> = {
  [K in keyof T]: T[K] extends LookupValue | undefined ? string | LookupValue | undefined
    : T[K] extends LookupValue[] | undefined ? string[] | LookupValue[] | undefined
    : T[K];
};

// Helper Types for creating new records (lookup fields as plain strings for API)
export type CreateMitarbeiter = StripLookup<Mitarbeiter['fields']>;
export type CreateAuftraege = StripLookup<Auftraege['fields']>;