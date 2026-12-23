import React, {useEffect, useRef, useState, type ReactNode} from 'react';
import {AccessibilityInfo, Text, Vibration, View} from 'react-native';
import {useQueryClient} from '@tanstack/react-query';
import {Icon} from '../../../../shared/components';
import {borderWidth, colors, font, spacing, themedStyles} from '../../theme';
import type {RiderProfile} from '../../api/contract';
import {riderApi} from '../../api/riderApi';
import {BottomAction} from '../../components/BottomAction';
import {chooseDocumentPhoto, takeSelfie} from '../../components/DocumentPhoto';
import {ErrorLine} from '../../components/ErrorLine';
import {PaperDrawing} from '../../components/PaperDrawing';
import {Pop} from '../../components/Picks';
import {Points, SignInFrame, SignInTitle, signInStyles} from '../../components/SignInFrame';
import {isOptional} from '../../domain/application';
import {riderMessage} from '../../domain/problem';
import {riderKeys} from '../../state/riderQueries';
import {useStrings} from '../../strings/StringsProvider';
import {paperName} from './parts';

type Doc = RiderProfile['documents'][number];

// "Photo saved" shows this long, then the next paper comes (prototype v15: 0.8 s).
const SAVED_BEAT_MS = 800;
// The prototype's buzz for something done right.
const SAVED_BUZZ = 14;

/**
 * Takes a paper's photo and sends it: from the back camera or the gallery, the reference selfie only live from the front
 * camera. Resolves true once sent, false when the rider cancelled or refused the camera (then they were told how to allow
 * it); a failed upload throws.
 */
export function usePaperPhoto() {
  const {strings} = useStrings();
  const a = strings.account;
  return async (type: string): Promise<boolean> => {
    const uri =
      type === 'SELFIE'
        ? await takeSelfie({...strings.goOnline, cancel: strings.common.cancel, denied: strings.goOnline.cameraDenied, openSettings: a.openSettings})
        : await chooseDocumentPhoto({
            title: paperName(type, strings),
            take: a.apply.takePhoto,
            gallery: a.apply.fromGallery,
            cancel: strings.common.cancel,
            denied: a.cameraDenied,
            openSettings: a.openSettings,
          });
    if (!uri) {
      return false;
    }
    await riderApi.uploadDocument(type, uri);
    return true;
  };
}

/**
 * One paper per screen (prototype v15): a big drawing of it so it is known without reading, its name, where to point the
 * camera and three short photo tips. Take photo, or "I don't have it now" (never for the selfie). Once sent, a green tick
 * and "Photo saved", then the next paper by itself; coming back to a sent one offers Next and Take again. Ops's reason
 * shows on one sent back.
 */
export function PaperStep({
  type,
  doc,
  still,
  supportPhone,
  bar,
  onBack,
  onNext,
  onLater,
}: {
  type: string;
  doc?: Doc;
  /** Reduce motion, as the screen read it. */
  still: boolean;
  supportPhone: string;
  bar: ReactNode;
  onBack: () => void;
  onNext: () => void;
  onLater: () => void;
}) {
  const {strings, language} = useStrings();
  const a = strings.account;
  const t = a.apply.three;
  const queryClient = useQueryClient();
  const takePhoto = usePaperPhoto();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();
  // Each failure reads its words out again, even the same ones.
  const [attempt, setAttempt] = useState(0);
  // The beat ends with the newest onNext: the account may have reloaded meanwhile.
  const next = useRef(onNext);
  next.current = onNext;
  const status = doc?.status;
  const accepted = status === 'VERIFIED';
  const done = saved || status === 'PENDING' || accepted;
  const sentBack = !done && (status === 'REJECTED' || status === 'EXPIRED');
  const reason = sentBack ? (doc?.reason ?? (status === 'EXPIRED' ? a.expiredReason : undefined)) : undefined;

  useEffect(() => {
    if (!saved) {
      return undefined;
    }
    AccessibilityInfo.announceForAccessibility(t.saved);
    let live = true;
    let beat: ReturnType<typeof setTimeout> | undefined;
    // With TalkBack on, the rider moves on with Next: a screen that changed by itself would cut the words off.
    AccessibilityInfo.isScreenReaderEnabled().then(
      reading => {
        if (live && !reading) {
          beat = setTimeout(() => next.current(), SAVED_BEAT_MS);
        }
      },
      () => undefined,
    );
    return () => {
      live = false;
      clearTimeout(beat);
    };
  }, [saved, t.saved]);

  async function take() {
    // Taking it again stops the move on to the next paper.
    setSaved(false);
    setError(undefined);
    try {
      if (!(await takePhoto(type))) {
        return;
      }
      Vibration.vibrate(SAVED_BUZZ);
      setSaved(true);
      await queryClient.invalidateQueries({queryKey: riderKeys.profile});
    } catch (caught) {
      setError(riderMessage(caught, strings, language));
      setAttempt(n => n + 1);
    }
  }

  return (
    <SignInFrame
      onBack={onBack}
      supportPhone={supportPhone}
      bar={bar}
      footer={
        done ? (
          <>
            <BottomAction key="next" label={t.next} onPress={onNext} testID="rider-apply-next" />
            {accepted ? null : (
              <BottomAction key="again" label={t.takeAgain} variant="outline" leftIcon="camera-outline" onPress={take} testID={`rider-upload-${type}`} />
            )}
          </>
        ) : (
          <>
            <BottomAction
              key="take"
              label={type === 'SELFIE' ? t.takeSelfie : t.takePhoto}
              leftIcon="camera-outline"
              onPress={take}
              testID={`rider-upload-${type}`}
            />
            {type === 'SELFIE' ? null : <BottomAction key="later" label={t.notNow} variant="outline" onPress={onLater} testID="rider-apply-later" />}
          </>
        )
      }
      testID={`rider-apply-paper-${type}`}>
      <View style={styles.drawing}>
        <PaperDrawing type={type} />
        {done ? (
          <Pop still={still || !saved} style={styles.badge}>
            <Icon name="check" size={26} color={colors.onSuccess} surface={false} />
          </Pop>
        ) : null}
      </View>
      <SignInTitle>{isOptional(type) ? `${paperName(type, strings)} (${t.optional})` : paperName(type, strings)}</SignInTitle>
      {done ? (
        <View style={styles.state} testID="rider-paper-saved">
          <Icon name="check" size={20} color={colors.successText} surface={false} />
          <Text style={styles.stateText}>{accepted ? (type === 'BANK' ? a.nameMatches : a.docStatus.VERIFIED) : t.saved}</Text>
        </View>
      ) : (
        <Text style={signInStyles.sub}>{t.tips[type] ?? a.docHints[type]}</Text>
      )}
      {reason ? <ErrorLine text={reason} testID="rider-paper-reason" /> : null}
      {error ? <ErrorLine key={attempt} text={error} testID={`rider-upload-error-${type}`} /> : null}
      {/* What gets a paper accepted the first time; the selfie has its own words. */}
      {done || type === 'SELFIE' ? null : (
        <Points
          items={[
            {icon: 'white-balance-sunny', text: t.photoTips.light},
            {icon: 'crop-free', text: t.photoTips.corners},
            {icon: 'document', text: t.photoTips.original},
          ]}
          testID="rider-paper-tips"
        />
      )}
    </SignInFrame>
  );
}

const styles = themedStyles(c => ({
  // The drawing on a soft panel, as drawn.
  drawing: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.sm,
    marginTop: spacing.xxs,
    borderRadius: 20,
    borderWidth: borderWidth.strong,
    borderColor: c.border,
    backgroundColor: c.muted,
  },
  badge: {
    position: 'absolute',
    top: spacing.sm,
    right: spacing.sm,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.success,
  },
  state: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: -spacing.xxs},
  stateText: {fontFamily: font.bold, fontSize: 15, color: c.successText},
}));
