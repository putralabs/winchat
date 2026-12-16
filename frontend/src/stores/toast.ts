import { create } from "zustand";

export type ToastTone = "default" | "success" | "danger";

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
}

interface ToastState {
  items: ToastItem[];
  push: (toast: Omit<ToastItem, "id">) => string;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>()((set, get) => ({
  items: [],
  push: (toast) => {
    const id = crypto.randomUUID();
    set((state) => ({ items: [...state.items, { ...toast, id }].slice(-4) }));
    window.setTimeout(() => get().dismiss(id), 5200);
    return id;
  },
  dismiss: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
}));

export function toast(title: string, options?: { description?: string; tone?: ToastTone }) {
  return useToastStore.getState().push({
    title,
    description: options?.description,
    tone: options?.tone ?? "default",
  });
}
