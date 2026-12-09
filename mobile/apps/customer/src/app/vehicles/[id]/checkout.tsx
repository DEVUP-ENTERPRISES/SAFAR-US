import { Redirect, useLocalSearchParams } from 'expo-router';

// Every car books through Wheelbase now; old links and deep links land on that flow.
export default function CheckoutRedirect() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Redirect href={`/vehicles/${id}/book`} />;
}
