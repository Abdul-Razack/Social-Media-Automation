import { Redis } from "ioredis";

export function connectRedis(url: string) {
  // BullMQ needs this setting so workers keep waiting for jobs if Redis restarts.
  const connection = new Redis(url, { maxRetriesPerRequest: null });
  connection.on("error", (error) => console.error("Redis connection problem:", error.message));
  return connection;
}
