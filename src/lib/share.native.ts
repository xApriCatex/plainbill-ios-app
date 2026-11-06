// On the phone: printing the PDF and handing files to the share sheet.
import * as Print from 'expo-print';
import { Share } from 'react-native';

import { renameInCache } from './files';
import { PAGE } from './pdf';

const M = 48; // points, the same margin as Android Plainbill's PDF

/** Prints [html] to an A4 PDF in the cache folder named [fileName]; returns its address. */
export async function pdfFile(html: string, fileName: string): Promise<string> {
  const { uri } = await Print.printToFileAsync({
    html,
    width: PAGE.width,
    height: PAGE.height,
    margins: { left: M, top: M, right: M, bottom: M },
  });
  return renameInCache(uri, fileName);
}

/** Opens the share sheet. True only when the person sent or saved it somewhere (not when they closed the sheet). */
export async function shareFile(uri: string, _fileName: string, title?: string): Promise<boolean> {
  const r = await Share.share({ url: uri, title }, { subject: title });
  return r.action === Share.sharedAction;
}
