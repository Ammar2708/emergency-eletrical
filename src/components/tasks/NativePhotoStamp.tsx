import { Image, StyleSheet, Text, View, type ViewProps } from 'react-native';
import { useRef, type ComponentRef, type Ref } from 'react';
import { COMPANY_LOGO_DATA_URI } from '@/config/companyLogoData';
import { photoStampLines } from '@/lib/photoStamp';
import type { PhotoCaptureMetadata } from '@/types/tasks';

type Props = {
  imageRef: Ref<ComponentRef<typeof View>>;
  uri: string;
  width: number;
  height: number;
  capture?: PhotoCaptureMetadata;
  onLayout?: ViewProps['onLayout'];
  onLoad: () => void;
  onError: () => void;
};

export function NativePhotoStamp({ imageRef, uri, width, height, capture, onLayout, onLoad, onError }: Props) {
  const stampFont = width * 0.018;
  const logoSize = stampFont * 3.9;
  const loadedPhoto = useRef<string | undefined>(undefined);
  const logoSettled = useRef(false);

  function reportReady() {
    if (capture && loadedPhoto.current === uri && logoSettled.current) onLoad();
  }

  return <View ref={imageRef} collapsable={false} onLayout={onLayout} style={{ width, height, backgroundColor: '#000' }}>
    <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="stretch" fadeDuration={0}
      accessibilityLabel="Captured photo preview" onLoad={() => { loadedPhoto.current = uri; reportReady(); }} onError={onError} />
    {capture && <View style={[styles.stamp, { padding: width * 0.012, gap: width * 0.012 }]}>
      <View style={styles.metadata}>
        {photoStampLines(capture).map((line, index) => <Text key={index} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.25}
          style={[styles.text, { fontSize: stampFont, lineHeight: stampFont * 1.3 }, index === 0 && styles.brand]}>{line}</Text>)}
      </View>
      <Image source={{ uri: COMPANY_LOGO_DATA_URI }} style={{ width: logoSize, height: logoSize }} resizeMode="contain"
        fadeDuration={0} accessible={false} onLoadEnd={() => { logoSettled.current = true; reportReady(); }} />
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  stamp: { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', backgroundColor: '#12213A' },
  metadata: { flex: 1 },
  text: { color: '#FFFFFF' },
  brand: { color: '#F5B82E', fontWeight: '700' },
});
