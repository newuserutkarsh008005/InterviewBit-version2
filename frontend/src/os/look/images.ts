import { useSyncExternalStore } from "react";

/* Uploaded pictures stay in this browser only: the account API takes no image data. */
export type ImageKind = "wallpaper" | "avatar";
export const MAX_SIDE: Record<ImageKind, number> = { wallpaper: 1920, avatar: 256 };
export const imageKey = (kind: ImageKind, owner: string) => `ibos.${kind}.v1:${owner}`;

/** Scales down to fit, never up, keeping proportions. */
export function fitWithin(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const get = (kind: ImageKind, owner: string): string | null => { try { return localStorage.getItem(imageKey(kind, owner)); } catch { return null; } };

export const useImage = (kind: ImageKind, owner: string) => useSyncExternalStore(subscribe, () => get(kind, owner));

/** Resolves false when the browser refuses to store it (usually full). */
export function setImage(kind: ImageKind, owner: string, dataUrl: string | null): boolean {
  try {
    if (dataUrl === null) localStorage.removeItem(imageKey(kind, owner));
    else localStorage.setItem(imageKey(kind, owner), dataUrl);
    emit();
    return true;
  } catch { return false; }
}

/** Decodes, shrinks and re-encodes, so a phone photo does not fill the browser's storage. */
export async function shrinkImage(file: File, kind: ImageKind): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("That file is not an image.");
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("That image could not be read."); });
  const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_SIDE[kind]);
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", kind === "wallpaper" ? 0.8 : 0.85);
}
