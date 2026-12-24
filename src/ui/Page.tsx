// Browser preview only: the page the PDF is printed from, shrunk to the width of the screen.
import { useState } from 'react';
import { View } from 'react-native';

const WIDTH = 794; // an A4 page in the browser's pixels
const MARGIN = 64; // what the printer puts round it

export function Page({ uri }: { uri: string; onFailed: () => void }) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  const scale = box.width / WIDTH;
  return (
    <View testID="pdf-page" style={{ flex: 1, overflow: 'hidden' }} onLayout={e => setBox(e.nativeEvent.layout)}>
      {scale > 0 && (
        <iframe
          title="PDF"
          src={uri}
          style={{
            width: WIDTH,
            height: box.height / scale,
            flexShrink: 0,
            boxSizing: 'border-box',
            padding: MARGIN,
            border: 0,
            background: '#fff',
            transform: `scale(${scale})`,
            transformOrigin: '0 0',
          }}
        />
      )}
    </View>
  );
}
