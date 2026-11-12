import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ScrollView, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { Screen, Title, Input, Button, Card } from './ui';
import { useMobileConfig } from '@/hooks/use-mobile-config';

type Row = Record<string, unknown>;
export function ResourceScreen({ resource, detail = false }: { resource: string; detail?: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const config = useMobileConfig();
  const hidden = config.data?.modules[resource]?.config.hiddenFields;
  const query = useQuery({ queryKey: ['mobile-resource', resource, detail ? id : page, search, cursors], queryFn: async () => { const response = await api.get('/' + resource + (detail ? '/' + encodeURIComponent(id) : ''), { params: detail ? undefined : resource === 'products' ? { search, page, limit: 25 } : { ...(resource === 'invoices' ? {} : { search }), cursor: cursors.at(-1), take: 25 } }); const body = unwrapData<unknown>(response.data); return !detail && Array.isArray(body) ? { items: body, meta: response.data.meta } : body; } });
  const value = query.data as { items?: Row[]; data?: Row[]; meta?: { hasMore?: boolean; nextCursor?: string } } | undefined;
  const rows = (detail ? (query.data ? [query.data] : []) : Array.isArray(value) ? value : value?.items ?? value?.data ?? []) as Row[];
  return <Screen><Title>{resource}</Title>{!detail && resource !== 'invoices' && <Input accessibilityLabel="Search" placeholder="Search" value={search} onChangeText={(text) => { setSearch(text); setPage(1); setCursors([undefined]); }} />}{query.isPending && <Text>Loading…</Text>}{query.isError && <Text accessibilityRole="alert">Unable to load. Check your access and connection.</Text>}<ScrollView>{rows.map((row, index) => <Pressable key={String(row.id ?? index)} onPress={() => { if (!detail) router.push(('/' + resource + '/' + row.id) as Href); }}><Card>{Object.entries(row).filter(([key]) => !Array.isArray(hidden) || !hidden.includes(key)).filter(([, item]) => item !== null && ['string', 'number', 'boolean'].includes(typeof item)).map(([key, item]) => <Text key={key}>{key}: {String(item)}</Text>)}</Card></Pressable>)}</ScrollView>{!query.isPending && !query.isError && rows.length === 0 && <Text>No matching records.</Text>}{!detail && <><Button label="Previous" disabled={page === 1} onPress={() => { setPage(page - 1); setCursors((rows) => rows.slice(0, -1)); }} /><Button label="Next" disabled={resource === 'products' ? rows.length < 25 : !value?.meta?.hasMore} onPress={() => { setPage(page + 1); setCursors((rows) => [...rows, value?.meta?.nextCursor]); }} /></>}</Screen>;
}
