import React from 'react';
import {uuid} from 'expo-modules-core';
import {toAppApiError} from '../../../core/http/apiError';
import {scheduledOrdersApi, type ScheduleRequest} from '../api/scheduledOrdersApi';
import {scheduleDays, type ScheduleDay} from '../domain/scheduleSlots';

const active = (schedule: ScheduleRequest | null) =>
  schedule && (schedule.status === 'PENDING_CHEF_CONFIRMATION' || schedule.status === 'CONFIRMED') ? schedule : null;

/** The checkout's schedule, or null when it has none (or it was taken back). */
export async function currentSchedule(checkoutId: string): Promise<ScheduleRequest | null> {
  try {
    return active(await scheduledOrdersApi.get(checkoutId));
  } catch (error) {
    if (toAppApiError(error).status === 404) {
      return null;
    }
    throw error;
  }
}

/** Books `time` for an unpaid checkout, or takes the booking back for null. The server keeps one booking, so an old one goes first. */
export async function bookTime(checkoutId: string, time: string | null): Promise<void> {
  const booked = await currentSchedule(checkoutId);
  if (booked && time && Date.parse(booked.requestedFulfilmentAt) === Date.parse(time)) {
    return;
  }
  if (booked) {
    await scheduledOrdersApi.withdraw(checkoutId);
  }
  if (time) {
    await scheduledOrdersApi.create(checkoutId, uuid.v4(), {requestedFulfilmentAt: time, requestedTimezone: 'Asia/Kolkata'});
  }
}

export interface CheckoutScheduleModel {
  /** The kitchens of this checkout take bookings, paid before the chef confirms. */
  available: boolean;
  /** The booked moment; null is "Deliver now". */
  time: string | null;
  days: () => ScheduleDay[];
  busy: boolean;
  error: string | null;
  /** True when the server took it. */
  choose: (time: string | null) => Promise<boolean>;
}

/** "Deliver now" or a booked time for the checkout being paid; everything stays hidden unless the server says it is supported. */
export function useCheckoutSchedule(checkoutId: string | null): CheckoutScheduleModel {
  const [read, setRead] = React.useState<{id: string; minLead: number; maxHorizon: number; time: string | null} | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setError(null);
    if (!checkoutId) {
      return undefined;
    }
    let live = true;
    const load = async () => {
      const {supported, paymentGate, effectiveMinLeadMinutes: minLead, effectiveMaxHorizonMinutes: maxHorizon} =
        await scheduledOrdersApi.getCapability(checkoutId);
      // Paying only after every chef agreed needs a second visit to pay, which the app does not have.
      if (!supported || paymentGate !== 'PAYMENT_BEFORE_CHEF_CONFIRMATION' || minLead === null || maxHorizon === null) {
        return;
      }
      const booked = await currentSchedule(checkoutId);
      if (live) {
        setRead({id: checkoutId, minLead, maxHorizon, time: booked?.requestedFulfilmentAt ?? null});
      }
    };
    load().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [checkoutId]);

  const current = checkoutId && read?.id === checkoutId ? read : null;
  const choose = async (time: string | null): Promise<boolean> => {
    if (!current || busy) {
      return false;
    }
    setBusy(true);
    setError(null);
    let failure: string | null = null;
    let kept: string | null = time;
    try {
      await bookTime(current.id, time);
    } catch (cause) {
      const refused = toAppApiError(cause);
      failure =
        refused.code === 'SCHEDULE_TIME_OUTSIDE_CONFIGURED_WINDOW' ? 'That time is not open for booking any more. Pick another one.' : refused.message;
      // What the server holds now is what will be delivered, so show that and nothing else.
      kept = await currentSchedule(current.id).then(
        booked => booked?.requestedFulfilmentAt ?? null,
        () => current.time,
      );
    }
    setRead(latest => (latest?.id === current.id ? {...latest, time: kept} : latest));
    setError(failure);
    setBusy(false);
    return failure === null;
  };

  return {
    available: current !== null,
    time: current?.time ?? null,
    days: () => (current ? scheduleDays(current.minLead, current.maxHorizon) : []),
    busy,
    error,
    choose,
  };
}
