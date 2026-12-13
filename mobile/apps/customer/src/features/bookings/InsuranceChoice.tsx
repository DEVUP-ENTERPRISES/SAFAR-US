import { useState } from 'react';
import { View } from 'react-native';
import { Upload } from 'lucide-react-native';
import { Button, Card, Checkbox, Input, RadioCard, Text, useTheme, space } from '@catodrive/ui';
import { usePhotoUpload } from '@catodrive/core';
import { documentsApi } from '@catodrive/core/web/features/documents/api';
import type { ProtectionPlanOption } from '@catodrive/core/web/features/bookings/api';
import { fallbackConsent, perDayText, tripInsuranceText, usDateToDay, type InsuranceChoice as Choice } from '@catodrive/core/web/features/bookings/insurance-choice';

/** CatoDrive checkout: CatoDrive Insurance, or the guest's own card with the agreed fallback charge. */
export function InsuranceChoice({ plan, days, value, onChange, issue }: { plan: ProtectionPlanOption; days: number; value: Choice; onChange: (c: Choice) => void; issue: string | null }) {
  const { c } = useTheme();
  const photo = usePhotoUpload('insurance', 'library');
  const [typed, setTyped] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = async () => {
    setError(null);
    const up = await photo.upload();
    if (!up) return;
    setSaving(true);
    try {
      const doc = await documentsApi.create({ category: 'insurance', url: up.url, key: up.key });
      onChange({ ...value, documentId: doc._id, fileName: 'Insurance card' });
    } catch {
      setError('Your card didn’t upload. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ gap: space.sm }}>
      <Text variant="label">Insurance</Text>
      <RadioCard
        selected={value.kind === 'catodrive'}
        onPress={() => onChange({ ...value, kind: 'catodrive' })}
        title="CatoDrive Insurance"
        aside={perDayText(plan)}
        detail={`${tripInsuranceText(plan, days)} for ${days} ${days === 1 ? 'day' : 'days'}, added to your total. ${plan.description || 'Powered by Wheelbase'}.`}
      />
      <RadioCard selected={value.kind === 'own'} onPress={() => onChange({ ...value, kind: 'own' })} title="My own insurance" aside="$0" detail="Upload your insurance card. We check it before your trip." />
      {value.kind === 'own' ? (
        <Card style={{ gap: space.sm }}>
          <Button
            title={value.documentId ? 'Card uploaded · replace' : 'Upload your insurance card'}
            variant="outline"
            loading={photo.uploading || saving}
            icon={<Upload size={18} color={c.foreground} />}
            onPress={() => void upload()}
          />
          {error ? <Text tone="destructive" accessibilityRole="alert">{error}</Text> : null}
          <Input
            label="Policy end date"
            placeholder="MM/DD/YYYY"
            keyboardType="numbers-and-punctuation"
            value={typed}
            onChangeText={(t) => {
              setTyped(t);
              onChange({ ...value, expiresOn: usDateToDay(t) });
            }}
          />
          <Checkbox checked={value.agreed} onChange={(agreed) => onChange({ ...value, agreed })} label="I agree to the CatoDrive Insurance charge if my card isn't accepted">
            <Text variant="caption">{fallbackConsent(plan, days)}</Text>
          </Checkbox>
          {issue ? <Text variant="caption" tone="warning">{issue}</Text> : null}
        </Card>
      ) : null}
    </View>
  );
}
