import { useState } from 'react';
import { HolidayBanner } from '@/features/promo/HolidayBanner';
import { FlatList, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { ArrowRight, CalendarCheck, CreditCard, KeyRound, Search, UserCheck } from 'lucide-react-native';
import { Button, Card, Chip, Screen, Skeleton, Text, useTheme, radius, space } from '@catodrive/ui';
import { openInAppBrowser, webUrl } from '@catodrive/core';
import { useFacets, useTrending } from '@catodrive/core/web/features/vehicles/hooks';
import { useSearchBar } from '@catodrive/core/web/features/search/search-store';
import { SearchBar } from '@/features/search/SearchBar';
import { VehicleCard } from '@/features/vehicles/VehicleCard';

const STEPS = [
  { image: require('../../../assets/images/catodrive-find-the-one.webp'), title: 'Find the one', body: 'Browse our managed fleet by price, type or delivery. Every car is run by our own team.' },
  { image: require('../../../assets/images/catodrive-book-in-seconds.webp'), title: 'Book in minutes', body: 'Pick your protection, check out securely and get your confirmation right away.' },
  { image: require('../../../assets/images/catodrive-hit-the-road.webp'), title: 'Hit the road', body: 'Pick it up, or have our team bring it to your door, hotel or terminal. Keys in hand, on time.' },
];

const FLOW = [
  { icon: Search, label: 'Choose', body: 'The exact vehicle, with real photos and real details. Not a class or a placeholder.' },
  { icon: CreditCard, label: 'Check out', body: 'Choose your protection and pay on our secure checkout. Every price is shown before you pay.' },
  { icon: UserCheck, label: 'Verify', body: 'Your driver’s license and a selfie are checked online. No office visit, no line.' },
  { icon: CalendarCheck, label: 'Confirmed', body: 'The car is held for your dates the moment you book. Nobody else can take it.' },
  { icon: KeyRound, label: 'Drive', body: 'Meet us at pickup or get it delivered. Everything is on one reservation.' },
];

function Eyebrow({ children }: { children: string }) {
  return <Text variant="small" tone="primary" style={{ letterSpacing: 2 }}>{children.toUpperCase()}</Text>;
}

/** The website's homepage: hero photo with the search bar, cars ready to book, how it works, why CatoDrive, Asset Partners. */
export default function HomeScreen() {
  const { c } = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const facets = useFacets();
  const cities = facets.data?.cities ?? [];
  const [picked, setPicked] = useState('');
  const active = cities.find((x) => x.city === picked) ?? cities[0];
  const trending = useTrending(active?.lng, active?.lat);
  const setBar = useSearchBar((s) => s.patch);
  const cardWidth = Math.min(width * 0.82, 360);

  return (
    <Screen onRefresh={() => void Promise.all([facets.refetch(), trending.refetch()])} refreshing={facets.isRefetching || trending.isRefetching}>
      <View>
        <View style={[styles.hero, { backgroundColor: c.ink }]} accessibilityRole="header" accessibilityLabel="Skip the counter. The car comes to you.">
          <Image source={require('../../../assets/images/catodrive-hit-the-road.webp')} style={StyleSheet.absoluteFill} contentFit="cover" contentPosition={{ top: '35%' }} />
          <View style={[StyleSheet.absoluteFill, styles.scrim]} />
          <View style={styles.heroCopy}>
            <View style={styles.heroBadge}>
              <View style={[styles.dot, { backgroundColor: c.primary }]} />
              <Text variant="small" style={styles.heroBadgeText}>DFW · AIRPORT DELIVERY</Text>
            </View>
            <Text variant="display" style={styles.heroTitle}>Skip the counter.{'\n'}<Text variant="display" style={[styles.heroTitle, { color: 'rgba(255,255,255,0.6)' }]}>The car comes to you.</Text></Text>
            <Text style={styles.heroBody}>Premium cars, managed by our own team, delivered to your door, hotel or terminal.</Text>
          </View>
        </View>
        <View style={styles.overlap}>
          <SearchBar onSearch={() => router.navigate('/search')} />
          <HolidayBanner />
        </View>
      </View>

      <View style={styles.section}>
        <Eyebrow>Ready to book</Eyebrow>
        <Text variant="title">{active?.city ? `Available in ${active.city}` : 'Our vehicles'}</Text>
        {cities.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {cities.map((x) => (
              <Chip key={x.city} label={x.city} selected={x.city === active?.city} onPress={() => setPicked(x.city)} />
            ))}
          </ScrollView>
        ) : null}
        {trending.isPending ? (
          <View style={{ flexDirection: 'row', gap: space.md }}>
            <Skeleton height={320} width={cardWidth} round={radius.xl} />
          </View>
        ) : trending.data?.length ? (
          <>
            <FlatList
              horizontal
              data={trending.data}
              keyExtractor={(v) => v._id}
              renderItem={({ item }) => <VehicleCard vehicle={item} width={cardWidth} />}
              ItemSeparatorComponent={() => <View style={{ width: space.md }} />}
              showsHorizontalScrollIndicator={false}
              snapToInterval={cardWidth + space.md}
              decelerationRate="fast"
              style={{ marginHorizontal: -space.lg }}
              contentContainerStyle={{ paddingHorizontal: space.lg }}
            />
            <Button
              title="View all vehicles"
              variant="outline"
              icon={<ArrowRight size={18} color={c.foreground} />}
              onPress={() => {
                if (active?.city) setBar({ city: active.city, center: null });
                router.navigate('/search');
              }}
            />
          </>
        ) : (
          <Card>
            <Text tone="muted" center>
              No vehicles available right now -{' '}
              <Text tone="primary" variant="label" onPress={() => router.push('/contact')}>contact us</Text> to arrange a booking.
            </Text>
          </Card>
        )}
      </View>

      <View style={styles.section}>
        <Eyebrow>How it works</Eyebrow>
        <Text variant="title">No counter. No line. No paperwork.</Text>
        <Text tone="muted">Three steps from search to keys in hand.</Text>
        {STEPS.map((s, i) => (
          <View key={s.title} style={{ gap: space.sm }}>
            <Image source={s.image} style={styles.stepImage} contentFit="cover" accessibilityLabel={s.title} />
            <View style={styles.stepHead}>
              <View style={[styles.stepNum, { backgroundColor: c.primary }]}>
                <Text variant="label" style={{ color: c.primaryForeground }}>{i + 1}</Text>
              </View>
              <Text variant="heading">{s.title}</Text>
            </View>
            <Text tone="muted">{s.body}</Text>
          </View>
        ))}
      </View>

      <View style={[styles.partner, { backgroundColor: c.ink }]}>
        <Text variant="small" style={styles.panelEyebrow}>ONE RESERVATION, END TO END</Text>
        <Text variant="display" style={{ color: '#fff' }}>Pick the exact car.{'\n'}Get it at the curb.</Text>
        <Text style={styles.panelBody}>A real reservation on a real vehicle, held the moment you book it. Not a request form that somebody calls you back about.</Text>
        <View style={{ marginTop: space.sm }}>
          {FLOW.map(({ icon: Icon, label, body }, i) => (
            <View key={label} style={styles.flowRow}>
              <View style={styles.flowRail}>
                <View style={[styles.flowIcon, { backgroundColor: c.primary }]}>
                  <Icon size={18} color={c.primaryForeground} />
                </View>
                {i < FLOW.length - 1 ? <View style={styles.flowLine} /> : null}
              </View>
              <View style={styles.flowText}>
                <Text variant="heading" style={{ color: '#fff' }}>{label}</Text>
                <Text variant="caption" style={styles.panelBody}>{body}</Text>
              </View>
            </View>
          ))}
        </View>
      </View>

      <View style={[styles.partner, { backgroundColor: c.ink }]}>
        <Text variant="small" style={styles.panelEyebrow}>ASSET PARTNER PROGRAM</Text>
        <Text variant="display" style={{ color: '#fff' }}>
          Your car can pay <Text variant="display" style={{ color: 'rgba(255,255,255,0.55)' }}>for itself.</Text>
        </Text>
        <Text style={styles.panelBody}>We list it, price it, deliver it and service it. No calendar to manage and no guests to coordinate.</Text>
        <Button title="Become an Asset Partner" variant="secondary" icon={<ArrowRight size={18} color={c.foreground} />} onPress={() => void openInAppBrowser(webUrl('/asset-partners'))} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { aspectRatio: 4 / 5, maxHeight: 520, borderRadius: radius.xl + 10, overflow: 'hidden', justifyContent: 'flex-end' },
  scrim: { backgroundColor: 'rgba(12,10,8,0.42)' },
  heroCopy: { padding: space.xl, paddingBottom: 40 + space.xl, gap: space.md },
  heroBadge: { flexDirection: 'row', alignItems: 'center', gap: space.sm, alignSelf: 'flex-start', borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(255,255,255,0.1)', paddingHorizontal: space.md, paddingVertical: 6 },
  heroBadgeText: { color: '#fff', letterSpacing: 1.6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  heroTitle: { color: '#fff', fontSize: 36, lineHeight: 38 },
  heroBody: { color: 'rgba(255,255,255,0.8)' },
  panelEyebrow: { color: 'rgba(255,255,255,0.8)', letterSpacing: 2 },
  panelBody: { color: 'rgba(255,255,255,0.7)' },
  flowRow: { flexDirection: 'row', gap: space.md },
  flowRail: { alignItems: 'center', width: 36 },
  flowIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  flowLine: { flex: 1, width: 2, minHeight: 16, backgroundColor: 'rgba(255,255,255,0.14)', marginVertical: 4 },
  flowText: { flex: 1, gap: 2, paddingBottom: space.lg },
  overlap: { marginTop: -40, marginHorizontal: space.sm },
  section: { gap: space.md, marginTop: space.md },
  stepImage: { width: '100%', aspectRatio: 16 / 10, borderRadius: radius.xl },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  stepNum: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  partner: { borderRadius: radius.xl + 6, padding: space.xl, gap: space.md, marginTop: space.md },
});
