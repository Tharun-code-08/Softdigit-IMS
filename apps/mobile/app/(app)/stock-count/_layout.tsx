import { sectionLayout } from '@/components/kit/section-layout';

export const unstable_settings = { initialRouteName: 'index' };

export default sectionLayout({ index: 'Stock counts', new: 'New count', '[sessionId]/index': 'Count', '[sessionId]/review': 'Review' });
