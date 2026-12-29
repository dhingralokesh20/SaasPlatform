
import type { Producer, ProducerRecord } from "kafkajs";
import { kafka } from "./kafka.client";

export class KafkaProducerManager {
  private readonly producer: Producer;
  private connectPromise: Promise<void> | null = null;
  private connected = false;

  constructor() {
    this.producer = kafka.producer({
      allowAutoTopicCreation: false,
    });
  }

  async connect(): Promise<void> {
    if (this.connected) return;

    if (!this.connectPromise) {
      this.connectPromise = this.producer
        .connect()
        .then(() => {
          this.connected = true;
        })
        .catch((error: unknown) => {
          this.connectPromise = null;
          throw error;
        });
    }

    await this.connectPromise;
  }

  async publish(record: ProducerRecord): Promise<void> {
    if (!this.connected) {
      throw new Error("Kafka producer is not connected");
    }

    await this.producer.send({
      ...record,
      acks: -1,
    });
  }

  async disconnect(): Promise<void> {
    if (!this.connected) return;

    await this.producer.disconnect();

    this.connected = false;
    this.connectPromise = null;
  }
}

export const kafkaProducerManager = new KafkaProducerManager();
