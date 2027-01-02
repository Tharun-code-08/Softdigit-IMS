/**
 * What stands around the pages: the tabs, the bar on top, the "+", and the tab More. In one place, as lib/assistant-words has it for Ask AI. The names of the
 * pages stand in the page list (lib/apps/manifest). The tabs of HR and the CRM have the words of their own apps.
 */
export const TAB_WORDS = {
  home: 'Home',
  products: 'Products',
  documents: 'Documents',
  bills: 'Bills',
  parties: 'Parties',
  more: 'More',
  create: 'Create',
};

export const CREATE_WORDS = {
  title: 'Create',
  scan: 'Scan a code',
};

export const TOP_WORDS = {
  search: 'Search everything',
  notifications: 'Notifications',
  account: (name: string) => `Account: ${name}`,
  noName: 'profile',
  changeShop: (context: string) => `${context}. Change the working shop`,
  switchApp: 'Switch app',
  switchFrom: (app: string) => `${app}. Switch app`,
  /** What each app is for. */
  apps: {
    inventory: 'Products, stock, buying and selling',
    accounting: 'What customers owe, what you owe, cash and profit',
    crm: 'Who to call, leads, deals and chats',
    hr: 'What waits for an answer about your staff',
  },
};

export const MORE_WORDS = {
  account: 'Account',
  homeShop: (shop: string) => `Home shop: ${shop}`,
  askAi: 'Ask AI',
  askAiAbout: 'Ask about your shop or make a draft',
  support: 'Contact support',
  supportAbout: 'Chat with SoftDigit: the assistant first, a person when you need one',
  supportNews: 'New reply from SoftDigit support',
  apps: 'Apps',
  open: (app: string) => `Open ${app}`,
  signOut: 'Sign out',
  version: (version: string) => `Version ${version}`,
  noVersion: 'unknown',
};

export const DOCUMENT_WORDS = {
  recent: 'Recent activity',
  recentIn: (shop: string) => `Recent activity in ${shop}`,
  none: 'No receipts or issues yet.',
};
