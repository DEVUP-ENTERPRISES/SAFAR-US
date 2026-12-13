---
name: us-market
description: CatoDrive is a US-only car rental (DFW first). Use for ANY change that shows or takes dates, times, money, prices, discounts, phone numbers, addresses, distances, taxes, IDs, legal or marketing copy, notifications, or anything a guest, host, runner or staff member reads - on the websites, the apps, emails, SMS or push.
---

# CatoDrive US market rules

CatoDrive serves US guests only. The team may sit in India, but nothing guest-facing may depend on where the viewer's device is.

## Time and dates
- **A trip's times belong to the car, not the viewer.** Show and take every pickup, return, window and deadline in the car's time zone (`timezoneForState(car.location.state)`, see `backend/src/shared/utils/us-timezone.ts`), and print the zone: "Fri, Dec 12, 10:00 AM CT".
- Never build trip times with `new Date(local)` or `toLocaleString` without a `timeZone`: that uses the viewer's device and moves a New York or California guest's pickup by 1-3 hours.
- Calendar dates with no time (birthday, license expiry) are midnight UTC: format with `timeZone: 'UTC'` (`formatDay`).
- The server works in UTC and converts with the car's zone (availability day keys, weekend and seasonal pricing, emails). Keep it that way.
- US formats: `en-US`, 12-hour clock with AM/PM, "Dec 12, 2026", week starts Sunday.

## Money and prices
- USD only, stored in cents, shown with `formatMoney` ("$1,838.74").
- **No fake reference prices.** A struck-through "was" price must be the car's real current price (FTC 16 CFR 233, Texas DTPA). Discounts shown must be the ones actually applied at checkout.
- Urgency must be real: a countdown only to a real end time, "only N left" only from live availability. Never invent demand, viewers or scarcity.
- Show the full price before payment, including the platform fee and taxes. Say "Taxes and fees at checkout" where they are not yet known.
- Sales/rental tax comes from config per state/city; never hardcode a rate.

## Distances, units, addresses
- Miles, °F, gallons and US addresses. Internal km values are converted with `kmToMiles` and `perKmToPerMile` before display.
- Addresses: street, city, two-letter state, 5-digit ZIP. State pickers use `us-states.ts`.
- Phone numbers: E.164, default country +1, shown as (214) 555-0123.

## Identity, payments, banking
- Driver's license (US state or international with passport), verified by Stripe Identity; minimum age from the car's insurance rule.
- Payments: Stripe (cards, Apple Pay, Google Pay, Klarna, Cash App). No UPI, no Indian wallets.
- Payouts: US bank routing (9 digits) + account number. The `ifscOrRouting` field is a legacy name; label it "Routing number".

## Messages and consent
- SMS needs opt-in and "Reply STOP to opt out" (TCPA). Marketing email needs an unsubscribe link (CAN-SPAM).
- Guest-facing words are plain US English: "license", "canceled", "color", "trip", "pickup", "return". No internal codes or field names.
- Late, damage and fee messages must state the real reason and the times in the car's zone.

## Privacy and accessibility
- Privacy policy and account deletion links must work (`/privacy`, `/delete-account`); honor delete and data-request rights (CCPA-style).
- WCAG 2.1 AA: contrast, labels, keyboard access (ADA).

## Before shipping any change
- [ ] Every trip time shown or entered is in the car's zone and labelled.
- [ ] Every price shown equals what checkout charges; no invented "was" price or urgency.
- [ ] Miles, USD, US formats; no km, ₹, +91 or DD/MM in guest UI.
- [ ] Copy reads like a US product; checked on web and app (they must match).
