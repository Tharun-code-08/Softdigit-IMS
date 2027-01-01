import type { ComponentType } from 'react';
import type { SetupPart } from '@/lib/crm-setup-editing';
import { AiEditor } from './AiEditor';
import { AutomationsEditor } from './AutomationsEditor';
import { ChecksEditor } from './ChecksEditor';
import { ConversionEditor } from './ConversionEditor';
import { FeaturesEditor } from './FeaturesEditor';
import { FieldsEditor } from './FieldsEditor';
import { LayoutsEditor } from './LayoutsEditor';
import { MoreFieldsEditor } from './MoreFieldsEditor';
import { OwnerEditor } from './OwnerEditor';
import type { EditorProps } from './parts';
import { WhatsAppEditor } from './WhatsAppEditor';
import { QualifiedEditor } from './QualifiedEditor';
import { ReportsEditor } from './ReportsEditor';
import { RulesEditor } from './RulesEditor';
import { SourcesEditor } from './SourcesEditor';
import { StagesEditor } from './StagesEditor';
import { StatusesEditor } from './StatusesEditor';

export type SetupQuestion = { id: string; number?: number; title: string; text: string; parts: SetupPart[]; Editor: ComponentType<EditorProps> };

/** The questions of the setup, in the approved order. */
export const SETUP_QUESTIONS: SetupQuestion[] = [
  { id: 'sources', number: 1, title: 'Which lead sources are on?', text: 'Staff see only the sources that are on.', parts: ['sources'], Editor: SourcesEditor },
  { id: 'statuses', title: 'Which statuses are there?', text: 'The steps a lead goes through, in the order staff see them.', parts: ['statuses'], Editor: StatusesEditor },
  { id: 'fields', title: 'Which fields does a lead have?', text: 'Extra answers this shop keeps about a lead.', parts: ['fields', 'hidden'], Editor: FieldsEditor },
  { id: 'more-fields', title: 'Which fields do deals, people and companies have?', text: 'Extra details this shop keeps about each of them.', parts: ['moreFields'], Editor: MoreFieldsEditor },
  { id: 'checks', title: 'What must be right before something is saved?', text: 'Staff cannot save something that breaks a rule. Lists, forms and messages that come in are not stopped.', parts: ['checks'], Editor: ChecksEditor },
  { id: 'layouts', title: 'What does the lead page show to each role?', text: 'Which cards stand beside a lead, and in which order. It arranges the page; to keep a value from a role, hide the field.', parts: ['layouts'], Editor: LayoutsEditor },
  { id: 'ai', number: 2, title: 'How does the AI score a lead?', text: 'What the AI is told, which leads it sends to a call, and what counts as Hot.', parts: ['ai', 'scoring'], Editor: AiEditor },
  { id: 'qualified', number: 3, title: 'When is a lead qualified?', text: 'A lead becomes Qualified when every answer that is on is filled in.', parts: ['questions'], Editor: QualifiedEditor },
  { id: 'rules', number: 4, title: 'Who receives which lead?', text: 'The first rule that fits is used.', parts: ['assignment'], Editor: RulesEditor },
  { id: 'stages', number: 5, title: 'What are the sales stages?', text: 'The steps of a deal, from offer to won or lost, and why a sale can be lost.', parts: ['pipelines', 'lostReasons', 'dealApproverId', 'dealRules'], Editor: StagesEditor },
  { id: 'automations', number: 6, title: 'Which automations run?', text: 'What the program does by itself.', parts: ['automations', 'workingHours'], Editor: AutomationsEditor },
  { id: 'reports', number: 7, title: 'Which reports does the manager see?', text: 'The boxes on the first page, and the reports managers and salespeople may open.', parts: ['staffReports', 'dashboardBoxes'], Editor: ReportsEditor },
  { id: 'conversion', number: 8, title: 'What happens when a lead becomes a customer?', text: 'When staff press Convert or create the first quotation.', parts: ['conversion'], Editor: ConversionEditor },
  { id: 'whatsapp', title: 'How is WhatsApp used?', text: 'Where a new chat goes, and what campaigns may cost and send.', parts: ['whatsapp', 'emailOffers'], Editor: WhatsAppEditor },
  { id: 'features', title: 'Which features are on?', text: 'What is off is hidden and closed for the whole company.', parts: ['features'], Editor: FeaturesEditor },
  { id: 'owner', title: 'What may the shop owner change?', text: 'Everything else is changed only by your team.', parts: ['ownerMay', 'shopSeesAll', 'customerMoney', 'cleanup', 'loyalty', 'visits', 'service'], Editor: OwnerEditor },
];

export const questionOf = (part: SetupPart) => SETUP_QUESTIONS.find((one) => one.parts.includes(part));
