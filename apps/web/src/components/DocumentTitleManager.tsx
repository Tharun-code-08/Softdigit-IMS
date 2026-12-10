import { useEffect, useReducer } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useCustomModuleLabel } from '@/hooks/use-module-config';
import { isMarketingOnlyHost } from '@/lib/marketing-links';
import {
  DEFAULT_DOCUMENT_TITLE,
  resolveDocumentTitle,
} from '@/lib/page-titles';
import {
  getDocumentTitlePageOverride,
  subscribeDocumentTitlePageOverride,
} from '@/lib/document-title-override';

export function DocumentTitleManager() {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [overrideVersion, bumpOverride] = useReducer((count: number) => count + 1, 0);
  const customLabel = useCustomModuleLabel();

  useEffect(() => subscribeDocumentTitlePageOverride(() => bumpOverride()), []);

  useEffect(() => {
    // The public site's titles come from SeoManager, which knows its few pages.
    if (isMarketingOnlyHost()) return;
    document.title = resolveDocumentTitle(
      location.pathname,
      searchParams,
      getDocumentTitlePageOverride() ?? customLabel(location.pathname),
    );
  }, [customLabel, location.pathname, location.search, searchParams, overrideVersion]);

  useEffect(
    () => () => {
      if (isMarketingOnlyHost()) return;
      document.title = DEFAULT_DOCUMENT_TITLE;
    },
    [],
  );

  return null;
}
