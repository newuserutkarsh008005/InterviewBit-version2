import { describe, expect, it } from "vitest";
import { SayStream, takeSentences } from "../src/modules/voice/say-stream.js";

const feed = (json: string, size: number) => { const s = new SayStream(); for (let i = 0; i < json.length; i += size) s.push(json.slice(i, i + size)); return s; };

describe("SayStream", () => {
  const json = JSON.stringify({ moveOn: true, say: 'He said "hi"\nthen left \u00e9 \\ done.', note: "x" });
  it("decodes the reply the same way however it is cut up", () => {
    for (const size of [1, 2, 3, 5, 11, 1000]) {
      const s = feed(json, size);
      expect(s.say).toBe('He said "hi"\nthen left \u00e9 \\ done.');
      expect(s.moveOn).toBe(true);
      expect(s.finished).toBe(true);
    }
  });
  it("knows nothing until the keys have been written, and follows the reply as it grows", () => {
    const s = new SayStream();
    s.push('{"moveOn": fal'); expect(s.moveOn).toBeUndefined();
    s.push('se, "say": "Hello th'); expect(s.moveOn).toBe(false); expect(s.say).toBe("Hello th");
    s.push('ere. Ok'); expect(s.say).toBe("Hello there. Ok"); expect(s.finished).toBe(false);
  });
  it("holds back half an escape", () => {
    const s = new SayStream(); s.push('{"say": "a\\'); expect(s.say).toBe("a");
    s.push('nb"}'); expect(s.say).toBe("a\nb");
  });
});

describe("takeSentences", () => {
  it("returns only finished sentences and keeps the tail", () => {
    expect(takeSentences("One. Two! Thr")).toEqual({ sentences: ["One.", "Two!"], rest: "Thr" });
    expect(takeSentences("No end yet")).toEqual({ sentences: [], rest: "No end yet" });
    expect(takeSentences('He said "stop." Then')).toEqual({ sentences: ['He said "stop."'], rest: "Then" });
  });
});
