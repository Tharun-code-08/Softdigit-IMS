import { useState } from 'react';
import { Alert } from 'react-native';
import { Button } from './ui';
import { downloadAndSharePdf } from '@/lib/pdf-download';
import { getApiErrorMessage } from '@/lib/api-error';

export function PdfDownloadButton({
  url,
  filename,
  label = 'Download PDF',
}: {
  url: string;
  filename: string;
  label?: string;
}) {
  const [loading, setLoading] = useState(false);

  async function onPress() {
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
