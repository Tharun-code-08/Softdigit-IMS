import { CUSTOMERS, PRODUCTS, SUPPLIERS } from './whatsapp-cases/cases';
import { MESSAGES } from './whatsapp-cases/messages';
import { checkWithRealAi } from './whatsapp-cases/real-ai';

checkWithRealAi('shop 4', { products: PRODUCTS, suppliers: SUPPLIERS, customers: CUSTOMERS }, MESSAGES.filter((_, i) => i % 4 === 3));
