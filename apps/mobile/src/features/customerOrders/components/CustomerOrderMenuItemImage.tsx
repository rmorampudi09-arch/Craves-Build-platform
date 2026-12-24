import React, {useState} from 'react';
import {Image, StyleSheet, View} from 'react-native';
import {colors, radius} from '../../../design/tokens';
import {useCustomerOrderMenuItemImageQuery} from '../query/customerOrderCatalogQueries';
import {Icon} from '../../../shared/components/Icon';

interface Props {
  menuItemId: string;
  size?: number;
}

export function CustomerOrderMenuItemImage({menuItemId, size = 48}: Props) {
  const image = useCustomerOrderMenuItemImageQuery(menuItemId);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const frameStyle = {width: size, height: size} as const;

  if (image.data && image.data !== failedUrl) {
    return (
      <Image
        accessibilityIgnoresInvertColors
        onError={() => setFailedUrl(image.data)}
        source={{uri: image.data}}
        resizeMode="cover"
        style={[styles.frame, frameStyle]}
      />
    );
  }

  return (
    <View accessibilityElementsHidden style={[styles.frame, frameStyle]}>
      <Icon color={colors.textSecondary} name="meal" size={size / 2} surface={false} />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
});
