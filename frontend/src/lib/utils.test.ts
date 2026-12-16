import { describe, expect, it } from "vitest";
import {
  avatarGradient,
  clamp,
  cn,
  fileExtension,
  initials,
  isAudio,
  isImage,
  isVideo,
  mentionTokens,
} from "./utils";

describe("utils", () => {
  it("builds initials from display names", () => {
    expect(initials("Maya Chen")).toBe("MC");
    expect(initials("theo")).toBe("TH");
    expect(initials("   ")).toBe("?");
  });

  it("keeps avatar gradients stable for the same seed", () => {
    expect(avatarGradient("user-1")).toBe(avatarGradient("user-1"));
    expect(avatarGradient("user-1")).not.toBe(avatarGradient("user-2"));
  });

  it("clamps numbers into range", () => {
    expect(clamp(12, 0, 10)).toBe(10);
    expect(clamp(-2, 0, 10)).toBe(0);
    expect(clamp(4, 0, 10)).toBe(4);
  });

  it("detects media mime types", () => {
    expect(isImage("image/png")).toBe(true);
    expect(isVideo("video/mp4")).toBe(true);
    expect(isAudio("audio/webm")).toBe(true);
    expect(isImage("application/pdf")).toBe(false);
  });

  it("reads file extensions", () => {
    expect(fileExtension("report.pdf")).toBe("PDF");
    expect(fileExtension("archive.tar.gz")).toBe("GZ");
    expect(fileExtension("README")).toBe("FILE");
  });

  it("extracts mention tokens", () => {
    expect(mentionTokens("hey @maya and @theo_1, check this")).toEqual(["maya", "theo_1"]);
    expect(mentionTokens("no mentions")).toEqual([]);
  });

  it("merges class names", () => {
    expect(cn("px-2", false && "hidden", "px-4")).toContain("px-4");
  });
});
