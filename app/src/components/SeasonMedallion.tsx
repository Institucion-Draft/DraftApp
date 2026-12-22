import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { seasonAccentColor, type SeasonKind } from '../lib/seasonColors';
import { useTheme } from '../theme';
import SeasonIcon from './SeasonIcon';

/** Círculo con el símbolo de la estación, en su color. kind null: Pretemporada General. */
export default function SeasonMedallion({
  kind,
  borderColor,
  style,
}: {
  kind: SeasonKind | null;
  borderColor: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, mode } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[
        {
          width: 24,
          height: 24,
          borderRadius: 12,
          borderWidth: 1.5,
          borderColor,
          backgroundColor: colors.background,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      <SeasonIcon kind={kind} color={seasonAccentColor(kind, mode)} size={15} />
    </View>
  );
}
