import { Prisma } from '@prisma/client';

/**
 * Every table of the CRM, and what happens to it when a person's data is deleted (`erasure.service.ts`). A new table has
 * to be written down here: whoever adds it then thinks of the person whose details it may hold.
 */
const GONE = 'deleted, with the person or the record it hangs on';
const NOBODY = 'holds nothing of a person';
const TABLES: Record<string, string> = {
  CrmPerson: GONE, CrmContactPoint: GONE, CrmContactPermission: GONE, CrmContact: GONE, CrmLead: GONE, CrmActivity: GONE, CrmLeadEvent: GONE, CrmLeadScore: GONE, CrmTask: GONE, CrmDealContact: GONE,
  CrmConversation: GONE, CrmPeriod: GONE, CrmMessage: GONE, CrmSubmission: GONE, CrmSubmissionFile: GONE, CrmAutomationRun: GONE, CrmAutomationStep: GONE, CrmReferral: GONE,
  CrmOrganisation: 'stays as a business; gone when it came with this person only',
  CrmDeal: 'open ones are deleted; won and lost ones lose the name, the title and the note', CrmDealEvent: 'of a kept deal: its details are emptied', CrmDealItem: 'products and amounts of a kept deal',
  CrmCampaignRecipient: 'name, number and text are emptied; the figures stay',
  CrmCareItem: 'deleted, unless others stand for the same customer', CrmFeedback: 'as CrmCareItem', CrmComplaint: 'as CrmCareItem; one of somebody who is no customer goes with the person',
  CrmImport: 'the old values of this person are taken out', CrmInbound: 'kept 7 days for a repeat, then removed by itself', CrmAiRun: 'costs only; loses its lead',
  CrmMeeting: GONE, CrmMeetingPerson: GONE, CrmVisit: GONE, CrmVisitPlace: GONE, CrmLoyaltyEntry: 'figures of the invoices, which stay; what staff typed beside them is emptied',
  CrmErasure: 'the record of the request, without a name', CrmErasedPoint: 'the mark that cannot be read back',
  CrmBookingPage: NOBODY, CrmCalendarFeed: 'a colleague, and no customer',
  CrmSetupVersion: NOBODY, CrmQuickReply: NOBODY, CrmWaTemplate: NOBODY, CrmEmailTemplate: NOBODY, CrmForm: NOBODY, CrmFormVersion: NOBODY, CrmMetaPage: NOBODY, CrmMarketplace: NOBODY, CrmMarketplaceEnquiry: 'the mark of an enquiry, without the person: it stays, so that the same one is not fetched again', CrmReport: NOBODY, CrmSegment: NOBODY, CrmCampaign: NOBODY, CrmCareRule: NOBODY, CrmSiteChat: NOBODY, CrmArticle: NOBODY, CrmNotSame: 'two ids without a name', CrmTarget: 'of staff, not of a customer', CrmDashboard: 'of staff, not of a customer',
};

describe('deleting a person', () => {
  it('has an answer for every table of the CRM', () => {
    const tables = Object.values(Prisma.ModelName).filter((name) => name.startsWith('Crm'));
    expect(tables.filter((name) => !(name in TABLES))).toEqual([]);
    expect(Object.keys(TABLES).filter((name) => !(tables as string[]).includes(name))).toEqual([]);
  });
});
