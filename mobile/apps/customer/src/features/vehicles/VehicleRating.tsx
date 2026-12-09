import { View } from 'react-native';
import { Star } from 'lucide-react-native';
import { Badge, Text, useTheme } from '@catodrive/ui';
import type { Vehicle } from '@catodrive/core/web/features/vehicles/types';

type RatingFields = Pick<Vehicle, 'ratingAvg' | 'ratingCount'>;

// Only reviews earned on CatoDrive are shown; ratings from other platforms stay in admin.
export function VehicleRating({ vehicle }: { vehicle: RatingFields }) {
  const { c } = useTheme();
  if (!(vehicle.ratingCount > 0)) return <Badge label="New" tone="primary" />;
  const avg = vehicle.ratingAvg;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }} accessibilityLabel={`Rated ${avg.toFixed(1)}`}>
      <Star size={14} color={c.primary} fill={c.primary} />
      <Text variant="label">{avg.toFixed(1)}</Text>
      <Text variant="caption" tone="muted">({vehicle.ratingCount})</Text>
    </View>
  );
}
