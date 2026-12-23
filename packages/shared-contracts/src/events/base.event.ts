export interface EventEnvelope<T> {
  eventId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string | null;
  schemaVersion: number;
  publishedAt: string;
  payload: T;
  source: string;
}
