import { ResourceScreen } from '@/components/ResourceScreen';
import { useState } from 'react';
import { View, Button } from 'react-native';
import { useMobileConfig } from '@/hooks/use-mobile-config';
export default function Search() {
  const [resource, setResource] = useState('products');
  const config = useMobileConfig();
  return <View style={{ flex: 1 }}><View>{['products', 'customers', 'suppliers'].filter((key) => config.data?.modules[key]?.usable).map((key) => <Button key={key} title={key} onPress={() => setResource(key)} />)}</View>{config.data?.modules[resource]?.usable && <ResourceScreen key={resource} resource={resource} />}</View>;
}
