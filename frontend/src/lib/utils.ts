import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function avatarGradient(seed: string) {
  const palettes = [
    "bg-[#c94a2e]",
    "bg-[#315f4b]",
    "bg-[#a96a12]",
    "bg-[#3d5573]",
    "bg-[#7a3f52]",
    "bg-[#58503f]",
    "bg-[#8a4b24]",
    "bg-[#45533a]",
  ];
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return palettes[hash % palettes.length];
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isImage(mime: string) {
  return mime.startsWith("image/");
}

export function isVideo(mime: string) {
  return mime.startsWith("video/");
}

export function isAudio(mime: string) {
  return mime.startsWith("audio/");
}

export function fileExtension(name: string) {
  const parts = name.split(".");
  return parts.length > 1 ? parts.pop()?.toUpperCase() ?? "FILE" : "FILE";
}

export function mentionTokens(content: string): string[] {
  return Array.from(content.matchAll(/@([a-z0-9_]{3,24})/gi)).map((match) =>
    match[1].toLowerCase(),
  );
}
