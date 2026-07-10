import type { Auftraege } from './app';

export type EnrichedAuftraege = Auftraege & {
  mitarbeiterName: string;
};
