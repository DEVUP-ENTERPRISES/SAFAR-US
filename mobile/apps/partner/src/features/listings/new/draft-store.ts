import { create } from 'zustand';
import { INITIAL_LISTING_DRAFT, type ListingDraft } from '@catodrive/core/web/features/vehicles/new-listing';
import { vehicleApi } from '@catodrive/core/web/features/vehicles/api';

/** The wizard's draft and step, kept while the app runs so leaving the screen never loses the work. */
export const useListingDraft = create<{
  draft: ListingDraft;
  step: number;
  deliveryTouched: boolean;
  set: <K extends keyof ListingDraft>(k: K, v: ListingDraft[K]) => void;
  patch: (fn: (d: ListingDraft) => ListingDraft) => void;
  setDelivery: (next: ListingDraft['deliveryLocations']) => void;
  fillDefaultDelivery: (lat: number, lng: number) => Promise<void>;
  goTo: (step: number) => void;
  reset: () => void;
}>((set, get) => ({
  draft: INITIAL_LISTING_DRAFT,
  step: 0,
  deliveryTouched: false,
  set: (k, v) => set((s) => ({ draft: { ...s.draft, [k]: v } })),
  patch: (fn) => set((s) => ({ draft: fn(s.draft) })),
  setDelivery: (next) => set((s) => ({ deliveryTouched: true, draft: { ...s.draft, deliveryLocations: next } })),
  // Pre-fills the standard airport spots for the pickup area; never overwrites spots the host has edited.
  fillDefaultDelivery: async (lat, lng) => {
    const spots = await vehicleApi.deliveryDefaults(lat, lng).catch(() => null);
    if (!spots || get().deliveryTouched) return;
    set((s) => ({ draft: { ...s.draft, deliveryLocations: spots.map((l, i) => ({ ...l, id: `default-${i}-${Date.now()}` })) } }));
  },
  goTo: (step) => set({ step }),
  reset: () => set({ draft: INITIAL_LISTING_DRAFT, step: 0, deliveryTouched: false }),
}));
