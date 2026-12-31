import { CANTEEN, CANTEEN_SUPPLIERS } from './whatsapp-cases/canteen';
import { CANTEEN_TALK } from './whatsapp-cases/messages';
import { checkWithRealAi } from './whatsapp-cases/real-ai';

checkWithRealAi('canteen', { products: CANTEEN, suppliers: CANTEEN_SUPPLIERS, customers: ['Staff Mess'] }, CANTEEN_TALK, { 'SPI-01': 8 });
