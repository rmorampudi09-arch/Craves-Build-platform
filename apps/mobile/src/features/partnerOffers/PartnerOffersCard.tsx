import React from 'react';
import {Linking, Pressable, StyleSheet, Text, View} from 'react-native';
import {colors, fontWeight, spacing, touchTarget, typography} from '../../design/tokens';
import {Badge} from '../../shared/components/Badge';
import {Button} from '../../shared/components/Button';
import {indiaDateText} from '../partyOrders/indiaTime';
import {CopyButton, ErrorText, pageStyles, useAction} from '../partyOrders/pageParts';
import {partnerOffersApi, type PartnerOffer, type PartnerOfferClaim} from './partnerOffersApi';

export interface PartnerOffersCardProps {
  orderId: string;
}

/** Partner offers a delivered order unlocks. An extra on the order's page: with no offers, or when they cannot be read, nothing shows. */
export function PartnerOffersCard({orderId}: PartnerOffersCardProps) {
  const [offers, setOffers] = React.useState<PartnerOffer[]>([]);
  const [claims, setClaims] = React.useState<Record<string, PartnerOfferClaim>>({});

  React.useEffect(() => {
    let live = true;
    setOffers([]);
    const read = async () => {
      const found = await partnerOffersApi.forOrder(orderId);
      // Without the old claims the offer still shows, with a button that asks for its code again.
      const mine = found.some(offer => offer.claimed) ? await partnerOffersApi.claims().catch(() => []) : [];
      if (live) {
        setClaims(Object.fromEntries(mine.map(claim => [claim.offerId, claim])));
        setOffers(found);
      }
    };
    read().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [orderId]);

  if (!offers.length) {
    return null;
  }
  return (
    <View style={styles.list}>
      <View>
        <Text accessibilityRole="header" style={pageStyles.section}>Offers from Craves partners</Text>
        <Text style={pageStyles.muted}>For your order. Each partner sets its own terms.</Text>
      </View>
      {offers.map(offer => (
        <OfferCard
          key={offer.id}
          claim={claims[offer.id]}
          offer={offer}
          onClaim={async () => {
            const claim = await partnerOffersApi.claim(orderId, offer.id);
            setClaims(current => ({...current, [offer.id]: claim}));
          }}
        />
      ))}
    </View>
  );
}

function OfferCard({offer, claim, onClaim}: {offer: PartnerOffer; claim?: PartnerOfferClaim; onClaim: () => Promise<void>}) {
  const {busy, error, setError, run} = useAction();
  const ends = `Ends ${indiaDateText(offer.endsAt)}`;
  return (
    <View style={[pageStyles.card, pageStyles.padded]}>
      <View style={pageStyles.row}>
        <Text style={[styles.partner, pageStyles.flex]}>{offer.partnerName}</Text>
        {claim ? <Badge label="Claimed" tone="success" /> : <Text style={pageStyles.muted}>{ends}</Text>}
      </View>
      <Text style={styles.title}>{offer.title}</Text>
      {claim ? (
        <>
          {claim.code ? (
            <View style={pageStyles.row}>
              <View style={[pageStyles.input, pageStyles.flex, styles.code]}>
                <Text accessibilityLabel={`Code ${claim.code.split('').join(' ')}`} selectable style={styles.codeText}>{claim.code}</Text>
              </View>
              <CopyButton style={styles.copy} text={claim.code} />
            </View>
          ) : null}
          {claim.linkUrl ? (
            <Pressable
              accessibilityHint="Opens outside Craves"
              accessibilityRole="link"
              onPress={() => {
                setError('');
                Linking.openURL(claim.linkUrl!).catch(() => setError('The link could not be opened on this phone.'));
              }}
              style={styles.linkTap}>
              <Text style={styles.link}>Open {offer.partnerName}</Text>
            </Pressable>
          ) : null}
        </>
      ) : (
        <>
          {offer.description ? <Text style={pageStyles.muted}>{offer.description}</Text> : null}
          <Button label={offer.claimed ? 'Show it again' : offer.hasCode ? 'Get code' : 'Get offer'} loading={busy} onPress={() => run(onClaim)} />
        </>
      )}
      <ErrorText text={error} />
      <Text style={styles.terms}>{[offer.terms && `Terms: ${offer.terms}`, claim && `${ends}.`].filter(Boolean).join('\n')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  list: {gap: spacing.sm},
  partner: {color: colors.textPrimary, fontSize: typography.small, fontWeight: fontWeight.semibold},
  title: {color: colors.espressoBrown, fontSize: typography.body, fontWeight: fontWeight.bold},
  code: {justifyContent: 'center'},
  codeText: {color: colors.textPrimary, fontSize: typography.body, fontWeight: fontWeight.bold, letterSpacing: 1.4},
  copy: {minHeight: touchTarget.minimum, paddingHorizontal: spacing.md},
  linkTap: {minHeight: touchTarget.minimum, justifyContent: 'center', alignSelf: 'flex-start'},
  link: {color: colors.flameRedAccessible, fontSize: typography.small, fontWeight: fontWeight.semibold},
  terms: {color: colors.textSecondary, fontSize: 13, lineHeight: 18},
});
