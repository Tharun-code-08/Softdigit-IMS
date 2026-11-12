import { useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { Screen, Title, Card, Input, Button } from '@/components/ui';

export default function ApprovalsScreen() {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const query = useQuery({ queryKey: ['mobile-approvals'], queryFn: async () => unwrapData<{ data: { id: string; referenceNumber?: string; approvalType: string }[] }>((await api.get('/approvals', { params: { status: 'PENDING', limit: 50 } })).data) });
  const act = async (id: string, action: 'approve' | 'reject') => {
    setBusy(true); setError('');
    try { await api.post('/approvals/' + id + '/' + action, action === 'reject' ? { rejectionReason: reason } : {}); await query.refetch(); }
    catch { setError('Action failed. The request has not been removed.'); }
    finally { setBusy(false); }
  };
  return <Screen><Title>Approvals</Title>{query.isPending && <Text>Loading…</Text>}{(error || query.isError) && <Text accessibilityRole="alert">{error || 'Unable to load approvals'}</Text>}<Input accessibilityLabel="Rejection reason" placeholder="Reason required for rejection" value={reason} onChangeText={setReason} /><ScrollView>{query.data?.data.map((row) => <Card key={row.id}><Text>{row.referenceNumber ?? row.id} · {row.approvalType}</Text><Button label="Approve" disabled={busy} onPress={() => void act(row.id, 'approve')} /><Button label="Reject" disabled={busy || !reason.trim()} onPress={() => void act(row.id, 'reject')} /></Card>)}</ScrollView>{query.data?.data.length === 0 && <Text>No pending approvals.</Text>}</Screen>;
}
