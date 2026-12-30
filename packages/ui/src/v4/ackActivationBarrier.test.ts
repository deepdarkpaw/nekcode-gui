import { expect, test } from "vitest";
import { createAckActivationBarrier } from "./ackActivationBarrier.js";

test("a fragmented initial turn may exceed 32 MB before ACK, but overflow still fails atomically", () => {
  const delivered: number[] = [];
  const barrier = createAckActivationBarrier<{
    topic: string;
    subscriptionId: string;
    index: number;
    data: string;
  }>((frame) => delivered.push(frame.index));
  const topic = "conversation/large";
  const token = barrier.begin(topic);
  const data = "a".repeat(1024 * 1024 - 1024);
  for (let index = 0; index < 40; index++)
    barrier.accept({ topic, subscriptionId: "large", index, data });
  expect(delivered).toHaveLength(0);
  barrier.bind(token, "large");
  barrier.activate("large");
  expect(delivered).toEqual(Array.from({ length: 40 }, (_, index) => index));
  const next = barrier.begin(topic);
  for (let index = 0; index < 68; index++)
    barrier.accept({ topic, subscriptionId: "overflow", index, data });
  expect(() => barrier.bind(next, "overflow")).toThrow("initialFrameStagingOverflow");
  expect(delivered).toHaveLength(40);
});
