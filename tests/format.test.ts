import { describe, expect, it } from "vitest";
import { formatRemainingPercent, formatTimeUntilReset } from "../src/format";

const BASE_TIME = Date.parse("2026-12-02T20:00:00Z");

describe("formatTimeUntilReset", () => {
  it("formats multi-day durations as days and hours", () => {
    expect(formatTimeUntilReset("2026-12-09T16:30:00Z", BASE_TIME)).toBe(
      "6d 20h",
    );
  });

  it("omits zero hours on exact day boundaries", () => {
    expect(formatTimeUntilReset("2026-12-05T20:00:00Z", BASE_TIME)).toBe("3d");
  });

  it("formats sub-day durations as hours and minutes", () => {
    expect(formatTimeUntilReset("2026-12-03T00:45:00Z", BASE_TIME)).toBe(
      "4h 45m",
    );
  });

  it("formats sub-hour durations in minutes and sub-minute durations as <1m", () => {
    expect(formatTimeUntilReset("2026-12-02T20:36:20Z", BASE_TIME)).toBe("36m");
    expect(formatTimeUntilReset("2026-12-02T20:00:25Z", BASE_TIME)).toBe("<1m");
  });

  it("returns null for past, missing, or invalid reset timestamps", () => {
    expect(formatTimeUntilReset("2026-12-02T19:59:59Z", BASE_TIME)).toBeNull();
    expect(formatTimeUntilReset(null, BASE_TIME)).toBeNull();
    expect(formatTimeUntilReset("not-a-date", BASE_TIME)).toBeNull();
  });
});

describe("formatRemainingPercent", () => {
  it("rounds and clamps values into the 0..100 range", () => {
    expect(formatRemainingPercent(91.4)).toBe("91% left");
    expect(formatRemainingPercent(-5)).toBe("0% left");
    expect(formatRemainingPercent(104.2)).toBe("100% left");
  });
});
