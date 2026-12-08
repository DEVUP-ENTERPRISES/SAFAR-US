import { ConflictError } from '../../../core/errors/app-error';
import type { VehicleDoc } from '../../vehicles/infrastructure/vehicle.model';
import { wheelbaseApi, wheelbaseApiConfigured } from '../infrastructure/wheelbase-api.client';
import { wheelbaseWriteError } from './wheelbase-calendar.service';

type Car = Pick<VehicleDoc, 'wheelbase' | 'listing' | 'pricing'>;
export interface ListingEdit { title?: string; description?: string; dailyPrice?: number }

/** What of an edit Wheelbase also holds: the price on every linked car, the words only on cars imported from Wheelbase. */
export function wheelbaseChanges(car: Car, edit: ListingEdit): { name?: string; description?: string; price_per_day?: number } {
  const wb = car.wheelbase;
  if (!wb?.rentalId) return {};
  const imported = wb.linkedBy === 'import';
  const body: { name?: string; description?: string; price_per_day?: number } = {};
  if (edit.dailyPrice !== undefined && Math.round(edit.dailyPrice) !== Math.round(car.pricing?.dailyPrice ?? -1)) body.price_per_day = Math.round(edit.dailyPrice);
  if (imported && edit.title !== undefined && edit.title.trim() && edit.title.trim() !== car.listing?.title) body.name = edit.title.trim();
  if (imported && edit.description !== undefined && edit.description !== car.listing?.description) body.description = edit.description;
  return body;
}

/** Sends the edit to Wheelbase before CatoDrive saves it, so the next sync cannot quietly undo it; a refusal stops the save. */
export async function pushListingEdit(car: Car, edit: ListingEdit): Promise<void> {
  const body = wheelbaseChanges(car, edit);
  if (!Object.keys(body).length) return;
  if (!wheelbaseApiConfigured()) {
    throw new ConflictError('This car’s price and listing text come from Wheelbase. Change them in the Wheelbase dashboard.', 'EDIT_IN_WHEELBASE');
  }
  try {
    await wheelbaseApi.updateListing(car.wheelbase!.rentalId, body);
  } catch (err) {
    wheelbaseWriteError(err, 'Changing this car on Wheelbase');
  }
}

/** Photos on a car imported from Wheelbase are copied from it on every sync, so they are changed there. */
export function assertPhotosEditable(car: Pick<VehicleDoc, 'wheelbase'>): void {
  if (car.wheelbase?.rentalId && car.wheelbase.linkedBy === 'import') {
    throw new ConflictError('This car’s photos come from Wheelbase. Change them in the Wheelbase dashboard and they appear here on the next sync.', 'EDIT_IN_WHEELBASE');
  }
}
