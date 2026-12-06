import React from 'react';
import {Image, Pressable, StyleSheet, Text, View} from 'react-native';
import {borderWidth, colors, iconSize, radius, spacing, textDefaults, typography} from '../../../design/tokens';
import {Icon} from '../../../shared/components/Icon';
import {ChefSheet, ListGroup, ListRow, useChefToast} from '../../chefShell/components/ui';
import {chefMenuApi, type ChefMenuItem, type ChefMenuItemImage} from '../api/chefMenuApi';
import {addDishPhoto, pickDishPhoto, type DishPhotoSource} from './dishPhoto';

/** The server keeps at most this many photos for one dish (catalog `MAX_MENU_ITEM_IMAGES`). */
export const DISH_PHOTO_LIMIT = 5;

interface Props {
  dish: ChefMenuItem;
  disabled: boolean;
  /** Reloads the dish after a photo was added, removed or made the cover. */
  onChanged: () => Promise<void>;
}

/**
 * Every saved photo of a dish under its cover: tap one to make it the cover or remove it, and add up to five.
 * Each action saves at once, like the dish's on/off switch; Save changes is not needed for photos here.
 */
export function DishPhotoStrip({dish, disabled, onChanged}: Props) {
  const toast = useChefToast();
  const [open, setOpen] = React.useState<ChefMenuItemImage | 'add' | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // A sheet must be gone before the camera or gallery opens over it.
  const afterSheet = React.useRef<(() => void) | null>(null);
  React.useEffect(() => {
    if (open !== null || !afterSheet.current) {
      return;
    }
    const next = afterSheet.current;
    afterSheet.current = null;
    next();
  }, [open]);

  const images = dish.images;
  if (!images.length) {
    return null;
  }
  const locked = disabled || busy;

  /** `action` answers a problem in plain words, null when it saved, or undefined when nothing was done (a cancelled pick). */
  const run = (action: () => Promise<string | null | undefined>, done: string) => {
    afterSheet.current = () => {
      setBusy(true);
      setError(null);
      action()
        .then(async problem => {
          if (problem === undefined) {
            return;
          }
          if (problem) {
            setError(problem);
            return;
          }
          await onChanged().catch(() => undefined);
          toast.show(done);
        })
        .catch(() => setError("That didn't save. Check your connection and try again."))
        .finally(() => setBusy(false));
    };
    setOpen(null);
  };
  const add = (source: DishPhotoSource) =>
    run(async () => {
      const picked = await pickDishPhoto(source);
      if (!picked) {
        return undefined;
      }
      if ('error' in picked) {
        return picked.error;
      }
      const sent = await addDishPhoto(dish.id, picked.photo);
      return sent === true
        ? null
        : sent === 'limit'
          ? `This dish already has ${DISH_PHOTO_LIMIT} photos. Remove one first.`
          : "The photo didn't upload. Try again.";
    }, 'Photo added');

  const chosen = open && open !== 'add' ? open : null;
  return (
    <View style={styles.root}>
      <View style={styles.row}>
        {images.map((image, index) => (
          <Pressable
            key={image.id}
            accessibilityLabel={`Photo ${index + 1}${image.primary ? ', cover' : ''}`}
            accessibilityRole="button"
            disabled={locked}
            onPress={() => setOpen(image)}
            style={({pressed}) => [styles.thumb, image.primary && styles.thumbCover, pressed && styles.pressed]}>
            {image.publicUrl ? (
              <Image accessibilityIgnoresInvertColors resizeMode="cover" source={{uri: image.publicUrl}} style={styles.fill} />
            ) : (
              <Icon color={colors.borderStrong} name="image" size={iconSize.md} surface={false} />
            )}
          </Pressable>
        ))}
        {images.length < DISH_PHOTO_LIMIT ? (
          <Pressable
            accessibilityLabel="Add another photo"
            accessibilityRole="button"
            disabled={locked}
            onPress={() => setOpen('add')}
            style={({pressed}) => [styles.thumb, styles.add, pressed && styles.pressed]}>
            <Icon color={colors.flameRedAccessible} name="plus" size={iconSize.md} surface={false} />
          </Pressable>
        ) : null}
      </View>
      <Text allowFontScaling={textDefaults.allowFontScaling} style={styles.caption}>
        {images.length} of {DISH_PHOTO_LIMIT} photos. Customers see the cover first. Tap a photo to change it.
      </Text>
      {error ? (
        <Text accessibilityLiveRegion="assertive" style={styles.error}>{error}</Text>
      ) : null}

      <ChefSheet
        onClose={() => setOpen(null)}
        title={chosen ? `Photo ${images.findIndex(image => image.id === chosen.id) + 1}` : 'Photo'}
        visible={chosen !== null}>
        <ListGroup>
          {chosen && !chosen.primary ? (
            <ListRow
              icon="star"
              onPress={() =>
                run(async () => {
                  await chefMenuApi.setPrimaryImage(dish.id, chosen.id);
                  return null;
                }, 'Cover changed')
              }
              title="Make this the cover"
            />
          ) : null}
          <ListRow
            destructive
            icon="trash"
            onPress={() =>
              run(async () => {
                if (chosen) {
                  await chefMenuApi.deleteImage(dish.id, chosen.id);
                }
                return null;
              }, 'Photo removed')
            }
            title="Remove photo"
          />
        </ListGroup>
      </ChefSheet>
      <ChefSheet onClose={() => setOpen(null)} title="Add a photo" visible={open === 'add'}>
        <ListGroup>
          <ListRow icon="camera" onPress={() => add('camera')} title="Take photo" />
          <ListRow icon="image" onPress={() => add('gallery')} title="Choose from gallery" />
        </ListGroup>
      </ChefSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {marginTop: spacing.xs, gap: spacing.xs},
  row: {flexDirection: 'row', gap: spacing.xs},
  thumb: {
    width: 60,
    height: 48,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: borderWidth.standard,
    borderColor: colors.border,
    backgroundColor: colors.surfaceMuted,
  },
  thumbCover: {borderWidth: borderWidth.strong, borderColor: colors.flameRedAccessible},
  add: {borderStyle: 'dashed', borderWidth: borderWidth.focus, borderColor: colors.borderStrong, backgroundColor: colors.white},
  fill: {width: '100%', height: '100%'},
  pressed: {opacity: 0.6},
  caption: {color: colors.textSecondary, fontSize: typography.small},
  error: {color: colors.flameRedAccessible, fontSize: typography.small},
});
