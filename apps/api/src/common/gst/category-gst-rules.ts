/**
 * GST rate suggestions from a product's category and item name.
 *
 * Single source of truth for "what GST % should this product carry by
 * default". The web app fetches these tables (GET /products/gst-category-rules)
 * and runs the same matcher in `apps/web/src/lib/gst-category.ts`, so the
 * product form updates instantly. Edit the tables below to change a rate;
 * nothing else needs to change.
 *
 * Rates are the slabs in force since 22 Sep 2025 (GST 2.0): 0%, 5%, 18% and
 * 40%. The old 12% and 28% slabs are never suggested.
 *
 * How a suggestion is picked (first step that matches wins):
 *   1. Item rules against the item name (description).
 *   2. Item rules against the category text (a custom category such as
 *      "Biscuits" or "Soft drinks").
 *   3. Category rules against the category text.
 *   4. The default: the standard rate, 18%.
 *
 * Within one step, a multi-word keyword ("baking soda", "fresh milk") beats a
 * single word ("soda", "milk"); otherwise the first rule in table order wins.
 * So put more specific rules above broader ones. Matching ignores case,
 * punctuation and a plural "s"/"es", and only matches whole words ("pen" does
 * not match "pencil").
 *
 * These are suggestions for a default product rate. A rate on the company's
 * HSN master still overrides the product rate when a document is billed.
 */

/** GST slabs in force since 22 Sep 2025. */
export const GST_SLABS = [0, 5, 18, 40] as const;
export type GstSlab = (typeof GST_SLABS)[number];

export const GST_RULES_EFFECTIVE_FROM = '2025-09-22';

export const GST_SUGGESTION_DISCLAIMER =
  'Suggested from the category and item name under the GST rates in force since 22 Sep 2025; check the HSN code for your item.';

export type GstRule = {
  /** Stable id (used in API responses and tests). */
  id: string;
  rate: GstSlab;
  /** Plain label shown to users. */
  label: string;
  /** Lower-case words or phrases; punctuation is ignored. */
  keywords: readonly string[];
  /** Extra caveat shown next to the rule. */
  note?: string;
};

// ---------------------------------------------------------------------------
// Item rules: matched against the item name first, then the category text.
// Order matters: 40% first, then 18% items that would otherwise be caught by a
// 5%/0% word (electronics, cleaners), then 5%, then 0%, then the other 18%.
// ---------------------------------------------------------------------------
export const GST_ITEM_RULES: readonly GstRule[] = [
  // ----- 40%: sin and luxury goods -----
  {
    id: 'item.tobacco',
    rate: 40,
    label: 'Tobacco and pan masala',
    keywords: [
      'tobacco', 'chewing tobacco', 'cigarette', 'cigar', 'cigarillo', 'bidi', 'beedi',
      'gutkha', 'gutka', 'pan masala', 'paan masala', 'zarda', 'khaini', 'hookah', 'snuff',
    ],
    note: 'Tobacco products may also carry compensation cess.',
  },
  {
    id: 'item.aerated-drinks',
    rate: 40,
    label: 'Aerated, sweetened and energy drinks',
    keywords: [
      'cola', 'soda', 'soda water', 'soft drink', 'aerated', 'carbonated', 'fizzy',
      'energy drink', 'caffeinated', 'sugar sweetened', 'sweetened beverage',
      'pepsi', 'coke', 'sprite', 'fanta', 'thums up', 'mountain dew', '7up', 'limca',
      'mirinda', 'red bull',
    ],
  },
  {
    id: 'item.luxury-vehicles',
    rate: 40,
    label: 'Luxury cars, big bikes, yachts and aircraft',
    keywords: [
      'luxury car', 'suv', 'sports car', 'superbike', 'yacht', 'private aircraft',
      'private jet', 'helicopter',
    ],
    note: 'Motorcycles above 350cc are 40%; up to 350cc stay at 18%.',
  },

  // ----- 18% items that share words with 5%/0% goods -----
  {
    id: 'item.electronics',
    rate: 18,
    label: 'Electronics and appliances',
    keywords: [
      'electronic', 'electronics', 'electric', 'electrical', 'mobile', 'mobile phone',
      'smartphone', 'phone', 'iphone', 'macbook', 'laptop', 'computer', 'desktop', 'tablet pc', 'ipad',
      'monitor', 'printer', 'tv', 'television', 'air conditioner', 'refrigerator',
      'fridge', 'washing machine', 'dishwasher', 'microwave', 'oven', 'mixer grinder',
      'rice cooker', 'toaster', 'induction', 'geyser', 'water heater', 'iron box', 'kettle', 'fan', 'air cooler', 'appliance', 'cable', 'charger',
      'charging', 'adapter', 'usb', 'hdmi', 'power bank', 'battery', 'batteries', 'led',
      'bulb', 'tube light', 'earphone', 'headphone', 'speaker', 'camera', 'router',
      'inverter', 'ups', 'pen drive', 'pendrive', 'extension cord', 'switch', 'socket',
      'wire',
    ],
  },
  {
    id: 'item.household-cleaning',
    rate: 18,
    label: 'Detergents and household cleaners',
    keywords: [
      'detergent', 'washing powder', 'cleaner', 'floor cleaner', 'toilet cleaner',
      'glass cleaner', 'surface cleaner', 'multi surface', 'dishwash', 'dish wash',
      'dishwashing liquid', 'bleach', 'phenyl', 'disinfectant', 'scrubber',
      'baking soda', 'washing soda', 'caustic soda', 'air freshener', 'insecticide', 'mosquito repellent',
    ],
  },

  // ----- 5%: daily essentials and processed food -----
  {
    id: 'item.dairy-products',
    rate: 5,
    label: 'Butter, ghee, cheese and milk products',
    keywords: [
      'butter', 'ghee', 'cheese', 'milk powder', 'condensed milk', 'flavoured milk',
      'flavored milk', 'ice cream',
    ],
  },
  {
    id: 'item.sugar-tea-coffee',
    rate: 5,
    label: 'Sugar, tea and coffee',
    keywords: ['sugar', 'tea', 'green tea', 'coffee', 'instant coffee', 'cocoa'],
  },
  {
    id: 'item.edible-oil',
    rate: 5,
    label: 'Edible oils',
    keywords: [
      'edible oil', 'cooking oil', 'coconut oil', 'sunflower oil', 'groundnut oil',
      'mustard oil', 'sesame oil', 'gingelly oil', 'olive oil', 'palm oil',
      'rice bran oil', 'soyabean oil', 'soybean oil', 'refined oil', 'vanaspati',
    ],
  },
  {
    id: 'item.spices',
    rate: 5,
    label: 'Spices and masala',
    keywords: [
      'spice', 'masala', 'garam masala', 'turmeric', 'haldi', 'chilli powder',
      'chili powder', 'coriander powder', 'cumin', 'jeera', 'pepper', 'cardamom', 'clove',
    ],
  },
  {
    id: 'item.packaged-food',
    rate: 5,
    label: 'Packaged and processed food',
    keywords: [
      'namkeen', 'bhujia', 'biscuit', 'cookie', 'chocolate', 'candy', 'toffee',
      'confectionery', 'sweets', 'mithai', 'cake', 'pastry', 'chips', 'wafer', 'pasta',
      'noodles', 'vermicelli', 'macaroni', 'jam', 'jelly', 'ketchup', 'sauce', 'pickle',
      'honey', 'cornflakes', 'cereal', 'oats', 'muesli', 'ready to eat', 'instant mix',
      'soup',
    ],
  },
  {
    id: 'item.juices',
    rate: 5,
    label: 'Fruit juices',
    keywords: ['juice', 'fruit juice', 'fruit drink', 'coconut water'],
  },
  {
    id: 'item.dry-fruits',
    rate: 5,
    label: 'Dry fruits and nuts',
    keywords: [
      'dry fruit', 'dryfruit', 'almond', 'badam', 'cashew', 'kaju', 'pistachio', 'walnut',
      'raisin', 'kishmish', 'dates', 'nuts', 'makhana',
    ],
  },
  {
    id: 'item.personal-care',
    rate: 5,
    label: 'Soap, shampoo, toothpaste and hair oil',
    keywords: [
      'soap', 'bath soap', 'hand wash', 'handwash', 'shampoo', 'toothpaste',
      'tooth paste', 'toothbrush', 'tooth brush', 'tooth powder', 'dental floss',
      'hair oil', 'talcum', 'talcum powder', 'talc', 'shaving cream', 'shaving foam',
    ],
  },
  {
    id: 'item.medicines',
    rate: 5,
    label: 'Medicines and medical devices',
    keywords: [
      'medicine', 'drug', 'pharma', 'pharmaceutical', 'capsule', 'syrup', 'ointment',
      'paracetamol', 'antibiotic', 'bandage', 'gauze', 'syringe', 'thermometer',
      'glucometer', 'bp monitor', 'blood pressure monitor', 'oximeter', 'wheelchair',
      'surgical', 'diagnostic kit', 'medical device', 'medical equipment', 'healthcare',
    ],
  },
  {
    id: 'item.footwear',
    rate: 5,
    label: 'Footwear',
    keywords: [
      'footwear', 'shoe', 'sandal', 'slipper', 'chappal', 'flip flop', 'sneaker', 'boot',
    ],
    note: 'Up to ₹2,500 per pair; dearer footwear is 18%.',
  },
  {
    id: 'item.apparel',
    rate: 5,
    label: 'Clothing and garments',
    keywords: [
      'apparel', 'clothing', 'garment', 'shirt', 't shirt', 'tshirt', 'trouser', 'pant',
      'jeans', 'saree', 'sari', 'kurta', 'kurti', 'dress', 'frock', 'skirt', 'jacket',
      'sweater', 'sock', 'innerwear', 'vest', 'legging', 'salwar', 'dupatta', 'uniform',
    ],
    note: 'Up to ₹2,500 per piece; dearer garments are 18%.',
  },
  {
    id: 'item.bicycles',
    rate: 5,
    label: 'Bicycles',
    keywords: ['bicycle', 'cycle', 'tricycle'],
  },
  {
    id: 'item.kitchenware',
    rate: 5,
    label: 'Utensils and kitchenware',
    keywords: [
      'utensil', 'kitchenware', 'cookware', 'tableware', 'dinner set', 'pressure cooker',
      'tawa', 'kadai', 'kadhai', 'frying pan', 'spoon', 'ladle', 'tumbler', 'bowl',
    ],
  },
  {
    id: 'item.sewing-machines',
    rate: 5,
    label: 'Sewing machines',
    keywords: ['sewing machine'],
  },
  {
    id: 'item.umbrellas',
    rate: 5,
    label: 'Umbrellas',
    keywords: ['umbrella'],
  },
  {
    id: 'item.handicrafts',
    rate: 5,
    label: 'Handicrafts',
    keywords: ['handicraft', 'handmade', 'handloom'],
  },
  {
    id: 'item.agriculture',
    rate: 5,
    label: 'Farm tools and tractors',
    keywords: [
      'tractor', 'agricultural', 'agriculture', 'farm tool', 'sprayer', 'sickle', 'plough',
      'drip irrigation', 'sprinkler',
    ],
  },

  // ----- 0%: fresh and unbranded staples, books -----
  {
    id: 'item.grains-pulses',
    rate: 0,
    label: 'Rice, wheat, flour and pulses (loose)',
    keywords: [
      'rice', 'wheat', 'atta', 'flour', 'maida', 'sooji', 'rava', 'besan', 'dal', 'daal',
      'pulses', 'lentil', 'chana', 'moong', 'toor', 'urad', 'rajma', 'millet', 'ragi',
      'jowar', 'bajra', 'poha',
    ],
    note: 'Pre-packed and labelled staples can be 5%; check the HSN code.',
  },
  {
    id: 'item.fresh-dairy',
    rate: 0,
    label: 'Milk, curd, paneer and eggs',
    keywords: [
      'milk', 'fresh milk', 'uht milk', 'curd', 'dahi', 'buttermilk', 'butter milk',
      'chaas', 'paneer', 'chena', 'egg',
    ],
  },
  {
    id: 'item.fresh-produce',
    rate: 0,
    label: 'Fresh fruits and vegetables',
    keywords: [
      'fruit', 'vegetable', 'apple', 'banana', 'mango', 'orange', 'grape', 'papaya',
      'watermelon', 'pomegranate', 'guava', 'pineapple', 'lemon', 'onion', 'potato',
      'tomato', 'carrot', 'cabbage', 'cauliflower', 'brinjal', 'spinach', 'cucumber',
      'beans', 'peas', 'garlic', 'ginger', 'coriander leaves', 'green chilli',
    ],
  },
  {
    id: 'item.salt-bread',
    rate: 0,
    label: 'Salt, bread, roti and khakhra',
    keywords: [
      'salt', 'bread', 'roti', 'chapati', 'chapathi', 'paratha', 'parotta', 'khakhra',
    ],
  },
  {
    id: 'item.books-school',
    rate: 0,
    label: 'Books, notebooks, maps, pencils and crayons',
    keywords: [
      'book', 'textbook', 'exercise book', 'notebook', 'note book', 'drawing book',
      'graph book', 'map', 'atlas', 'pencil', 'colour pencil', 'eraser', 'sharpener',
      'crayon',
    ],
  },

  // ----- 18%: standard rate -----
  {
    id: 'item.automobile',
    rate: 18,
    label: 'Cars, motorcycles (up to 350cc) and auto parts',
    keywords: [
      'car', 'motorcycle', 'motor cycle', 'motorbike', 'bike', 'scooter', 'auto parts', 'spare parts',
      'tyre', 'tire', 'engine oil', 'lubricant', 'brake', 'clutch', 'number plate',
    ],
    note: 'Small cars and motorcycles up to 350cc; bigger ones are 40%.',
  },
  {
    id: 'item.building-hardware',
    rate: 18,
    label: 'Cement, paint and hardware',
    keywords: [
      'cement', 'paint', 'putty', 'primer', 'varnish', 'tile', 'sanitaryware', 'pipe',
      'pvc', 'hardware', 'tool', 'screw', 'nail', 'nut bolt', 'nuts and bolts', 'hammer',
      'drill', 'spanner', 'plier', 'padlock', 'lock', 'hinge', 'glue', 'adhesive', 'tape',
    ],
  },
  {
    id: 'item.furniture',
    rate: 18,
    label: 'Furniture',
    keywords: [
      'furniture', 'chair', 'table', 'sofa', 'mattress', 'cupboard', 'almirah',
      'wardrobe', 'shelf', 'bookshelf', 'book shelf', 'book rack', 'desk', 'stool', 'cot',
    ],
  },
  {
    id: 'item.plastics',
    rate: 18,
    label: 'Plastic goods',
    keywords: ['plastic', 'bucket', 'container', 'polythene', 'carry bag'],
  },
  {
    id: 'item.cosmetics',
    rate: 18,
    label: 'Cosmetics and perfume',
    keywords: [
      'cosmetic', 'makeup', 'make up', 'lipstick', 'kajal', 'eyeliner', 'nail polish',
      'face cream', 'face wash', 'lotion', 'sunscreen', 'perfume', 'deodorant', 'deo',
      'body spray', 'hair dye', 'hair colour', 'hair gel',
    ],
  },
  {
    id: 'item.stationery',
    rate: 18,
    label: 'Pens and other stationery',
    keywords: [
      'pen', 'ball pen', 'gel pen', 'marker', 'highlighter', 'stapler', 'stationery',
      'file folder', 'folder', 'envelope', 'sticky notes', 'paper',
    ],
    note: 'Notebooks, pencils, erasers, sharpeners and crayons are 0%.',
  },
  {
    id: 'item.toys',
    rate: 18,
    label: 'Toys',
    keywords: ['toy', 'doll'],
  },
  {
    id: 'item.services',
    rate: 18,
    label: 'Services',
    keywords: [
      'service', 'repair', 'installation', 'labour', 'labor', 'maintenance', 'amc',
      'consultancy', 'consulting',
    ],
  },
];

// ---------------------------------------------------------------------------
// Category rules: matched against the product category when no item rule
// matched. Same matching (whole words, phrases beat single words).
// ---------------------------------------------------------------------------
export const GST_CATEGORY_RULES: readonly GstRule[] = [
  { id: 'category.fresh-produce', rate: 0, label: 'Fruits & Vegetables', keywords: ['fruit', 'vegetable', 'fresh produce', 'produce'] },
  { id: 'category.books', rate: 0, label: 'Books', keywords: ['book'] },
  {
    id: 'category.dairy',
    rate: 5,
    label: 'Dairy',
    keywords: ['dairy'],
    note: 'Fresh milk, curd and paneer are 0% by item name.',
  },
  { id: 'category.grocery', rate: 5, label: 'Grocery', keywords: ['grocery', 'groceries', 'staples', 'provisions', 'kirana', 'food', 'fmcg', 'snacks', 'bakery'] },
  {
    id: 'category.beverages',
    rate: 5,
    label: 'Beverages',
    keywords: ['beverage', 'drinks'],
    note: 'Cola, soda and energy drinks are 40% by item name.',
  },
  { id: 'category.personal-care', rate: 5, label: 'Personal Care', keywords: ['personal care', 'toiletries', 'hygiene'] },
  { id: 'category.pharmacy', rate: 5, label: 'Pharmacy / Medicines', keywords: ['pharmacy', 'medicine', 'medical', 'healthcare', 'health care', 'pharma', 'drug', 'surgical'] },
  { id: 'category.footwear', rate: 5, label: 'Footwear', keywords: ['footwear', 'shoe'] },
  { id: 'category.apparel', rate: 5, label: 'Apparel / Clothing', keywords: ['apparel', 'clothing', 'clothes', 'garment', 'textile', 'fashion', 'wear', 'kids wear', 'mens wear', 'womens wear'] },
  { id: 'category.kitchenware', rate: 5, label: 'Kitchenware', keywords: ['kitchenware', 'utensil', 'cookware'] },
  { id: 'category.tobacco', rate: 40, label: 'Tobacco', keywords: ['tobacco', 'cigarette', 'pan masala', 'paan'], note: 'Tobacco products may also carry compensation cess.' },
  { id: 'category.electronics', rate: 18, label: 'Electronics', keywords: ['electronics', 'electronic', 'mobiles', 'mobile', 'computer', 'it', 'electrical'] },
  { id: 'category.appliances', rate: 18, label: 'Appliances', keywords: ['appliance', 'home appliances'] },
  { id: 'category.household', rate: 18, label: 'Household', keywords: ['household', 'home care', 'cleaning'] },
  { id: 'category.furniture', rate: 18, label: 'Furniture', keywords: ['furniture'] },
  { id: 'category.hardware', rate: 18, label: 'Hardware', keywords: ['hardware', 'tools', 'building materials', 'construction', 'paints', 'sanitary'] },
  { id: 'category.automobile', rate: 18, label: 'Automobile', keywords: ['automobile', 'automotive', 'auto', 'vehicle', 'auto parts', 'spare parts'] },
  { id: 'category.cosmetics', rate: 18, label: 'Cosmetics', keywords: ['cosmetic', 'beauty', 'makeup'] },
  { id: 'category.stationery', rate: 18, label: 'Stationery', keywords: ['stationery', 'office supplies'] },
  { id: 'category.toys', rate: 18, label: 'Toys', keywords: ['toy'] },
  { id: 'category.services', rate: 18, label: 'Services', keywords: ['service'] },
  { id: 'category.others', rate: 18, label: 'Others', keywords: ['others', 'other', 'general', 'misc', 'miscellaneous'] },
];

/** Used when nothing matches: the standard rate. */
export const GST_DEFAULT_RULE: GstRule = {
  id: 'default.standard',
  rate: 18,
  label: 'Standard rate',
  keywords: [],
};

export type GstSuggestionSource = 'item' | 'category' | 'default';

export type GstSuggestion = {
  rate: number;
  ruleId: string;
  label: string;
  reason: string;
  /** Where the match came from: the item name, the category, or the default. */
  source: GstSuggestionSource;
};

export type GstSuggestionInput = {
  category?: string | null;
  description?: string | null;
  /**
   * Accepted for callers that have it. HSN-specific rates come from the
   * company's HSN master, which already overrides the product rate on
   * documents, so it does not change the suggestion here.
   */
  hsnCode?: string | null;
};

/** Lower-case, punctuation to single spaces, padded so " word " finds whole words. */
export function normalizeGstText(value: string | null | undefined): string {
  const words = (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return words ? ` ${words} ` : '';
}

/** True when `keyword` (or its plural with s/es) appears as whole words in normalized `text`. */
function containsKeyword(text: string, keyword: string): boolean {
  const kw = normalizeGstText(keyword).trim();
  if (!kw || !text) return false;
  return [kw, `${kw}s`, `${kw}es`].some((form) => text.includes(` ${form} `));
}

/**
 * The best rule for `text`: a rule whose matching keyword has more words wins;
 * on a tie the earlier rule wins.
 */
export function matchGstRule(
  text: string | null | undefined,
  rules: readonly GstRule[],
): { rule: GstRule; keyword: string } | null {
  const normalized = normalizeGstText(text);
  if (!normalized) return null;
  let best: { rule: GstRule; keyword: string; words: number } | null = null;
  for (const rule of rules) {
    for (const keyword of rule.keywords) {
      if (!containsKeyword(normalized, keyword)) continue;
      const words = normalizeGstText(keyword).trim().split(' ').length;
      if (!best || words > best.words) best = { rule, keyword, words };
    }
  }
  return best ? { rule: best.rule, keyword: best.keyword } : null;
}

/** Suggest a product's GST % from its item name and category. */
export function suggestGstRate(input: GstSuggestionInput): GstSuggestion {
  const category = (input.category ?? '').trim();

  const byName = matchGstRule(input.description, GST_ITEM_RULES);
  if (byName) {
    return {
      rate: byName.rule.rate,
      ruleId: byName.rule.id,
      label: byName.rule.label,
      reason: `Item name contains "${byName.keyword}"`,
      source: 'item',
    };
  }

  const byCategoryText = matchGstRule(category, GST_ITEM_RULES);
  if (byCategoryText) {
    return {
      rate: byCategoryText.rule.rate,
      ruleId: byCategoryText.rule.id,
      label: byCategoryText.rule.label,
      reason: `Category "${category}" contains "${byCategoryText.keyword}"`,
      source: 'category',
    };
  }

  const byCategory = matchGstRule(category, GST_CATEGORY_RULES);
  if (byCategory) {
    return {
      rate: byCategory.rule.rate,
      ruleId: byCategory.rule.id,
      label: byCategory.rule.label,
      reason: `Category "${category}"`,
      source: 'category',
    };
  }

  return {
    rate: GST_DEFAULT_RULE.rate,
    ruleId: GST_DEFAULT_RULE.id,
    label: GST_DEFAULT_RULE.label,
    reason: 'No rule matched; standard rate',
    source: 'default',
  };
}

/** Everything the web app needs to show the rules and run the same matcher. */
export function gstCategoryRulesPayload() {
  return {
    effectiveFrom: GST_RULES_EFFECTIVE_FROM,
    slabs: [...GST_SLABS],
    disclaimer: GST_SUGGESTION_DISCLAIMER,
    itemRules: GST_ITEM_RULES,
    categoryRules: GST_CATEGORY_RULES,
    defaultRule: GST_DEFAULT_RULE,
  };
}
