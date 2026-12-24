/** The words for "read it from a photo", in English or Telugu. */
const en = {
  reading: 'Reading the photo…',
  check: 'Check what was filled against your document: the reading can be wrong.',
  nothing: 'This could not be read from the photo. Type it in.',
  menuRead: 'Read dishes from a menu photo',
  menuFound: 'Dishes read from the photo',
  menuHint: 'Choose a dish to fill the form. Check every detail before you save: the reading can be wrong.',
  menuNone: 'No dishes could be read from this photo. Try a clearer photo, or add the dish by hand.',
  use: 'Use',
  close: 'Close this list',
  bankRead: 'Read from a passbook or cheque photo',
  bankCheck: 'Check these against your bank document: the reading can be wrong.',
  bankNothing: 'The bank details could not be read from this photo. Type them in.',
  idRead: 'Read name and date of birth from an ID photo',
  fssaiRead: 'Read the number from a photo of your FSSAI certificate',
};
const te: typeof en = {
  reading: 'ఫోటో చదువుతోంది…',
  check: 'నింపిన వివరాలను మీ పత్రంతో సరిచూడండి: చదివినది తప్పు కావచ్చు.',
  nothing: 'ఈ ఫోటో నుండి చదవలేకపోయాం. టైప్ చేయండి.',
  menuRead: 'మెనూ ఫోటో నుండి వంటకాలు చదవండి',
  menuFound: 'ఫోటో నుండి చదివిన వంటకాలు',
  menuHint: 'ఫారం నింపడానికి ఒక వంటకాన్ని ఎంచుకోండి. సేవ్ చేసే ముందు ప్రతి వివరం చూడండి: చదివినది తప్పు కావచ్చు.',
  menuNone: 'ఈ ఫోటో నుండి వంటకాలు చదవలేకపోయాం. స్పష్టమైన ఫోటో తీయండి, లేదా వంటకాన్ని చేతితో జోడించండి.',
  use: 'వాడండి',
  close: 'ఈ జాబితా మూసివేయండి',
  bankRead: 'పాస్‌బుక్ లేదా చెక్ ఫోటో నుండి చదవండి',
  bankCheck: 'వీటిని మీ బ్యాంక్ పత్రంతో సరిచూడండి: చదివినది తప్పు కావచ్చు.',
  bankNothing: 'ఈ ఫోటో నుండి బ్యాంక్ వివరాలు చదవలేకపోయాం. వాటిని టైప్ చేయండి.',
  idRead: 'ID ఫోటో నుండి పేరు, పుట్టిన తేదీ చదవండి',
  fssaiRead: 'మీ FSSAI సర్టిఫికెట్ ఫోటో నుండి నంబర్ చదవండి',
};

export function photoTextFor(locale: string): typeof en {
  return locale.toLowerCase().startsWith('te') ? te : en;
}

function phoneLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return 'en';
  }
}

// shortcut: the app has no language setting, so these lines follow the phone's language; move them into the app's strings when it gets one.
export const photoText = photoTextFor(phoneLocale());
