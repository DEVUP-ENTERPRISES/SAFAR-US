/** Opens a tab during the click itself, so browsers allow it; Wheelbase's checkout loads there once its link arrives. */
export function openCheckoutTab(): Window | null {
  const tab = window.open('', '_blank');
  if (!tab) return null;
  tab.opener = null;
  tab.document.title = 'Opening Wheelbase checkout…';
  tab.document.body.innerHTML = '<p style="font-family:system-ui,sans-serif;padding:24px">Opening Wheelbase checkout…</p>';
  return tab;
}

let checkoutTab: Window | null = null;

// Wheelbase can't send guests back, so checkout runs in its own tab while this one waits on the trip page and closes it once booked.
export function goToCheckout(tab: Window | null, url: string, bookingId: string, navigate: (path: string) => void): void {
  if (tab && !tab.closed) {
    tab.location.href = url;
    checkoutTab = tab;
    navigate(`/bookings/${encodeURIComponent(bookingId)}?checkout=1`);
  } else {
    window.location.assign(url);
  }
}

/** Closes the Wheelbase checkout tab this page opened, which brings the guest back here. */
export function closeCheckoutTab(): void {
  try {
    if (checkoutTab && !checkoutTab.closed) checkoutTab.close();
  } catch {
    // A tab the browser no longer lets us reach is left for the guest to close.
  }
  checkoutTab = null;
  window.focus();
}
