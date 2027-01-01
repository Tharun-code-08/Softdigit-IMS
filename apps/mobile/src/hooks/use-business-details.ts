import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useShopScope } from '@/hooks/use-shop-scope';
import { fetchShops, shopKeys, type Shop } from '@/hooks/use-shops';
import { businessShop, isShopFirst, withoutGivenName, type BusinessForm, type BusinessRecords, type BusinessRequests } from '@/lib/business-details';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { SavedInPart } from '@/lib/kit/edit-rules';
import { classifySaveError } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

type ShopWithTax = Shop & { taxId?: string | null };
type Company = { companyName?: string | null; address?: string | null };

/** What the company, one of its shops and the person's own record hold now. `branch`: the name of the shop, when there are several. */
export type BusinessDetails = { companyId: string; shopId: string | null; branch: string | null; records: BusinessRecords };

/** `workingShop`: the shop whose address and GSTIN are shown, or '' for the first one. */
export async function readBusinessDetails(companyId: string, workingShop: string): Promise<BusinessDetails> {
  const [company, shops] = await Promise.all([
    api.get(`/companies/${companyId}`).then((res) => unwrapData<Company | null>(res.data)),
    fetchShops() as Promise<ShopWithTax[]>,
  ]);
  const { shop, isOneOfSeveral } = businessShop(shops, workingShop);
  return {
    companyId,
    shopId: shop?.id ?? null,
    branch: shop && isOneOfSeveral ? shop.shopName : null,
    records: {
      yourName: useAuthStore.getState().user?.name ?? '',
      companyName: withoutGivenName(company?.companyName ?? ''),
      companyAddress: company?.address ?? '',
      shopAddress: shop ? (shop.address ?? '') : null,
      gstin: shop?.taxId ?? '',
    },
  };
}

/** Read anew each time the page opens: a form that says nothing is set would lose what is. */
export function useBusinessDetails() {
  const companyId = useAuthStore((state) => state.user?.companyId) ?? '';
  const { shopId } = useShopScope();
  return useQuery({
    queryKey: ['business-details', companyId, shopId],
    enabled: companyId !== '',
    staleTime: 0,
    gcTime: 0,
    queryFn: () => readBusinessDetails(companyId, shopId),
  });
}

/** Sends the parts that were changed, in the order of `isShopFirst`. Each says the same however often it is sent. */
export function useSaveBusinessDetails() {
  const queryClient = useQueryClient();
  return async ({ companyId, shopId, records }: BusinessDetails, { company, shop, profile }: BusinessRequests): Promise<void> => {
    const parts: (() => Promise<void>)[] = [];
    if (company) {
      parts.push(async () => {
        await api.patch(`/companies/${companyId}`, company);
        const { companyName } = company;
        if (companyName) renameHere({ companyId, companyName });
      });
    }
    if (shop && shopId) {
      const sendShop = async () => {
        await api.patch(`/shops/${shopId}`, shop);
        void queryClient.invalidateQueries({ queryKey: shopKeys.all });
      };
      if (isShopFirst(records)) parts.unshift(sendShop);
      else parts.push(sendShop);
    }
    if (profile) {
      parts.push(async () => {
        await api.patch('/auth/profile', profile);
        renameHere({ name: profile.name });
      });
    }
    let isPartSaved = false;
    for (const send of parts) {
      try {
        await send();
        isPartSaved = true;
      } catch (error) {
        // Without an answer the records are read, and say what became of it.
        if (!isPartSaved || classifySaveError(error, false).end !== 'refused') throw error;
        throw new SavedInPart(`A part of it is saved. ${describeError(error).message} Save again for the rest.`);
      }
    }
  };
}

/** The names stand in the signed-in person, which is renewed only later. */
function renameHere({ companyId, companyName, name }: { companyId?: string; companyName?: string; name?: string }) {
  useAuthStore.setState(({ user }) =>
    user
      ? { user: { ...user, name: name ?? user.name, workspaces: user.workspaces?.map((one) => (companyName && one.companyId === companyId ? { ...one, companyName } : one)) } }
      : {},
  );
}

/** The server's names of the fields, by those of the form. */
export const BUSINESS_NAMES: Record<string, keyof BusinessForm> = { companyName: 'businessName', taxId: 'gstin', name: 'yourName' };
