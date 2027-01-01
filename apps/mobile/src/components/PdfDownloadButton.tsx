import { useState } from 'react';
import { Alert } from 'react-native';
import { Button } from './ui';
import { downloadAndSharePdf } from '@/lib/pdf-download';
import { getApiErrorMessage } from '@/lib/api-error';

export function PdfDownloadButton({
  url,
  filename,
  label = 'Download PDF',
  before,
}: {
  url: string;
  filename: string;
  label?: string;
  /** Asked first; false stops it (a warning the person did not go past). */
  before?: () => Promise<boolean>;
}) {
  const [loading, setLoading] = useState(false);

  async function onPress() {
    if (before && !(await before())) return;
    setLoading(true);
    try {
      await downloadAndSharePdf(url, filename);
    } catch (err) {
      Alert.alert('PDF not downloaded', getApiErrorMessage(err, 'Could not download the PDF.'));
    } finally {
      setLoading(false);
    }
  }

  return <Button label={label} variant="secondary" onPress={onPress} loading={loading} />;
}
