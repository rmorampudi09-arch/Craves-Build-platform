import { createMockRiderApi, DEMO_OTP } from './riderApi.mock';

function setup() {
  let clock = new Date(2026, 9, 19, 12, 0).getTime();
  const mock = createMockRiderApi({ latencyMs: () => 0, now: () => clock });
  return { ...mock, advance: (ms: number) => (clock += ms) };
}

async function acceptFirstOffer(mock: ReturnType<typeof setup>) {
  await mock.api.startShift('file:///selfie.jpg', 'android-id-1');
  mock.advance(13_000);
  const { offers } = await mock.api.postLocations([]);
  expect(offers).toHaveLength(1);
  return mock.api.acceptOffer(offers[0].offerId, 'k-accept');
}

describe('mock rider server', () => {
  it('offers an order after going online and locks it to the rider on accept', async () => {
    const mock = setup();
    const trip = await acceptFirstOffer(mock);
    expect(trip.step).toBe('TO_KITCHEN');
    expect((await mock.api.getHome()).activeTripId).toBe(trip.tripId);
    // The same idempotency key returns the same trip.
    expect(await mock.api.acceptOffer('anything', 'k-accept')).toEqual(trip);
  });

  it('walks one application from sign-up to fixes to approval, like ops decides it in the console', async () => {
    const mock = setup();
    mock.controls.startApplication();
    expect((await mock.api.getMe()).status).toBe('NOT_RIDER');
    await mock.api.signUp({ name: 'Ravi Kumar', language: 'en', vehicleKind: 'ELECTRIC', vehicleRegNumber: 'TS09EA1234', vehicleModel: 'Ather 450X', adult: true });
    let profile = await mock.api.getProfile();
    // The make and model is the vehicle's name; an electric scooter needs no PUC.
    expect(profile.vehicle).toMatchObject({ label: 'Ather 450X', kind: 'ELECTRIC' });
    expect(profile.documents.map(doc => `${doc.type}:${doc.status}`)).toEqual([
      'DL:MISSING',
      'RC:MISSING',
      'INSURANCE:MISSING',
      'PAN:MISSING',
      'BANK:MISSING',
      'SELFIE:MISSING',
    ]);
    for (const type of ['DL', 'RC', 'INSURANCE', 'PAN', 'BANK', 'SELFIE']) {
      await mock.api.uploadDocument(type, `file:///${type}.jpg`);
    }
    await mock.api.submitPayoutAccount({ method: 'BANK', holderName: 'Ravi Kumar', accountNumber: '123456789012', ifsc: 'HDFC0001234' });

    mock.controls.askForFixes();
    profile = await mock.api.getProfile();
    expect(profile.documents.find(doc => doc.type === 'DL')).toMatchObject({ status: 'REJECTED', reason: expect.stringContaining('blurry') });
    expect(profile.documents.find(doc => doc.type === 'RC')?.status).toBe('VERIFIED');
    expect(profile.payoutAccountSubmitted).toBeUndefined();
    expect(profile.payoutAccountReturned).toBe(true);

    // A new photo and the account again put it back with ops; the make and model stays when none is sent.
    await mock.api.uploadDocument('DL', 'file:///dl-2.jpg');
    await mock.api.submitPayoutAccount({ method: 'BANK', holderName: 'Ravi Kumar', accountNumber: '123456789012', ifsc: 'HDFC0001234' });
    await mock.api.signUp({ name: 'Ravi Kumar', language: 'en', vehicleKind: 'ELECTRIC', vehicleRegNumber: '', adult: true });
    profile = await mock.api.getProfile();
    expect(profile.documents.find(doc => doc.type === 'DL')?.status).toBe('PENDING');
    expect(profile.payoutAccountReturned).toBeUndefined();
    expect(profile.vehicle.label).toBe('Ather 450X');

    mock.controls.approveApplication();
    expect((await mock.api.getMe()).status).toBe('ACTIVE');
  });

  it('lets a pending rider correct their sign-up, setting aside an account sent in the old name', async () => {
    const mock = setup();
    mock.controls.setStatus('PENDING');
    // No plate on file yet, so one is needed.
    await expect(
      mock.api.signUp({ name: 'K Gopi', language: 'en', vehicleKind: 'PETROL', adult: true }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await mock.api.signUp({ name: 'K Gopi', language: 'en', vehicleKind: 'ELECTRIC', vehicleRegNumber: 'TS09EA1234', adult: true });
    await mock.api.submitPayoutAccount({ method: 'BANK', holderName: 'K Gopi', accountNumber: '123456784821', ifsc: 'HDFC0001234' });
    expect((await mock.api.getProfile()).payoutAccountSubmitted).toBe('xxxxxx4821');

    const me = await mock.api.signUp({
      name: 'Kancharla Gopi',
      language: 'te',
      vehicleKind: 'PETROL',
      vehicleRegNumber: 'TS08AB4821',
      adult: true,
    });
    expect(me).toMatchObject({ name: 'Kancharla Gopi', language: 'te', status: 'PENDING' });
    const profile = await mock.api.getProfile();
    expect(profile.vehicle).toEqual({ label: 'Petrol two-wheeler', regNumberMasked: 'TS08xx4821', kind: 'PETROL' });
    expect(profile.payoutAccountSubmitted).toBeUndefined();

    // An empty plate keeps the one on file.
    await mock.api.signUp({ name: 'Kancharla Gopi', language: 'en', vehicleKind: 'ELECTRIC', vehicleRegNumber: '', adult: true });
    expect((await mock.api.getProfile()).vehicle).toMatchObject({ kind: 'ELECTRIC', regNumberMasked: 'TS08xx4821' });
  });

  it('keeps what ops already checked: no new name after an accepted account or document, no other vehicle after the RC', async () => {
    const mock = setup();
    mock.controls.setStatus('PENDING');
    await mock.api.signUp({ name: 'K Gopi', language: 'en', vehicleKind: 'PETROL', vehicleRegNumber: 'TS08AB4821', adult: true });
    await mock.api.submitPayoutAccount({ method: 'BANK', holderName: 'K Gopi', accountNumber: '123456784821', ifsc: 'HDFC0001234' });
    await mock.api.uploadDocument('RC', 'file:///rc.jpg');
    mock.controls.acceptSignUp();
    const profile = await mock.api.getProfile();
    expect(profile.payoutAccountMasked).toBe('xxxxxx4821');
    expect(profile.documents.find(doc => doc.type === 'RC')?.status).toBe('VERIFIED');

    const details = { name: 'K Gopi', language: 'en' as const, vehicleKind: 'PETROL' as const, vehicleRegNumber: '', adult: true };
    await expect(mock.api.signUp({ ...details, name: 'Ravi Kumar' })).rejects.toMatchObject({ code: 'NAME_LOCKED' });
    await expect(mock.api.signUp({ ...details, vehicleKind: 'ELECTRIC' })).rejects.toMatchObject({ code: 'VEHICLE_LOCKED' });
    await expect(mock.api.signUp({ ...details, vehicleRegNumber: 'TS10AB1234' })).rejects.toMatchObject({ code: 'VEHICLE_LOCKED' });
    // The same words in another order, the same plate and a new language still save.
    expect(await mock.api.signUp({ ...details, name: 'Gopi K', language: 'hi' })).toMatchObject({ name: 'Gopi K', language: 'hi' });
  });

  it('expires an offer after 40 seconds', async () => {
    const mock = setup();
    await mock.api.startShift('file:///selfie.jpg', 'android-id-1');
    mock.advance(13_000);
    const { offers } = await mock.api.postLocations([]);
    mock.advance(41_000);
    await expect(
      mock.api.acceptOffer(offers[0].offerId, 'k'),
    ).rejects.toMatchObject({ code: 'OFFER_EXPIRED' });
  });

  it('reports a lost race as 409', async () => {
    const mock = setup();
    await mock.api.startShift('file:///selfie.jpg', 'android-id-1');
    mock.advance(13_000);
    const { offers } = await mock.api.postLocations([]);
    mock.controls.loseNextRace();
    await expect(
      mock.api.acceptOffer(offers[0].offerId, 'k'),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('walks the trip steps in order and credits pay on the right OTP', async () => {
    const mock = setup();
    const trip = await acceptFirstOffer(mock);
    await expect(
      mock.api.tripAction(trip.tripId, 'picked-up', undefined, 'a'),
    ).rejects.toMatchObject({
      code: 'STEP_CONFLICT',
    });
    await mock.api.tripAction(trip.tripId, 'arrived-pickup', undefined, 'b');
    await mock.api.tripAction(trip.tripId, 'picked-up', undefined, 'c');
    await mock.api.tripAction(trip.tripId, 'arrived-drop', undefined, 'd');
    await expect(
      mock.api.tripAction(
        trip.tripId,
        'delivered',
        { method: 'OTP', otp: '0000' },
        'e1',
      ),
    ).rejects.toMatchObject({ code: 'OTP_INVALID', status: 422 });
    const done = await mock.api.tripAction(
      trip.tripId,
      'delivered',
      { method: 'OTP', otp: DEMO_OTP },
      'e2',
    );
    expect(done.step).toBe('DELIVERED');
    const today = await mock.api.getEarnings('today');
    expect(today.trips[0]).toMatchObject({
      tripId: trip.tripId,
      status: 'CREDITED',
    });
  });

  it('counts down the OTP tries and locks on the fifth wrong code', async () => {
    const mock = setup();
    const trip = await acceptFirstOffer(mock);
    for (const [action, key] of [
      ['arrived-pickup', 'b'],
      ['picked-up', 'c'],
      ['arrived-drop', 'd'],
    ] as const) {
      await mock.api.tripAction(trip.tripId, action, undefined, key);
    }
    const tryOtp = (otp: string, key: string) =>
      mock.api.tripAction(
        trip.tripId,
        'delivered',
        { method: 'OTP', otp },
        key,
      );
    for (const left of [4, 3, 2, 1]) {
      await expect(tryOtp('0000', `wrong-${left}`)).rejects.toMatchObject({
        code: 'OTP_INVALID',
        status: 422,
        attemptsLeft: left,
      });
    }
    await expect(tryOtp('0000', 'wrong-0')).rejects.toMatchObject({
      code: 'OTP_LOCKED',
      status: 423,
      attemptsLeft: undefined,
    });
    await expect(tryOtp(DEMO_OTP, 'right')).rejects.toMatchObject({
      code: 'OTP_LOCKED',
      status: 423,
    });
    // Like the server: the lock asks Craves, who decides at the door; nothing the rider sends ends the trip.
    const active = await mock.api.getActiveTrip();
    expect(active).toMatchObject({ step: 'AT_DROP', opsCheckSince: expect.any(String) });
    await expect(
      mock.api.tripAction(
        trip.tripId,
        'delivered',
        { method: 'PHOTO', callsMade: 0 },
        'photo',
      ),
    ).rejects.toMatchObject({ code: 'OPS_CHECKING', status: 409 });
    expect((await mock.api.getActiveTrip())?.step).toBe('AT_DROP');
  });

  it('returns an opaque shift credential and refuses an unapproved phone once', async () => {
    const mock = setup();
    const shift = await mock.api.startShift('file:///selfie.jpg', 'android-id-1');
    expect(shift.shiftCredential).toEqual(expect.any(String));
    expect(Date.parse(shift.expiresAt)).toBe(
      new Date(2026, 9, 19, 24, 0).getTime(),
    ); // 12 hours after noon
    const device = {
      installationId: 'android-id-1',
      fcmToken: 'token',
      appVersion: '1.0.0',
      model: 'Redmi Note 13',
    };
    await expect(mock.api.registerDevice(device)).resolves.toBeUndefined();
    mock.controls.failNextDeviceCheck();
    await expect(mock.api.registerDevice(device)).rejects.toMatchObject({
      code: 'DEVICE_NOT_BOUND',
      status: 409,
    });
    await expect(mock.api.registerDevice(device)).resolves.toBeUndefined();
  });

  it('refuses a shift from an unapproved phone once, like the dev panel says', async () => {
    const mock = setup();
    mock.controls.failNextDeviceCheck();
    await expect(
      mock.api.startShift('file:///selfie.jpg', 'android-id-2'),
    ).rejects.toMatchObject({ code: 'DEVICE_NOT_BOUND', status: 409 });
    expect((await mock.api.getHome()).online).toBe(false);
    await expect(
      mock.api.startShift('file:///selfie.jpg', 'android-id-2'),
    ).resolves.toMatchObject({ shiftCredential: expect.any(String) });
  });

  it('has demo data for every screen: no weather banner, pay lines, sealed bag, WhatsApp', async () => {
    const mock = setup();
    expect((await mock.api.getHome()).banner).toBeUndefined();
    expect((await mock.api.getMe()).supportWhatsappUrl).toBe(
      'https://chat.whatsapp.com/demo',
    );
    await mock.api.startShift('file:///selfie.jpg', 'android-id-1');
    mock.advance(13_000);
    const [offer] = (await mock.api.postLocations([])).offers;
    // As the server sends it (FleetPay.quote): the component names the line in the rider's language.
    expect(offer.payLines[0]).toEqual({ component: 'base', label: 'base', amountPaise: 4000 });
    // The server's lines make up its locked pay; the app never adds them up itself.
    expect(
      offer.payLines.reduce((sum, line) => sum + line.amountPaise, 0),
    ).toBe(offer.payPaise);
    expect(offer.itemsCount).toBeGreaterThan(0);
    const trip = await mock.api.acceptOffer(offer.offerId, 'k');
    expect(trip).toMatchObject({
      sealed: true,
      chefReadyAt: expect.any(String),
      itemsCount: offer.itemsCount,
    });
  });

  it("the dev panel's Send an offer now sends a whole offer, items included", async () => {
    const mock = setup();
    await mock.api.startShift('file:///selfie.jpg', 'android-id-1');
    mock.controls.sendOfferNow();
    const [offer] = (await mock.api.postLocations([])).offers;
    expect(offer).toMatchObject({
      estMinutes: expect.any(Number),
      itemsCount: expect.any(Number),
      payLines: expect.any(Array),
    });
  });

  describe('Craves decides at the door', () => {
    async function atDoor(mock: ReturnType<typeof setup>) {
      const trip = await acceptFirstOffer(mock);
      await expect(
        mock.api.tripAction(trip.tripId, 'ask-craves', undefined, 'early'),
      ).rejects.toMatchObject({ code: 'STEP_CONFLICT' });
      for (const [action, key] of [
        ['arrived-pickup', 'b'],
        ['picked-up', 'c'],
        ['arrived-drop', 'd'],
      ] as const) {
        await mock.api.tripAction(trip.tripId, action, undefined, key);
      }
      return trip;
    }

    it('asks Craves once; a photo or refusal from an older app asks too and ends nothing', async () => {
      const mock = setup();
      const trip = await atDoor(mock);
      mock.controls.opsDecides(false);
      // Ops has nothing to decide before anyone asked.
      expect((await mock.api.getActiveTrip())?.step).toBe('AT_DROP');
      const asked = await mock.api.tripAction(trip.tripId, 'ask-craves', undefined, 'ask');
      expect(asked).toMatchObject({ step: 'AT_DROP', opsCheckSince: expect.any(String) });
      mock.advance(60_000);
      await expect(
        mock.api.tripAction(
          trip.tripId,
          'delivered',
          { method: 'PHOTO', callsMade: 2 },
          'photo',
        ),
      ).rejects.toMatchObject({ code: 'OPS_CHECKING', status: 409 });
      await expect(
        mock.api.tripAction(
          trip.tripId,
          'failed',
          { reason: 'CUSTOMER_REFUSED' },
          'refused',
        ),
      ).rejects.toMatchObject({ code: 'OPS_CHECKING', status: 409 });
      // Asked once: the time stays the first ask's.
      expect(await mock.api.getActiveTrip()).toMatchObject({
        step: 'AT_DROP',
        opsCheckSince: asked.opsCheckSince,
      });
    });

    it("fails the trip with the pay held when ops finds the order wasn't handed over", async () => {
      const mock = setup();
      const trip = await atDoor(mock);
      await mock.api.tripAction(trip.tripId, 'ask-craves', undefined, 'ask');
      mock.controls.opsDecides(false);
      expect(await mock.api.getActiveTrip()).toMatchObject({
        step: 'FAILED',
        opsCheckSince: expect.any(String),
        cancelReason: expect.stringContaining("wasn't handed over"),
      });
      expect((await mock.api.getEarnings('today')).trips[0]).toMatchObject({
        tripId: trip.tripId,
        status: 'HELD',
        holdReason: expect.stringContaining("wasn't handed over"),
      });
    });

    it('delivers the trip with full pay when ops finds the customer has the food', async () => {
      const mock = setup();
      const trip = await atDoor(mock);
      await mock.api.tripAction(trip.tripId, 'ask-craves', undefined, 'ask');
      mock.controls.opsDecides(true);
      expect((await mock.api.getActiveTrip())?.step).toBe('DELIVERED');
      expect((await mock.api.getEarnings('today')).trips[0]).toMatchObject({
        tripId: trip.tripId,
        status: 'CREDITED',
      });
    });

    it('still delivers with the right code while Craves decides', async () => {
      const mock = setup();
      const trip = await atDoor(mock);
      await mock.api.tripAction(trip.tripId, 'ask-craves', undefined, 'ask');
      const done = await mock.api.tripAction(
        trip.tripId,
        'delivered',
        { method: 'OTP', otp: DEMO_OTP },
        'code',
      );
      expect(done.step).toBe('DELIVERED');
      expect((await mock.api.getEarnings('today')).trips[0].status).toBe('CREDITED');
    });

    it('lets a rider who is not safe leave after pickup, with the pay held', async () => {
      const mock = setup();
      const trip = await atDoor(mock);
      const ended = await mock.api.tripAction(
        trip.tripId,
        'failed',
        { reason: 'UNSAFE' },
        'unsafe',
      );
      expect(ended).toMatchObject({ step: 'FAILED', cancelReason: 'UNSAFE' });
      expect((await mock.api.getEarnings('today')).trips[0].status).toBe('HELD');
    });
  });

  it('shows the order code chefs and customers see', async () => {
    const mock = setup();
    const trip = await acceptFirstOffer(mock);
    expect(trip.orderCode).toMatch(/^#[0-9A-F]{8}$/);
  });

  it('pages earnings with a cursor', async () => {
    const mock = setup();
    const first = await mock.api.getEarnings('week');
    expect(first.trips.length).toBeLessThanOrEqual(20);
    if (first.nextCursor) {
      const second = await mock.api.getEarnings('week', first.nextCursor);
      expect(second.trips[0].tripId).not.toBe(first.trips[0].tripId);
    }
  });

  it("the dev panel's privacy notice waits for the rider, who accepts only the version shown", async () => {
    const mock = setup();
    expect((await mock.api.getMe()).privacyNotice).toBeUndefined();
    mock.controls.publishPrivacyNotice();
    expect((await mock.api.getMe()).privacyNotice).toEqual({
      version: '1.0-demo',
      url: 'https://craves.in/privacy',
      accepted: false,
    });
    await expect(mock.api.acceptPrivacyNotice('0.9', 'en')).rejects.toMatchObject({ status: 409 });
    await mock.api.acceptPrivacyNotice('1.0-demo', 'te');
    expect((await mock.api.getMe()).privacyNotice?.accepted).toBe(true);
  });

  it('takes a break with no offers, comes back sooner, and keeps offers within the chosen distances', async () => {
    const mock = setup();
    await expect(mock.api.pauseShift(10)).rejects.toMatchObject({ code: 'NOT_ONLINE', status: 409 });
    await mock.api.startShift('file:///selfie.jpg', 'android-id-1');
    await expect(mock.api.pauseShift(4)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const { offersPausedUntil } = await mock.api.pauseShift(10);
    expect((await mock.api.getHome()).offersPausedUntil).toBe(offersPausedUntil);
    mock.advance(5 * 60_000);
    expect((await mock.api.postLocations([])).offers).toHaveLength(0);
    await mock.api.resumeShift();
    expect((await mock.api.getHome()).offersPausedUntil).toBeUndefined();

    expect(await mock.api.setPreferences({ maxPickupM: 1000, maxDropM: 3000 })).toEqual({ maxPickupM: 1000, maxDropM: 3000 });
    expect((await mock.api.getProfile()).preferences).toEqual({ maxPickupM: 1000, maxDropM: 3000 });
    mock.advance(13_000);
    const [offer] = (await mock.api.postLocations([])).offers;
    expect(offer.pickupDistanceM).toBeLessThanOrEqual(1000);
    expect(offer.dropDistanceM).toBeLessThanOrEqual(3000);
    expect(offer.reason).toMatchObject({ rule: 'NEAREST', atOnce: 3 });
  });

  it('saves a home spot, heads home for an hour with drops on the way, and always lets the rider stop or forget it', async () => {
    const mock = setup();
    await expect(mock.api.headHome()).rejects.toMatchObject({ code: 'NOT_ONLINE', status: 409 });
    await mock.api.startShift('file:///selfie.jpg', 'android-id-1');
    expect((await mock.api.getHome()).homeSaved).toBe(false);
    await expect(mock.api.headHome()).rejects.toMatchObject({ code: 'HOME_NOT_SAVED', status: 409 });
    await expect(mock.api.saveHomeSpot(Number.NaN, 78.39)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const { savedAt } = await mock.api.saveHomeSpot(17.46, 78.39);
    expect((await mock.api.getProfile()).homeSavedAt).toBe(savedAt);

    const { until } = await mock.api.headHome();
    expect(Date.parse(until) - Date.parse(savedAt)).toBe(3_600_000);
    expect((await mock.api.getHome()).headingHomeUntil).toBe(until);
    mock.advance(13_000);
    expect((await mock.api.postLocations([])).offers[0].reason).toMatchObject({ homeNearerM: 3200 });
    await mock.api.stopHeadingHome();
    expect((await mock.api.getHome()).headingHomeUntil).toBeUndefined();

    await mock.api.headHome();
    await mock.api.forgetHomeSpot();
    const home = await mock.api.getHome();
    expect(home).toMatchObject({ homeSaved: false });
    expect(home.headingHomeUntil).toBeUndefined();
    expect((await mock.api.getProfile()).homeSavedAt).toBeUndefined();
  });

  it('stops the shift when ops ends it', async () => {
    const mock = setup();
    await mock.api.startShift('file:///selfie.jpg', 'android-id-1');
    mock.controls.stopShift();
    expect(await mock.api.postLocations([])).toMatchObject({ stop: true });
    expect((await mock.api.getHome()).online).toBe(false);
  });
});
