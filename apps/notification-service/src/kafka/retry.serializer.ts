
import type { EachMessagePayload } from "kafkajs";
import type { OriginalKafkaMessage } from "./retry.types";

type KafkaMessage = EachMessagePayload["message"];

export function serializeOriginalMessage(
  topic: string,
  partition: number,
  message: KafkaMessage
): OriginalKafkaMessage {
  const headers: Record<string, string[]> = {};

  for (const [key, value] of Object.entries(message.headers ?? {})) {
    if (value === undefined) {
      continue;
    }

    const values = Array.isArray(value) ? value : [value];

    headers[key] = values.map((item) =>
      Buffer.from(item).toString("base64")
    );
  }

  return {
    topic,
    partition,
    offset: message.offset,

    keyBase64: message.key?.toString("base64") ?? null,
    valueBase64: message.value?.toString("base64") ?? null,

    timestamp: message.timestamp,
    headers,
  };
}

export function deserializeOriginalMessage(
  original: OriginalKafkaMessage
): {
  key: Buffer | null;
  value: Buffer | null;
  headers: Record<string, Buffer[]>;
} {
  const headers: Record<string, Buffer[]> = {};

  for (const [key, values] of Object.entries(original.headers ?? {})) {
    headers[key] = values.map((value) =>
      Buffer.from(value, "base64")
    );
  }

  return {
    key:
      original.keyBase64 === null
        ? null
        : Buffer.from(original.keyBase64, "base64"),

    value:
      original.valueBase64 === null
        ? null
        : Buffer.from(original.valueBase64, "base64"),

    headers,
  };
}
